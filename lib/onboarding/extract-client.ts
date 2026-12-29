"use client";
/** Free-text onboarding fact extraction: safety check -> fast path -> allowlist -> server model. */
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { onboardingCallBudgetRemaining } from "@/lib/coach/onboarding-call-budget";
import { extractFastPath } from "@/lib/coach/onboarding-fast-path";
import { onboardingMayReachModel } from "@/lib/coach/onboarding-allowlist";
import { onboardingSafetyCheck, type OnboardingSafetyVerdict } from "@/lib/coach/onboarding-safety";
import { ONBOARDING_FACT_KEYS, onboardingConfidenceBand, onboardingFactsSchema, type OnboardingFactKey,
  type OnboardingFacts } from "@/lib/coach/ui-blocks";
import { ageFromBirthYear, displayHeight, displayHeightShort, displayWeight, ONBOARDING_DEFAULT_UNITS,
  type OnboardingUnits } from "@/lib/onboarding/units";

export type OnboardingBlockedReason = Extract<OnboardingSafetyVerdict, { blocked: true }>["reason"];
export type OnboardingFactsDisplay = { height?: string; heightShort?: string; weight?: string; age?: number };
export type OnboardingExtractResult = {
  status: "ok" | "blocked" | "local_only" | "budget_exceeded" | "failed" | "offline";
  facts: OnboardingFacts;
  blockedReason?: OnboardingBlockedReason;
  modelCalled: boolean;
  callsUsed: number;
  display: OnboardingFactsDisplay;
};
export type ExtractOptions = {
  callsUsed?: number;
  units?: OnboardingUnits;
  now?: Date;
  online?: boolean;
  account?: AccountHandle;
  fetchImpl?: typeof fetch;
};
const MODEL_FIELDS: readonly OnboardingFactKey[] = ["goal", "activity", "cookingEffort"];
const BLOCKED_REASONS: readonly OnboardingBlockedReason[] = ["emergency", "medical", "allergy_or_condition", "symptom"];
function routeAnswer(value: unknown):
  | { status: "ok"; facts: OnboardingFacts }
  | { status: "blocked"; reason: OnboardingBlockedReason }
  | { status: "budget_exceeded" | "failed" | "not_sent" }
  | null {
  if (typeof value !== "object" || value === null) return null;
  const status = (value as { status?: unknown }).status;
  if (status === "blocked") {
    const reason = (value as { reason?: unknown }).reason;
    return { status, reason: BLOCKED_REASONS.includes(reason as OnboardingBlockedReason)
      ? reason as OnboardingBlockedReason : "allergy_or_condition" };
  }
  if (status === "budget_exceeded" || status === "failed" || status === "not_sent") return { status };
  if (status !== "ok") return null;
  const parsed = onboardingFactsSchema.safeParse((value as { facts?: unknown }).facts);
  return parsed.success ? { status: "ok", facts: parsed.data } : null;
}
/** Per field, higher confidence wins; `primary` (fast path) wins ties. */
export function mergeOnboardingFacts(primary: OnboardingFacts, secondary: OnboardingFacts): OnboardingFacts {
  const out: Record<string, unknown> = {};
  const confidence: Partial<Record<OnboardingFactKey, number>> = {};
  for (const key of ONBOARDING_FACT_KEYS) {
    const [a, b, ca, cb] = [primary[key], secondary[key], primary.confidence[key], secondary.confidence[key]];
    const useB = b !== undefined && Number.isFinite(cb) && (a === undefined || !Number.isFinite(ca) || cb! > ca!);
    if (useB) { out[key] = b; confidence[key] = cb; }
    else if (a !== undefined && Number.isFinite(ca)) { out[key] = a; confidence[key] = ca; }
  }
  return { ...(out as Omit<OnboardingFacts, "confidence">), confidence };
}

export function onboardingFactsDisplay(
  facts: Pick<OnboardingFacts, "heightCm" | "weightKg" | "birthYear">,
  units: OnboardingUnits = ONBOARDING_DEFAULT_UNITS,
  now: Date = new Date(),
): OnboardingFactsDisplay {
  const height = displayHeight(facts.heightCm, units.height);
  const weight = displayWeight(facts.weightKg, units.weight);
  const age = ageFromBirthYear(facts.birthYear, now);
  return {
    ...(height ? { height, heightShort: displayHeightShort(facts.heightCm, units.height) } : {}),
    ...(weight ? { weight } : {}),
    ...(age !== null ? { age } : {}),
  };
}

export async function extractOnboardingFacts(text: string, opts: ExtractOptions = {}): Promise<OnboardingExtractResult> {
  const now = opts.now ?? new Date();
  const units = opts.units ?? ONBOARDING_DEFAULT_UNITS;
  const callsUsed = Number.isFinite(opts.callsUsed) && opts.callsUsed! >= 0 ? Math.floor(opts.callsUsed!) : 0;
  const value = typeof text === "string" ? text.trim().slice(0, 2_000) : "";
  const done = (
    status: OnboardingExtractResult["status"], facts: OnboardingFacts,
    modelCalled: boolean, blockedReason?: OnboardingBlockedReason,
  ): OnboardingExtractResult => ({
    status, facts, modelCalled, callsUsed: callsUsed + (modelCalled ? 1 : 0),
    ...(blockedReason ? { blockedReason } : {}), display: onboardingFactsDisplay(facts, units, now),
  });
  if (!value) return done("ok", { confidence: {} }, false);
  const safety = onboardingSafetyCheck(value);
  if (safety.blocked) return done("blocked", { confidence: {} }, false, safety.reason);
  const local = extractFastPath(value, now) as OnboardingFacts;
  if (!MODEL_FIELDS.some((k) => onboardingConfidenceBand(local.confidence[k]) !== "high")) return done("ok", local, false);
  if (!onboardingMayReachModel(value)) return done("local_only", local, false);
  if (!onboardingCallBudgetRemaining(callsUsed)) return done("budget_exceeded", local, false);
  if (!(opts.online ?? (typeof navigator === "undefined" ? true : navigator.onLine !== false))) return done("offline", local, false);
  const h = opts.account ?? accountHandle();
  let body: unknown;
  try {
    const response = await accountFetch(h, "/api/onboarding/extract", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: value, callsUsedThisSession: callsUsed }),
    }, { budget: "propose", fetchImpl: opts.fetchImpl });
    if (!response.ok) return done(response.status === 429 ? "budget_exceeded" : "failed", local, false);
    body = await accountJson<unknown>(h, response);
  } catch (e) {
    rethrowAccountChanged(e);
    return done("failed", local, false);
  }
  const answer = routeAnswer(body);
  if (!answer) return done("failed", local, false);
  if (answer.status === "blocked") return done("blocked", { confidence: {} }, false, answer.reason);
  if (answer.status === "budget_exceeded") return done("budget_exceeded", local, false);
  if (answer.status === "not_sent") return done("local_only", local, false);
  if (answer.status !== "ok") return done("failed", local, true);
  return done("ok", mergeOnboardingFacts(local, answer.facts), true);
}
