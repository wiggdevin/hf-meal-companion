/** Capture model orchestration: OpenRouter-primary for text/photo/label, Gemini-primary for voice. */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  classifyFailure, generateStructured, isCapacityFailure, MODELS, ProviderHttpError, SchemaRejection,
  type GenerateDeps, type RouteOverride,
} from "@/lib/ai/adapter";
import { openRouterAttested } from "@/lib/ai/attestation";
import { isCallerCancellation, isPermissionDeniedFailure, worthAnotherModel } from "@/lib/ai/failures";
import { LANES } from "@/lib/ai/lanes";
import { captureOpenRouterModel, captureVoiceOpenRouterModel, modelProvider } from "@/lib/ai/models";
import { generateOpenRouter, type OpenRouterDeps } from "@/lib/ai/openrouter";
import { CAPTURE_TWIN, type CaptureOpenRouterPurpose, type OpenRouterPayload } from "@/lib/ai/openrouter-payloads";
import type { GeminiPayload } from "@/lib/ai/payloads";
import { PROMPTS } from "@/lib/ai/prompts";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { providerFallbackWorthTrying } from "@/lib/ai/provider-fallback";
import { CAPTURE_SCHEMAS, type CaptureItems, type CapturePurpose, type LabelNutrients } from "@/lib/ai/schemas";
import type { CaptureMethod } from "@/lib/capture/flags";
import { HttpError } from "@/lib/server/auth";

export const PURPOSE_BY_METHOD: Record<CaptureMethod, CapturePurpose> = {
  text: "textToItems", voice: "voiceToItems", label: "labelToNutrients", photo: "photoToItems",
};
export type CaptureCtx = { userId: string; admin: SupabaseClient } & (
  | { openRouter?: undefined; openRouterFallback?: undefined; inputHash?: string }
  | { openRouter: OpenRouterPayload<CaptureOpenRouterPurpose>; openRouterFallback?: undefined; inputHash: string }
  | { openRouter?: undefined; openRouterFallback: OpenRouterPayload<CaptureOpenRouterPurpose>; inputHash: string }
);
export type CaptureDeps = GenerateDeps & { generateOpenRouter?: typeof generateOpenRouter; openRouterDeps?: OpenRouterDeps };
export type CaptureOutput = { textToItems: CaptureItems; voiceToItems: CaptureItems; photoToItems: CaptureItems; labelToNutrients: LabelNutrients };
const FALLBACK = LANES.capture.fallback;
const [CAPTURE_BUDGET_MS, PRIMARY_BUDGET_MS, FALLBACK_BUDGET_MS, FALLBACK_PREPARE_MS, MIN_FALLBACK_MS, OPENROUTER_BUDGET_MS] =
  [20_000, 9_000, 11_000, 1_500, 4_000, 8_000];
const refusalFor = (purpose: CapturePurpose) => purpose === "labelToNutrients"
  ? (value: unknown) => ((value as LabelNutrients).labelReadable === false ? "no readable nutrition label" : null) : undefined;
export const fallbackBudgetMs = (elapsedMs: number): number | null => {
  const left = CAPTURE_BUDGET_MS - elapsedMs - FALLBACK_PREPARE_MS;
  return left < MIN_FALLBACK_MS ? null : Math.min(FALLBACK_BUDGET_MS, left);
};
export const geminiPrimaryBudgetMs = (leftMs: number): number | null => {
  const primary = Math.min(PRIMARY_BUDGET_MS, leftMs - FALLBACK_PREPARE_MS - MIN_FALLBACK_MS);
  return primary >= MIN_FALLBACK_MS ? primary : null;
};
const worthFallback = (e: unknown) =>
  !isCallerCancellation(e) && !(e instanceof HttpError) && !(e instanceof SchemaRejection)
  && ((e instanceof Error && e.name === "AbortError") || worthAnotherModel(e));
export const captureOpenRouterReady = (): boolean => openRouterConfigured() && openRouterAttested();
export function worthGemini(e: unknown): boolean {
  if (isCallerCancellation(e) || e instanceof HttpError || e instanceof SchemaRejection) return false;
  if (e instanceof ProviderHttpError || classifyFailure(e) === "timeout") return true;
  if (e instanceof TypeError && e.message === "fetch failed") return true;
  return e instanceof Error && !e.message.startsWith("refused:") && isCapacityFailure(e);
}
const outOfTime = () => Object.assign(new Error("the capture budget ran out before Gemini could be asked"), { name: "AbortError" });
const boundedError = (e: unknown) =>
  e instanceof Error ? { name: e.name, message: e.message.slice(0, 500) } : { name: "UnknownError", message: "non-Error rejection" };

