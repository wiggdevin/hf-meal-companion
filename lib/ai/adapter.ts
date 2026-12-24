/** Gemini structured-output transport and Files API media lifecycle; gates/retries/ledger live in callModel. */
import { createHash } from "node:crypto";
import { GoogleGenAI, type Part } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import { acceptRefused, callModel, geminiRetryable, parseModelJson, ProviderHttpError, SchemaRejection, schemaIssueSummary,
  type RefuseArg } from "@/lib/ai/call";
import type { ProviderResult } from "@/lib/ai/call-ledger";
import { geminiConfig } from "@/lib/ai/gemini-config";
import { withMediaPart, type UploadedFile } from "@/lib/ai/gemini-media";
import { geminiProvenance } from "@/lib/ai/gemini-payloads";
import { stripJsonFence, toGeminiSchema } from "@/lib/ai/json-schema";
import { estimateCostUsd, inputTokensUpperBound, modelProvider, MODELS, reserveCostUsd, type Purpose } from "@/lib/ai/models";
import type { GeminiPayload, GeminiPurpose, Media } from "@/lib/ai/payloads";
import sdkVersion from "@/lib/ai/sdk-version.json";

export { isCapacityFailure, worthAnotherModel } from "@/lib/ai/failures";
export { recentFailureCount } from "@/lib/ai/circuit";
export { classifyFailure, ProviderHttpError, SchemaRejection, withDeadline } from "@/lib/ai/call";
export { estimateCostUsd, GEMINI_COACH, GEMINI_FLASH, MODELS, PRICE_PER_MILLION_TOKENS, type Purpose } from "@/lib/ai/models";
export type { AiStatus, ProviderResult } from "@/lib/ai/call-ledger";
export type { Media } from "@/lib/ai/payloads";
export { INLINE_LIMIT_BYTES, withMediaPart, type UploadedFile } from "@/lib/ai/gemini-media";
export const PINNED_GENAI_MAJOR = 2;
export const DEFAULT_CALL_TIMEOUT_MS = 20_000;
export const ATTEMPT_TIMEOUT_MS = 6_000;
const RETRIES = 2;
const BACKOFF_MS = [250, 1000];
export const installedGenai = (): { version: string; major: number } => ({ version: sdkVersion.version, major: sdkVersion.major });
export function assertPinnedSdk(read: () => { version: string; major: number } = installedGenai): void {
  const { major } = read();
  if (major !== PINNED_GENAI_MAJOR) throw new Error(`@google/genai major ${major} is installed; Phase 0 pins major ${PINNED_GENAI_MAJOR}`);
}
const GEMINI_ERROR_CODES: readonly [string, RegExp][] = [
  ["PERMISSION_DENIED", /permission[_ ]denied|denied access/i], ["RESOURCE_EXHAUSTED", /resource[_ ]exhausted|quota/i],
  ["UNAVAILABLE", /\bunavailable\b|overloaded|high demand/i], ["DEADLINE_EXCEEDED", /deadline[_ ]exceeded/i],
  ["INVALID_ARGUMENT", /invalid[_ ]argument/i], ["schema", /schema/i],
];
/** Keep only fixed status codes from Gemini errors so user content never leaks into logs/ledger. */
export function geminiHttpError(e: unknown): ProviderHttpError | null {
  const { status, message: detail } = e as { status?: unknown; message?: unknown };
  if (typeof status !== "number") return null;
  const codes = GEMINI_ERROR_CODES.filter(([, p]) => p.test(typeof detail === "string" ? detail : "")).map(([code]) => code);
  return new ProviderHttpError(status, `gemini ${status}${codes.length ? `: ${codes.join(" ")}` : ""}`);
}
type UsageMeta = { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
export const geminiUsage = (meta: UsageMeta | undefined): Omit<ProviderResult, "text"> => ({
  inputTokens: meta?.promptTokenCount ?? 0,
  outputTokens: (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0), // Thinking tokens bill as output.
  usageKnown: typeof meta?.promptTokenCount === "number" && typeof meta?.candidatesTokenCount === "number",
});
export function inputHashFor(parts: readonly Part[], media?: Media): string {
  const hash = createHash("sha256").update(JSON.stringify(parts));
  if (media) hash.update(media.mimeType).update(media.bytes);
  return "\\x" + hash.digest("hex");
}

async function streamGemini(
  ai: GoogleGenAI, request: Parameters<GoogleGenAI["models"]["generateContentStream"]>[0], onText: (raw: string) => void,
): Promise<ProviderResult> {
  let text = "";
  let usage: UsageMeta | undefined;
  const watch = (s: string) => { try { onText(s); } catch { /* watcher never fails the call */ } };
  watch("");
  for await (const chunk of await ai.models.generateContentStream(request)) {
    const piece = chunk.text ?? "";
    if (piece) { text += piece; watch(text); }
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
  }
  return { text, ...geminiUsage(usage) };
}

async function geminiCall(
  model: string, parts: Part[], jsonSchema: unknown, maxOutputTokens?: number, signal?: AbortSignal,
  temperature = 0, onText?: (raw: string) => void,
): Promise<ProviderResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const ai = new GoogleGenAI({ apiKey: key });
  const request = { model, contents: [{ role: "user", parts }], config: geminiConfig({ model, jsonSchema, temperature, maxOutputTokens, signal }) };
  try {
    if (onText) return await streamGemini(ai, request, onText);
    const res = await ai.models.generateContent(request);
    return { text: res.text ?? "", ...geminiUsage(res.usageMetadata) };
  } catch (e) {
    throw geminiHttpError(e) ?? e;
  }
}
export type Provider = "google";
export type RouteOverride = { provider: Provider; modelId: string };

