import type { OnboardingFacts } from "@/components/Onboarding/facts";
import { createOnboardingState, PREFERENCE_FLAGS, type OnboardingState, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import type { ActivityLevel, Settings } from "@/lib/types";

export type FactsLike = OnboardingFacts;
const KNOWN_FLAGS = new Set<string>(PREFERENCE_FLAGS);

export const knownPreferenceFlags = (dietFlags: readonly string[] | undefined): PreferenceFlag[] =>
  (dietFlags ? dietFlags.filter((flag): flag is PreferenceFlag => KNOWN_FLAGS.has(flag)) : []);

export const factsToPartialSettings = (facts: FactsLike): Partial<Settings> => ({
  ...(facts.goal !== undefined ? { goal: facts.goal } : {}),
  ...(facts.sex !== undefined ? { sex: facts.sex } : {}),
  ...(facts.birthYear !== undefined ? { birthYear: facts.birthYear } : {}),
  ...(facts.heightCm !== undefined ? { heightCm: facts.heightCm } : {}),
  ...(facts.weightKg !== undefined ? { weightKg: facts.weightKg } : {}),
  ...(facts.activity !== undefined ? { activityLevel: facts.activity } : {}),
});

export const applyFactsToSettings = (base: Settings, facts: FactsLike): Settings => ({ ...base, ...factsToPartialSettings(facts) });

export type PlanStateAnswers = {
  goalRateBpWeek: number | null; activityLevel: ActivityLevel; trainingWeekdays: readonly number[];
  mealsPerDay: number | null; firstMealTime: string | null; countryCode?: string | null;
};

/** Bridges confirmed v2 facts onto OnboardingState (step pinned to 5, conservative defaults). */
export function buildOnboardingStateFromFacts(settings: Settings, facts: FactsLike, plan?: PlanStateAnswers): OnboardingState {
  const state = createOnboardingState(settings, 5);
  const goalRateBpWeek = plan ? plan.goalRateBpWeek : facts.goal && facts.goal !== state.goal ? null : state.goalRateBpWeek;
  const activityLevel = plan?.activityLevel ?? facts.activity ?? "sedentary";
  const flags = facts.dietFlags !== undefined ? knownPreferenceFlags(facts.dietFlags) : state.flags;
  return {
    // `savedFlags` and `savedText` only serve the classic flow's text reading. Here they would change the target request key.
    ...state, savedFlags: undefined, savedText: undefined, flags, goalRateBpWeek, activityLevel,
    ...(plan ? {
      trainingWeekdays: [...plan.trainingWeekdays].sort((a, b) => a - b),
      mealsPerDay: plan.mealsPerDay, firstMealTime: plan.firstMealTime,
      ...(plan.countryCode !== undefined ? { countryCode: plan.countryCode } : {}),
    } : {}),
  };
}
