import {
  onboardingConfidenceBand,
  type OnboardingFactKey as RealOnboardingFactKey,
  type OnboardingFacts as RealOnboardingFacts,
} from "@/lib/coach/ui-blocks";

export {
  ONBOARDING_FACT_KEYS, ONBOARDING_GOALS, ONBOARDING_ACTIVITIES, ONBOARDING_COOKING_EFFORTS,
  onboardingFactsSchema, onboardingConfidenceBand, type OnboardingConfidenceBand,
} from "@/lib/coach/ui-blocks";
export type OnboardingFacts = RealOnboardingFacts;
export type OnboardingFactKey = RealOnboardingFactKey;
export type Goal = NonNullable<OnboardingFacts["goal"]>;
export type Sex = Exclude<NonNullable<OnboardingFacts["sex"]>, "unspecified">;
export type ActivityLevel = NonNullable<OnboardingFacts["activity"]>;
export type CookingEffort = NonNullable<OnboardingFacts["cookingEffort"]>;
export type SexAnswer = NonNullable<OnboardingFacts["sex"]>;
export type ChipConfidence = "high" | "ghost" | "empty";

export const PREFER_NOT_TO_SAY_NOTE = "No problem. Your numbers will be a close estimate.";

/** Reject non-finite scores before delegating because NaN bypasses threshold checks. */
function bandConfidence(value: number | undefined): ChipConfidence {
  if (value !== undefined && !Number.isFinite(value)) return "empty";
  const band = onboardingConfidenceBand(value);
  return band === "dropped" || band === "none" ? "empty" : band;
}

const ENUM_VALUES: Partial<Record<OnboardingFactKey, ReadonlySet<string>>> = {
  goal: new Set<Goal>(["lose_fat", "recomp", "maintain", "gain_muscle"]),
  sex: new Set<SexAnswer>(["male", "female", "unspecified"]),
  activity: new Set<ActivityLevel>(["sedentary", "light", "moderate", "active", "very_active"]),
  cookingEffort: new Set<CookingEffort>(["none", "minimal", "full"]),
};
const NUMERIC_KEYS: ReadonlySet<OnboardingFactKey> = new Set(["birthYear", "heightCm", "weightKg"]);

function hasFactValue<K extends OnboardingFactKey>(facts: OnboardingFacts, key: K): boolean {
  const value = facts[key];
  if (value === undefined || value === null) return false;
  if (NUMERIC_KEYS.has(key)) return typeof value === "number" && Number.isFinite(value);
  const enumValues = ENUM_VALUES[key];
  if (enumValues) return typeof value === "string" && enumValues.has(value);
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim() !== "";
  return typeof value === "number" ? Number.isFinite(value) : true;
}

export const factValue = <K extends OnboardingFactKey>(facts: OnboardingFacts, key: K): OnboardingFacts[K] | undefined =>
  (hasFactValue(facts, key) ? facts[key] : undefined);

export const effectiveBand = <K extends OnboardingFactKey>(facts: OnboardingFacts, key: K): ChipConfidence =>
  (hasFactValue(facts, key) ? bandConfidence(facts.confidence[key]) : "empty");

export const emptyFacts = (): OnboardingFacts => ({ confidence: {} });