export function resolveTarget(purpose: Purpose, route?: RouteOverride): { provider: Provider; model: string } {
  const model = route?.modelId ?? MODELS[purpose];
  const provider = route?.provider ?? "google";
  if (provider !== modelProvider(model)) throw new Error(`model '${model}' is not served by provider '${provider}'`);
  return { provider, model };
}
export type GenerateArgs<T> = {
  payload: GeminiPayload<Purpose & GeminiPurpose>;
  userId: string; schema: ZodType<T>; admin: SupabaseClient; route?: RouteOverride;
};
export type StructuredArgs<T> = GenerateArgs<T> & {
  maxOutputTokens?: number; timeoutMs?: number; attemptTimeoutMs?: number; temperature?: number;
  abandonOnCapacity?: boolean; beforeRetry?: () => Promise<boolean>; providerSchema?: ZodType;
  /** Send limits as words when the schema is too large for Gemini to enforce them; `schema` still checks the reply. */
  describeLimits?: boolean;
  onText?: (raw: string) => void;
} & RefuseArg<T>;
export type GenerateDeps = {
  sleep?: (ms: number) => Promise<void>;
  callGemini?: (model: string, parts: Part[], jsonSchema: unknown, maxOutputTokens?: number, signal?: AbortSignal, temperature?: number, onText?: (raw: string) => void) => Promise<ProviderResult>;
  uploadMedia?: (media: Media) => Promise<UploadedFile>;
  deleteMedia?: (name: string) => Promise<void>;
  onProviderText?: (model: string, text: string) => void;
  onProviderResult?: (model: string, result: ProviderResult) => void;
};

async function uploadToFiles(media: Media): Promise<UploadedFile> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const file = await new GoogleGenAI({ apiKey: key }).files.upload({
    file: new Blob([media.bytes as BlobPart], { type: media.mimeType }),
    config: { mimeType: media.mimeType },
  });
  if (!file.uri || !file.name) throw new Error("the Files API returned no uri");
  return { uri: file.uri, name: file.name };
}

async function deleteFromFiles(name: string): Promise<void> {
  const key = process.env.GEMINI_API_KEY;
  if (key) await new GoogleGenAI({ apiKey: key }).files.delete({ name });
}

export async function generateStructured<T>(args: StructuredArgs<T>, deps: GenerateDeps = {}): Promise<T> {
  assertPinnedSdk();
  const { payload } = args;
  const schemaOf = () => toGeminiSchema(args.providerSchema ?? args.schema, { describeLimits: args.describeLimits });
  let parts: Part[] = [];
  let uploaded: UploadedFile | null = null;
  let jsonSchema: unknown;
  return callModel({
    payload, provenance: geminiProvenance,
    target: () => ({ ...resolveTarget(payload.purpose, args.route), sdkVersion: installedGenai().version }),
    ledger: () => ({ userId: args.userId, admin: args.admin }),
    inputHash: () => inputHashFor(payload.parts, payload.media),
    policy: {
      attempts: RETRIES + 1, budgetMs: args.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS,
      attemptMs: args.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS, backoffMs: BACKOFF_MS,
      retryable: geminiRetryable(args.abandonOnCapacity), beforeRetry: args.beforeRetry, sleep: deps.sleep,
    },
    transport: {
      open: async () => {
        jsonSchema = schemaOf();
        ({ parts, uploaded } = await withMediaPart(payload.parts, payload.media, deps.uploadMedia ?? uploadToFiles));
      },
      send: (signal, model) => (deps.callGemini ?? geminiCall)(
        model, parts, jsonSchema, args.maxOutputTokens, signal, args.temperature ?? 0, args.onText),
      close: async () => {
        if (!uploaded) return;
        try { await (deps.deleteMedia ?? deleteFromFiles)(uploaded.name); }
        catch (e) { console.error("provider file delete failed", { name: uploaded.name, error: e }); }
      },
    },
    accept: (result) => {
      const parsed = args.schema.safeParse(parseModelJson(stripJsonFence(result.text)));
      if (!parsed.success) throw new SchemaRejection(`model output failed the schema: ${schemaIssueSummary(parsed.error)}`);
      return acceptRefused(parsed.data, args.refuse);
    },
    price: (model, billed) => estimateCostUsd(model, billed.inputTokens, billed.outputTokens),
    maxAttemptCostUsd: (model) => reserveCostUsd(
      model,
      inputTokensUpperBound([...payload.parts.map((p) => p.text ?? ""), JSON.stringify(schemaOf())], payload.media ? 1 : 0),
      args.maxOutputTokens,
    ),
    observe: (model, result) => {
      deps.onProviderText?.(model, result.text);
      deps.onProviderResult?.(model, result);
    },
  });
}