export async function runCapture<P extends CapturePurpose>(
  payload: GeminiPayload<P>, ctx: CaptureCtx, deps: CaptureDeps = {},
): Promise<CaptureOutput[P]> {
  const purpose: P = payload.purpose;
  const prompt = PROMPTS[purpose];
  const startedAt = Date.now();
  const routeState: { provider: "google" | "openrouter"; modelId: string } = { provider: "google", modelId: MODELS[purpose] };
  const refuse = refusalFor(purpose);
  const generate = (route: RouteOverride | undefined, timeoutMs: number | undefined) =>
    generateStructured({
      payload, userId: ctx.userId, admin: ctx.admin, schema: CAPTURE_SCHEMAS[purpose],
      maxOutputTokens: prompt.maxOutputTokens, route, timeoutMs,
      abandonOnCapacity: route === undefined && FALLBACK !== null, refuse,
    }, deps) as Promise<CaptureOutput[P]>;
  const openRouter = (orPayload: OpenRouterPayload<CaptureOpenRouterPurpose>, model: string, ms: number) =>
    (deps.generateOpenRouter ?? generateOpenRouter)({
      payload: orPayload, userId: ctx.userId, admin: ctx.admin, modelId: model,
      schema: CAPTURE_SCHEMAS[purpose], maxOutputTokens: prompt.maxOutputTokens,
      timeoutMs: ms, attemptTimeoutMs: ms, abandonOnCapacity: true, inputHash: ctx.inputHash, refuse,
    }, deps.openRouterDeps) as Promise<CaptureOutput[P]>;
  const twin = ctx.openRouter ?? ctx.openRouterFallback;
  if (twin && CAPTURE_TWIN[twin.purpose] !== purpose) {
    console.error("capture refused a mismatched OpenRouter payload", { purpose, openRouterPurpose: twin.purpose });
    throw new HttpError(500, "internal", "Capture is unavailable right now.");
  }
  const withFallback = async (run: () => Promise<CaptureOutput[P]>): Promise<CaptureOutput[P]> => {
    try {
      return await run();
    } catch (e) {
      if (!ctx.openRouterFallback || !(isPermissionDeniedFailure(e) || providerFallbackWorthTrying(e))) throw e;
      const left = CAPTURE_BUDGET_MS - (Date.now() - startedAt);
      if (left < MIN_FALLBACK_MS) throw e;
      const orModel = captureVoiceOpenRouterModel();
      console.warn("capture fell back to openrouter after gemini failed", {
        purpose, to: orModel, after: `${Date.now() - startedAt} ms`, error: boundedError(e),
      });
      routeState.provider = "openrouter";
      routeState.modelId = orModel;
      return openRouter(ctx.openRouterFallback, orModel, left);
    }
  };
  try {
    if (ctx.openRouter) {
      const orModel = captureOpenRouterModel();
      try {
        return await openRouter(ctx.openRouter, orModel, OPENROUTER_BUDGET_MS);
      } catch (e) {
        if (!worthGemini(e)) { routeState.provider = "openrouter"; routeState.modelId = orModel; throw e; }
        console.warn("capture fell back to gemini", {
          purpose, from: orModel, after: `${Date.now() - startedAt} ms`, error: boundedError(e),
        });
      }
    }
    const left = CAPTURE_BUDGET_MS - (Date.now() - startedAt);
    if (left <= 0) throw outOfTime();
    if (!FALLBACK) return await withFallback(() => generate(undefined, ctx.openRouter ? left : undefined));
    const primaryMs = geminiPrimaryBudgetMs(left);
    if (primaryMs === null) {
      routeState.modelId = FALLBACK;
      return await withFallback(() => generate({ provider: "google", modelId: FALLBACK }, left));
    }
    try {
      return await generate(undefined, primaryMs);
    } catch (e) {
      // Skip same-key Gemini fallback when another provider fallback is waiting so it isn't starved.
      const budget = !ctx.openRouterFallback && worthFallback(e) ? fallbackBudgetMs(Date.now() - startedAt) : null;
      if (budget === null) return await withFallback(() => Promise.reject(e));
      routeState.modelId = FALLBACK;
      return await withFallback(() => generate({ provider: "google", modelId: FALLBACK }, budget));
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof SchemaRejection) {
      throw new HttpError(422, "schema_invalid", "The model returned a shape we do not accept.");
    }
    console.error("capture generation failed", {
      purpose, provider: routeState.provider === "openrouter" ? routeState.provider : modelProvider(routeState.modelId), modelId: routeState.modelId, error: boundedError(e),
    });
    const message = e instanceof Error ? e.message : "";
    throw new HttpError(503, "provider_unavailable",
      message.startsWith("circuit open") ? "Capture is unavailable right now." : "Capture did not answer. Try again.");
  }
}
