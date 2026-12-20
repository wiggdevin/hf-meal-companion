import type { Goal } from "../types";

export const RATE_PRESETS_BP: Readonly<Record<Goal, readonly number[]>> = {
  lose_fat: [-25, -50, -75], recomp: [0], maintain: [0], gain_muscle: [10, 20, 25],
};
export const DEFAULT_RATE_BP: Readonly<Record<Goal, number>> = {
  lose_fat: -50, recomp: 0, maintain: 0, gain_muscle: 20,
};
export const KCAL_PER_KG = 7700;
export const MAX_DEFICIT_FRACTION = 0.2;
export const MAX_SURPLUS_FRACTION = 0.1;
export const PROTEIN_BASIS_MAX_BMI = 30;
export type RateTargetInput = { tdeeKcal: number; weightBasisKg: number; goalRateBpWeek: number; kcalMin: number };
export type RateTarget = { targetKcal: number; bound: "rate_cap" | "kcal_min" | null; effectiveRatePctWeek: number };
export const validateRate = (goal: Goal, goalRateBpWeek: number) => RATE_PRESETS_BP[goal].includes(goalRateBpWeek);
export const proteinBasisKg = (weightKg: number, heightCm: number) =>
  Math.min(weightKg, PROTEIN_BASIS_MAX_BMI * (heightCm / 100) ** 2);
export const macroMinimumKcal = (mins: { proteinGMin: number; fatGMin: number; carbGMin: number }) =>
  4 * mins.proteinGMin + 9 * mins.fatGMin + 4 * mins.carbGMin;
export function rateTarget(input: RateTargetInput): RateTarget {
  const tdeeKcal = Math.round(input.tdeeKcal);
  const raw = (KCAL_PER_KG * input.weightBasisKg * (input.goalRateBpWeek / 10_000)) / 7;
  const applied = Math.min(MAX_SURPLUS_FRACTION * tdeeKcal, Math.max(-MAX_DEFICIT_FRACTION * tdeeKcal, raw));
  const capped = Math.round(tdeeKcal + applied);
  const targetKcal = Math.max(capped, Math.round(input.kcalMin));
  const bound = targetKcal > capped ? "kcal_min" : applied !== raw ? "rate_cap" : null;
  const appliedKcal = bound === "kcal_min" ? targetKcal - tdeeKcal : applied;
  const effectiveRatePctWeek = input.weightBasisKg > 0
    ? ((appliedKcal * 7) / (KCAL_PER_KG * input.weightBasisKg)) * 100 : 0;
  return { targetKcal, bound, effectiveRatePctWeek };
}

export function confirmedRate(goal: Goal | null | undefined, goalRateBpWeek: number | null | undefined): number | null {
  if (!goal) return null;
  if (DEFAULT_RATE_BP[goal] === 0) return 0;
  return typeof goalRateBpWeek === "number" && goalRateBpWeek !== 0 && validateRate(goal, goalRateBpWeek)
    ? goalRateBpWeek : null;
}
type GoalRateSettings = { goal?: Goal | null; goalRateBpWeek?: number | null };
// Only a goal change chooses a default rate; other edits never backfill an unconfirmed rate.
export function settingsWithGoalRate<T extends GoalRateSettings>(before: GoalRateSettings, after: T): T {
  const goal = after.goal ?? null;
  const chosen = after.goalRateBpWeek;
  const valid = typeof chosen === "number" && validateRate(goal ?? "maintain", chosen);
  if (goal === (before.goal ?? null)) {
    return goal === null || chosen == null || valid ? after : { ...after, goalRateBpWeek: before.goalRateBpWeek ?? null };
  }
  return { ...after, goalRateBpWeek: goal === null ? null : valid ? chosen : DEFAULT_RATE_BP[goal] };
}
