/** Pinned model exports, prices, and token upper-bound helpers (re-exported by adapter.ts). */
import { openRouterAttested } from "@/lib/ai/attestation";
import { LANES, OPENROUTER_PINS } from "@/lib/ai/lanes";
import { openRouterConfigured } from "@/lib/ai/provider-env";

export const GEMINI_FLASH = LANES.capture.model;
export const GEMINI_COACH = LANES.converse.model;
const wantsOpenRouter = process.env.COACH_PROVIDER === "openrouter";
const openRouterReady = wantsOpenRouter && openRouterConfigured() && openRouterAttested();
if (wantsOpenRouter && !openRouterReady) {
  console.warn("[lib/ai/models] COACH_PROVIDER=openrouter is not ready — falling back to the Gemini pin.");
}
export const COACH_PROVIDER: "google" | "openrouter" = openRouterReady ? "openrouter" : "google";
export const COACH_MODEL_ID: string = COACH_PROVIDER === "openrouter" ? OPENROUTER_PINS.coach : GEMINI_COACH;
export const COACH_FALLBACK_MODEL_ID = LANES.converse.fallback;
export const coachOpenRouterFallbackModel = (): string => OPENROUTER_PINS.coachFallback;
export const isOpenRouterModelId = (modelId: string): boolean =>
  (COACH_PROVIDER === "openrouter" && modelId === COACH_MODEL_ID) || modelId === coachOpenRouterFallbackModel();
export const planPhotoModel = (): string => OPENROUTER_PINS.planPhoto;
export const planDocumentModel = (): string => OPENROUTER_PINS.planDocument;
export const captureOpenRouterModel = (): string => OPENROUTER_PINS.capture;
export const onboardingExtractOpenRouterModel = (): string => OPENROUTER_PINS.onboardingExtract;
export const captureVoiceOpenRouterModel = (): string => OPENROUTER_PINS.captureVoice;
export const JEV_MODEL = LANES.judge.model;
export const MODELS = {
  textToItems: GEMINI_FLASH,
  voiceToItems: GEMINI_FLASH,
  labelToNutrients: GEMINI_FLASH,
  photoToItems: GEMINI_FLASH,
  coach: GEMINI_COACH,
  weeklyReview: GEMINI_COACH,
  "coach-transcribe": GEMINI_FLASH,
  "photoToIdeas-gemini": LANES.plan.fallback,
  "documentToPlan-gemini": LANES.plan.fallback,
  lookup: LANES.lookup.model,
  "onboarding-extract": GEMINI_FLASH,
  "social-text-moderation": GEMINI_FLASH,
  "social-vision-moderation": GEMINI_FLASH,
} as const;
export type Purpose = keyof typeof MODELS;
export const PRICE_PER_MILLION_TOKENS: Record<string, { input: number; output: number }> = {
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3.7-flash": { input: 0.75, output: 3.75 },
};

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICE_PER_MILLION_TOKENS[model];
  if (!price) throw new Error(`no price is recorded for model '${model}'`);
  return (inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output;
}
export const MAX_OUTPUT_TOKENS_CEILING = 65_536;
export const MEDIA_TOKENS_CEILING = 16_384;
const PROMPT_OVERHEAD_TOKENS = 4_096;
export const inputTokensUpperBound = (texts: readonly string[], mediaParts = 0): number =>
  texts.reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0)
  + mediaParts * MEDIA_TOKENS_CEILING + PROMPT_OVERHEAD_TOKENS;
export const reserveCostUsd = (
  model: string, inputTokens: number, maxOutputTokens = MAX_OUTPUT_TOKENS_CEILING,
): number => estimateCostUsd(model, inputTokens, maxOutputTokens);
export const modelProvider = (model: string): "google" | null =>
  model.startsWith("gemini-") ? "google" : null;
