/** OpenRouter OpenAI-compatible structured-output transport; gates/retries/ledger live in callModel. */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import { acceptRefused, callModel, isFinalReply, parseModelJson, ProviderHttpError, SchemaRejection, schemaIssueSummary,
  type RefuseArg } from "@/lib/ai/call";
import { stripJsonFence, toPlainJsonSchema } from "@/lib/ai/json-schema";
import { isRoutedGemini } from "@/lib/ai/lanes";
import { openRouterProvenance, type OpenRouterPayload } from "@/lib/ai/openrouter-payloads";
import { APP_NAME } from "@/lib/brand";
import { openRouterAttemptCeilingUsd, openRouterAttemptCost } from "@/lib/ai/spend";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const SDK_VERSION = "http-v1";
const RETRIES = 1;
const DEFAULT_CALL_TIMEOUT_MS = 20_000;
const ATTEMPT_TIMEOUT_MS = 10_000;
const BACKOFF_MS = [500];
const RETRYABLE_STATUSES = new Set([429, 503]);
/** The upstream was lost: a cut stream (502), a 504, or a socket that never opened or dropped halfway. */
const droppedUpstream = (e: unknown): boolean => (e instanceof ProviderHttpError && (e.status === 502 || e.status === 504))
  || (e instanceof TypeError && (e.message === "fetch failed" || e.message === "terminated"));
const AUDIO_FORMATS: Record<string, string> = { mpeg: "mp3", mp4: "m4a", aac: "aac", wav: "wav" };
type OpenRouterResult = { text: string; inputTokens: number; outputTokens: number; costUsd: number; finishReason?: string | null };
const siteUrl = () => (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
const finishReasonOf = (v: unknown): string | null => (typeof v === "string" && /^[a-z_]{1,32}$/i.test(v) ? v : null);
function audioPart(dataUrl: string) {
  const match = /^data:audio\/([a-z0-9.+-]+);base64,(.*)$/i.exec(dataUrl);
  if (!match) throw new Error("refused: malformed audio data URL");
  return { type: "input_audio", input_audio: { data: match[2], format: AUDIO_FORMATS[match[1]] ?? match[1] } };
}

async function callOpenRouter(
  model: string, text: string, jsonSchema: unknown, temperature: number, signal: AbortSignal,
  maxTokens?: number, imageDataUrl?: string, schemaName = "coach_turn_step", fileDataUrl?: string,
  audioDataUrl?: string, onText?: (raw: string) => void,
): Promise<OpenRouterResult> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  const content = imageDataUrl || fileDataUrl || audioDataUrl
    ? [
      { type: "text", text },
      ...(imageDataUrl ? [{ type: "image_url", image_url: { url: imageDataUrl } }] : []),
      ...(fileDataUrl ? [{ type: "file", file: { filename: "document.pdf", file_data: fileDataUrl } }] : []),
      ...(audioDataUrl ? [audioPart(audioDataUrl)] : []),
    ]
    : text;
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "http-referer": process.env.OPENROUTER_SITE_URL || siteUrl(),
      "x-title": process.env.OPENROUTER_APP_NAME || APP_NAME,
    },
    body: JSON.stringify({
      model, messages: [{ role: "user", content }],
      ...(fileDataUrl ? { plugins: [{ id: "file-parser", pdf: { engine: "native" } }] } : {}),
      temperature, ...(maxTokens ? { max_tokens: maxTokens } : {}),
      response_format: { type: "json_schema", json_schema: { name: schemaName, strict: true, schema: jsonSchema } },
      usage: { include: true },
      // Zero Data Retention + deny training + strict schema support.
      provider: { data_collection: "deny", zdr: true, require_parameters: true },
      ...(onText ? { stream: true } : {}),
    }),
    signal,
  });
  // Never read non-2xx bodies: 4xx may echo health-bearing prompt content.
  if (!response.ok) throw new ProviderHttpError(response.status, `openrouter ${response.status}`);
  if (onText) return readOpenRouterStream(response, onText);
  let json: unknown;
  try { json = await response.json(); }
  catch { throw new SchemaRejection("openrouter reply is not valid JSON"); }
  const body = json as {
    choices?: { message?: { content?: string }; finish_reason?: string | null }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  };
  const reply = body.choices?.[0]?.message?.content;
  if (typeof reply !== "string") throw new SchemaRejection("openrouter reply has no message content");
  return {
    text: reply, inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0,
    costUsd: typeof body.usage?.cost === "number" ? body.usage.cost : 0,
    finishReason: finishReasonOf(body.choices?.[0]?.finish_reason),
  };
}
type StreamChunk = {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { code?: number | string };
};

