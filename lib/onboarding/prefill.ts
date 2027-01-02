import type { FactsLike } from "@/components/Onboarding/v2/facts-bridge";
import { applyFactsToSettings } from "@/components/Onboarding/v2/facts-bridge";
import { activityFor, trainingWeekdaysFor, type DayAnswer, type PlanAnswers, type WeekAnswer } from "@/components/Onboarding/v2/plan-answers";
import { effectiveBand } from "@/components/Onboarding/facts/types";
import type { OnboardingState } from "@/lib/profile/onboarding-state";
import { LB_PER_KG } from "@/lib/profile/pace";
import { settingsWithPrefsAnswers } from "@/lib/profile/onboarding-prefs-parse";
import { defaultSettings } from "@/lib/store";
import type { OnboardingAnswerKey } from "@/lib/coach/ui-blocks";
import type { Settings } from "@/lib/types";

const BODY_KEYS = ["birthYear", "sex", "heightCm", "weightKg", "activity"] as const;
const validWeekdays = (days: readonly number[] | null | undefined): number[] | undefined => {
  if (!Array.isArray(days)) return undefined;
  const clean = [...new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  return clean.length > 0 ? clean : undefined;
};

/** Reads already-known, valid account settings into onboarding facts without fabricating missing values. */
export function factsFromSettings(settings: Partial<Settings> | null | undefined): FactsLike {
  if (!settings) return { confidence: {} };
  const out: FactsLike = { confidence: {} };
  const set = <K extends OnboardingAnswerKey>(key: K, value: FactsLike[K] | undefined) => {
    if (value === undefined) return;
    (out as Record<string, unknown>)[key] = value;
    out.confidence[key] = 1;
  };
  if (settings.goal === "lose_fat" || settings.goal === "recomp" || settings.goal === "maintain" || settings.goal === "gain_muscle") {
    set("goal", settings.goal);
  }
  if (settings.sex === "male" || settings.sex === "female") {
    set("sex", settings.sex);
  }
  if (typeof settings.birthYear === "number" && Number.isInteger(settings.birthYear) && settings.birthYear >= 1900 && settings.birthYear <= new Date().getUTCFullYear()) {
    set("birthYear", settings.birthYear);
  }
  if (typeof settings.heightCm === "number" && Number.isFinite(settings.heightCm) && settings.heightCm > 0 && settings.heightCm <= 260) {
    set("heightCm", settings.heightCm);
  }
  if (typeof settings.weightKg === "number" && Number.isFinite(settings.weightKg) && settings.weightKg > 0 && settings.weightKg <= 400) {
    set("weightKg", settings.weightKg);
  }
  if (settings.activityLevel === "sedentary" || settings.activityLevel === "light" || settings.activityLevel === "moderate"
    || settings.activityLevel === "active" || settings.activityLevel === "very_active") {
    set("activity", settings.activityLevel);
  }
  const days = validWeekdays(settings.trainingWeekdays);
  if (days) set("trainingWeekdays", days);
  if (typeof settings.mealsPerDay === "number" && Number.isInteger(settings.mealsPerDay) && settings.mealsPerDay >= 2 && settings.mealsPerDay <= 6) {
    set("mealsPerDay", settings.mealsPerDay);
  }
  return out;
}

/** Merges two fact objects; `overlay` wins on any key it carries. */
export function mergeConfirmedFacts(base: FactsLike, overlay: FactsLike): FactsLike {
  const next: FactsLike = { ...base, confidence: { ...base.confidence } };
  for (const key of Object.keys(overlay) as OnboardingAnswerKey[]) {
    if ((key as string) === "confidence" || overlay[key] === undefined) continue;
    (next as Record<string, unknown>)[key] = overlay[key];
    next.confidence[key] = overlay.confidence[key] ?? 1;
  }
  return next;
}

/** Overlays a stored partial Settings draft onto account-seeded facts. */
export const mergeSettingsIntoFacts = (baseFacts: FactsLike, partial: Partial<Settings> | null | undefined): FactsLike =>
  mergeConfirmedFacts(baseFacts, factsFromSettings(partial));

/** Starts on `facts` when a non-opener draft exists or the account already has a known goal. */
export function initialBeatFor(draftBeat: string | null | undefined, facts: FactsLike): "opener" | "facts" {
  if (draftBeat === "opener") return "opener";
  if (draftBeat && draftBeat !== "opener") return "facts";
  return effectiveBand(facts, "goal") === "high" ? "facts" : "opener";
}

export const hasKnownBodyFacts = (facts: FactsLike): boolean =>
  BODY_KEYS.some((key) => effectiveBand(facts, key) !== "empty");

/** Derives pre-filled beat defaults from already-known settings and conversationally extracted facts. */
export function prefillPlanAnswers(base: Settings | null, facts: FactsLike): {
  week: WeekAnswer | null;
  day: DayAnswer | null;
  goalWeightLb: number | null;
} {
  const days = facts.trainingWeekdays ?? validWeekdays(base?.trainingWeekdays);
  const noWorkouts = Array.isArray(facts.trainingWeekdays) && facts.trainingWeekdays.length === 0;
  const activityOverride = facts.activity ?? base?.activityLevel ?? null;
  const dailyMovement = facts.dailyMovement ?? null;
  const week: WeekAnswer | null = (days !== undefined || noWorkouts || activityOverride !== null || dailyMovement !== null)
    ? { trainingWeekdays: noWorkouts ? [] : [...(days ?? [])], noWorkouts, dailyMovement, activityOverride, skipped: false }
    : null;

  const mealsPerDay = facts.mealsPerDay ?? (typeof base?.mealsPerDay === "number" ? base.mealsPerDay : null);
  const firstMealTime = facts.firstMealTime ?? null;
  const hasCountry = typeof base?.countryCode === "string" && base.countryCode.length > 0;
  const day: DayAnswer | null = (mealsPerDay !== null || firstMealTime !== null || hasCountry)
    ? { mealsPerDay, firstMealTime, inUs: hasCountry ? base!.countryCode === "US" : true }
    : null;

  const rawGoalLb = typeof facts.targetWeightKg === "number" && Number.isFinite(facts.targetWeightKg)
    ? Math.round(facts.targetWeightKg * LB_PER_KG) : null;
  const goalWeightLb = rawGoalLb !== null && rawGoalLb >= 50 && rawGoalLb <= 880 ? rawGoalLb : null;

  return { week, day, goalWeightLb };
}

/** Builds pre-filled Settings for the accessible manual form escape hatch without losing any answers or rules given so far. */
export function manualFallbackSettings(base: Settings | null, facts: FactsLike, plan: PlanAnswers): Settings {
  const merged = applyFactsToSettings(base ?? defaultSettings(), facts);
  const hasExplicitPractices = plan.practices !== null;
  const baseForPrefs = hasExplicitPractices && merged.dietPrefs
    ? { ...merged, dietPrefs: { ...merged.dietPrefs, flags: [] } }
    : merged;
  const resolvedFlags: readonly string[] = plan.practices ?? facts.dietFlags ?? [];
  const withPrefs = settingsWithPrefsAnswers(baseForPrefs, {
    additionalFlags: resolvedFlags.length > 0 ? resolvedFlags : undefined,
    cuisines: plan.cuisines ?? null,
    dislikes: plan.dislikes ?? null,
  });
  const days = plan.week ? trainingWeekdaysFor(plan.week) : facts.trainingWeekdays ?? withPrefs.trainingWeekdays;
  const activityLevel = plan.week ? activityFor(plan.week) : withPrefs.activityLevel;
  const mealsPerDay = plan.day?.mealsPerDay ?? facts.mealsPerDay ?? withPrefs.mealsPerDay;
  return {
    ...withPrefs,
    activityLevel,
    trainingWeekdays: days ?? null,
    mealsPerDay,
    ...(plan.paceBp !== null ? { goalRateBpWeek: plan.paceBp } : {}),
  };
}

/** Extracts only explicitly entered fields from the step-by-step form so switching back to guided setup keeps edits without fabricating blanks. */
export function partialSettingsFromManualState(base: Settings | null, state: OnboardingState): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (state.body.sex === "male" || state.body.sex === "female") out.sex = state.body.sex;
  const birthYear = Number(state.body.birthYear);
  if (state.body.birthYear.trim() && Number.isInteger(birthYear) && birthYear >= 1900 && birthYear <= new Date().getUTCFullYear()) {
    out.birthYear = birthYear;
  }
  const heightCm = Number(state.body.heightCm);
  if (state.body.heightCm.trim() && Number.isFinite(heightCm) && heightCm > 0 && heightCm <= 260) {
    out.heightCm = heightCm;
  }
  const rawWeight = Number(state.weight);
  if (state.weight.trim() && Number.isFinite(rawWeight) && rawWeight > 0) {
    const kg = state.weightSeed && state.weight === state.weightSeed.text && state.weightUnit === state.weightSeed.unit
      ? state.weightSeed.kg
      : state.weightUnit === "lb" ? rawWeight / LB_PER_KG : rawWeight;
    if (kg > 0 && kg <= 400) out.weightKg = Math.round(kg * 10) / 10;
  }
  if (state.activityLevel) out.activityLevel = state.activityLevel;
  if (state.goal) out.goal = state.goal;
  if (state.trainingWeekdays.length > 0) out.trainingWeekdays = [...state.trainingWeekdays];
  if (state.mealsPerDay !== null) out.mealsPerDay = state.mealsPerDay;
  if (state.flags.length > 0 || state.prefsText.trim() || base?.dietPrefs) {
    out.dietPrefs = {
      ...(base?.dietPrefs ?? {}),
      flags: [...state.flags],
      ...(state.prefsText.trim() ? { text: state.prefsText.trim() } : {}),
    };
  }
  return out;
}
