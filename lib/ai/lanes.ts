/** Single source of truth for pinned model ids across all lanes (never env-driven). */
import { CLEARED, type CallProvider, type DataClass } from "@/lib/ai/call-registry";

export type LaneName = "route" | "mechanical" | "converse" | "capture" | "plan" | "lookup" | "judge";
export type Lane = {
  job: string; provider: CallProvider | null; model: string | null; fallback: string | null;
  budgetMs: number | null; budgetNote: string; wired: boolean;
};
export const LANES = {
  route: { job: "classify the coach turn (intent pre-pass)", provider: "typesafe", model: "jev-latest", fallback: null, budgetMs: 3_000, budgetNote: "lib/coach/intent.ts deadlineMs", wired: true },
  mechanical: { job: "fast-path actions and deterministic blocks", provider: null, model: null, fallback: null, budgetMs: null, budgetNote: "no model call", wired: true },
  converse: { job: "the coach tool loop", provider: "google", model: "gemini-3.6-flash", fallback: "gemini-3.8-flash", budgetMs: null, budgetNote: "lib/coach/turn.ts TURN_LIMITS", wired: true },
  capture: { job: "photo, voice, label and text to items", provider: "google", model: "gemini-3.8-flash", fallback: "gemini-3.6-flash", budgetMs: null, budgetNote: "lib/ai/adapter.ts DEFAULT_CALL_TIMEOUT_MS", wired: true },
  plan: { job: "read a Plan photo or document", provider: "openrouter", model: "google/gemini-3-flash-preview", fallback: "gemini-3.8-flash", budgetMs: null, budgetNote: "the Plan reader's per-request budget", wired: true },
  lookup: { job: "web-grounded food and nutrition facts (§3.3)", provider: "google", model: "gemini-3.8-flash", fallback: null, budgetMs: 8_000, budgetNote: "sequential tool hop inside coach budget", wired: true },
  judge: { job: "facets, safety, sanity, ranking", provider: "typesafe", model: "jev-latest", fallback: null, budgetMs: 3_000, budgetNote: "caller deadlineMs", wired: true },
} as const satisfies Record<LaneName, Lane>;
export const OPENROUTER_COACH_CANDIDATES = [
  "google/gemini-3.8-flash", "google/gemini-4-hydrogen", "google/gemini-4-neon", "deepseek/deepseek-v4.1-flash",
] as const;
export const OPENROUTER_PINS = {
  coach: "google/gemini-3-flash-preview", coachFallback: "google/gemini-3-flash-preview",
  planPhoto: LANES.plan.model, planDocument: LANES.plan.model, capture: "google/gemini-3-flash-preview",
  onboardingExtract: "google/gemini-3-flash-preview", captureVoice: "google/gemini-3-flash-preview",
} as const;
export const isRoutedGemini = (model: string): boolean => model.startsWith("google/gemini-");
export function laneCleared(name: LaneName): readonly DataClass[] {
  const provider = (LANES[name] as Lane).provider;
  return provider === null ? [] : CLEARED[provider];
}
const REJECTS_MINIMAL_THINKING: ReadonlySet<string> =
  new Set(["gemini-3.8-flash", "gemini-3.7-flash"]);
/** These models answer 400 to MINIMAL; LOW is their lowest level. Every Gemini 4 model is one of them (#313). */
export const rejectsMinimalThinking = (model: string): boolean =>
  model.startsWith("gemini-4-") || REJECTS_MINIMAL_THINKING.has(model);
