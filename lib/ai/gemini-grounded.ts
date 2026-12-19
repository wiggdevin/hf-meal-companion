/** Web-grounded `lookup` lane using Gemini `googleSearch` (single attempt, token + query billing). */
import { GoogleGenAI, ThinkingLevel, type Part } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertPinnedSdk, geminiHttpError, geminiUsage, inputHashFor, installedGenai, resolveTarget, type RouteOverride,
} from "@/lib/ai/adapter";
import { callModel } from "@/lib/ai/call";
import { geminiProvenance } from "@/lib/ai/gemini-payloads";
import { REJECTS_MINIMAL_THINKING } from "@/lib/ai/lanes";
import type { GroundingMetadata } from "@/lib/ai/lookup-grounding";
import { estimateCostUsd, inputTokensUpperBound, reserveCostUsd } from "@/lib/ai/models";
import type { GeminiPayload } from "@/lib/ai/payloads";
import { GROUNDING_QUERIES_RESERVED, groundingCostUsd } from "@/lib/ai/spend";

export type GroundedProviderResult = {
  text: string; groundingMetadata: GroundingMetadata; inputTokens: number; outputTokens: number;
};

async function geminiGroundedCall(
  model: string, parts: Part[], signal?: AbortSignal, temperature = 0,
): Promise<GroundedProviderResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  try {
    const res = await new GoogleGenAI({ apiKey: key }).models.generateContent({
      model, contents: [{ role: "user", parts }],
      config: {
        temperature, tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: REJECTS_MINIMAL_THINKING.has(model) ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL },
        ...(signal === undefined ? {} : { abortSignal: signal }),
      },
    });
    const { inputTokens, outputTokens } = geminiUsage(res.usageMetadata);
    return {
      text: res.text ?? "",
      groundingMetadata: (res.candidates?.[0]?.groundingMetadata ?? null) as GroundingMetadata,
      inputTokens, outputTokens,
    };
  } catch (e) {
    throw geminiHttpError(e) ?? e;
  }
}
export type GroundedArgs = {
  payload: GeminiPayload<"lookup">; userId: string; admin: SupabaseClient;
  timeoutMs: number; temperature?: number; route?: RouteOverride; signal?: AbortSignal;
};
export type GroundedResult = GroundedProviderResult & { webSearchQueries: number };
export type GroundedDeps = {
  callGeminiGrounded?: (model: string, parts: Part[], signal?: AbortSignal, temperature?: number) => Promise<GroundedProviderResult>;
};
const turnAborted = () => Object.assign(new Error("the coach turn stopped waiting for the lookup"), { name: "AbortError" });
const queryCount = (r: GroundedProviderResult) => r.groundingMetadata?.webSearchQueries?.length ?? 0;
export async function generateGrounded(args: GroundedArgs, deps: GroundedDeps = {}): Promise<GroundedResult> {
  assertPinnedSdk();
  const { payload } = args;
  return callModel({
    payload, provenance: geminiProvenance,
    target: () => ({ ...resolveTarget(payload.purpose, args.route), sdkVersion: installedGenai().version }),
    ledger: () => ({ userId: args.userId, admin: args.admin }),
    inputHash: () => inputHashFor(payload.parts),
    signal: args.signal, abortError: turnAborted,
    policy: { attempts: 1, budgetMs: args.timeoutMs, attemptMs: args.timeoutMs, backoffMs: [], retryable: () => false },
    transport: {
      send: (signal, model) => (deps.callGeminiGrounded ?? geminiGroundedCall)(model, [...payload.parts], signal, args.temperature ?? 0),
    },
    accept: (result) => ({ ...result, webSearchQueries: queryCount(result) }),
    price: (model, billed) => estimateCostUsd(model, billed.inputTokens, billed.outputTokens),
    surchargeUsd: (result) => groundingCostUsd(queryCount(result)),
    maxAttemptCostUsd: (model) =>
      reserveCostUsd(model, inputTokensUpperBound(payload.parts.map((p) => p.text ?? ""))) + groundingCostUsd(GROUNDING_QUERIES_RESERVED),
  });
}