export async function readOpenRouterStream(response: Response, onText: (raw: string) => void): Promise<OpenRouterResult> {
  if (!response.body) throw new SchemaRejection("openrouter stream has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "", text = "", ended = false;
  let usage: StreamChunk["usage"];
  let finishReason: string | null = null;
  const watch = (s: string) => { try { onText(s); } catch { /* watcher never fails the call */ } };
  watch("");
  const take = (line: string): boolean => {
    if (!line.startsWith("data:")) return false;
    const data = line.slice(5).trim();
    if (data === "[DONE]") { ended = true; return true; }
    let chunk: StreamChunk;
    try { chunk = JSON.parse(data) as StreamChunk; } catch { return false; }
    if (chunk.error) {
      const code = Number(chunk.error.code);
      const status = Number.isInteger(code) && code >= 400 && code < 600 ? code : 502;
      throw new ProviderHttpError(status, `openrouter ${status}`);
    }
    finishReason = finishReasonOf(chunk.choices?.[0]?.finish_reason) ?? finishReason;
    const delta = chunk.choices?.[0]?.delta?.content;
    if (typeof delta === "string" && delta !== "") { text += delta; watch(text); }
    if (chunk.usage) { usage = chunk.usage; ended = true; }
    return false;
  };
  const finished = (): OpenRouterResult => {
    if (!ended) throw new ProviderHttpError(502, "openrouter 502");
    return {
      text, inputTokens: usage?.prompt_tokens ?? 0, outputTokens: usage?.completion_tokens ?? 0,
      costUsd: typeof usage?.cost === "number" ? usage.cost : 0, finishReason,
    };
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffered += decoder.decode(value, { stream: !done });
      const lines = buffered.split(/\r?\n/);
      buffered = done ? "" : lines.pop() ?? "";
      for (const line of lines) if (take(line)) return finished();
      if (done) return finished();
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}
export type OpenRouterArgs<T> = {
  payload: OpenRouterPayload; userId: string; admin: SupabaseClient; modelId: string;
  schema: ZodType<T>; providerSchema?: ZodType; temperature?: number; maxOutputTokens?: number;
  timeoutMs?: number; attemptTimeoutMs?: number; abandonOnCapacity?: boolean;
  beforeRetry?: () => Promise<boolean>; inputHash?: string; onText?: (raw: string) => void;
} & RefuseArg<T>;
export type OpenRouterDeps = { send?: typeof callOpenRouter; sleep?: (ms: number) => Promise<void> };
/** Empty schemas fail under strict mode; transmit free-form fields as JSON strings and decode post-parse. */
const FREE_FORM_STRING = {
  type: "string",
  description: "A JSON object written as a string, for example {\"kind\":\"snack\",\"count\":3}. Use {} for none.",
};

function openFreeForm(node: unknown): { schema: unknown; freeForm: string[][] } {
  const found: string[][] = [];
  const walk = (value: unknown, at: string[]): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, at));
    if (!value || typeof value !== "object") return value;
    if (Object.keys(value).length === 0) { found.push(at); return FREE_FORM_STRING; }
    return Object.fromEntries(Object.entries(value).map(([key, sub]) => {
      if (key === "enum" || key === "required" || key === "const") return [key, sub];
      if ((key === "properties" || key === "$defs" || key === "definitions") && sub && typeof sub === "object" && !Array.isArray(sub)) {
        return [key, Object.fromEntries(Object.entries(sub).map(([name, child]) =>
          [name, walk(child, key === "properties" ? [...at, name] : at)]))];
      }
      return [key, key === "items" ? walk(sub, [...at, "*"]) : walk(sub, at)];
    }));
  };
  return { schema: walk(node, []), freeForm: found };
}

export function parseLooseObject(text: string): unknown {
  const attempt = (raw: string): unknown => { try { return JSON.parse(raw); } catch { return undefined; } };
  const trimmed = text.trim();
  if (trimmed === "") return {};
  let value = attempt(trimmed);
  if (typeof value === "string") value = attempt(value.trim());
  const plain = value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
  return plain ? value : text;
}

export function decodeFreeForm(value: unknown, paths: readonly string[][]): unknown {
  const decode = (node: unknown, rest: readonly string[]): unknown => {
    if (rest.length === 0) return typeof node === "string" ? parseLooseObject(node) : node;
    const [head, ...tail] = rest;
    if (head === "*") return Array.isArray(node) ? node.map((item) => decode(item, tail)) : node;
    if (!node || typeof node !== "object" || Array.isArray(node) || !(head in node)) return node;
    return { ...(node as Record<string, unknown>), [head]: decode((node as Record<string, unknown>)[head], tail) };
  };
  return paths.reduce((current, p) => decode(current, p), value);
}

export async function generateOpenRouter<T>(args: OpenRouterArgs<T>, deps: OpenRouterDeps = {}): Promise<T> {
  const compact = args.payload.purpose === "coach-openrouter" && isRoutedGemini(args.modelId)
    ? args.providerSchema : undefined;
  const { schema: jsonSchema, freeForm } = openFreeForm(toPlainJsonSchema(args.providerSchema ?? args.schema, { describeLimits: !!compact }));
  return callModel({
    payload: args.payload, provenance: openRouterProvenance,
    target: () => ({ provider: "openrouter", model: args.modelId, sdkVersion: SDK_VERSION }),
    admit: () => { if (!process.env.OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY is not set"); },
    ledger: () => ({ userId: args.userId, admin: args.admin }),
    inputHash: () => args.inputHash ?? `\\x${createHash("sha256").update(args.payload.text)
      .update(args.payload.imageDataUrl ?? "").update(args.payload.fileDataUrl ?? "")
      .update(args.payload.audioDataUrl ?? "").digest("hex")}`,
    policy: {
      attempts: RETRIES + 1, budgetMs: args.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS,
      attemptMs: args.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS, backoffMs: BACKOFF_MS,
      // A streamed reply that was cut off is asked for once more (docs/specs/w091-coach-streaming.md, "Providers").
      retryable: (e) => !isFinalReply(e) && ((args.onText !== undefined && droppedUpstream(e))
        || (!args.abandonOnCapacity && e instanceof ProviderHttpError && RETRYABLE_STATUSES.has(e.status))),
      beforeRetry: args.beforeRetry, sleep: deps.sleep,
    },
    transport: {
      send: (signal, model) => (deps.send ?? callOpenRouter)(
        model, args.payload.text, jsonSchema, args.temperature ?? 0, signal, args.maxOutputTokens,
        args.payload.imageDataUrl,
        args.payload.purpose === "coach-openrouter" ? "coach_turn_step" : args.payload.purpose.replace(/[^a-zA-Z0-9_-]/g, "_"),
        args.payload.fileDataUrl, args.payload.audioDataUrl, args.onText),
    },
    accept: (result) => {
      const finish = result.finishReason ? ` (finish: ${result.finishReason})` : "";
      let decoded: unknown;
      try {
        decoded = decodeFreeForm(parseModelJson(stripJsonFence(result.text)), freeForm);
      } catch (e) {
        throw e instanceof SchemaRejection ? new SchemaRejection(`${e.message}${finish}`) : e;
      }
      // The application parser tolerates some omissions and padding. Check the original
      // wire limits first when the provider only saw them in the field descriptions.
      const wire = compact?.safeParse(decoded);
      if (wire && !wire.success) throw new SchemaRejection(`model output failed the schema: ${schemaIssueSummary(wire.error)}${finish}`);
      const parsed = args.schema.safeParse(decoded);
      if (!parsed.success) throw new SchemaRejection(`model output failed the schema: ${schemaIssueSummary(parsed.error)}${finish}`);
      return acceptRefused(parsed.data, args.refuse);
    },
    price: () => 0,
    maxAttemptCostUsd: () => openRouterAttemptCeilingUsd(),
    surchargeUsd: (result) => openRouterAttemptCost(result.costUsd),
  });
}
