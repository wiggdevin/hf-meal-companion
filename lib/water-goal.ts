/** Weight-based daily water goal (0.6 oz/lb, clamped 64–160 oz, +16 oz training days). */
import { LB_PER_KG } from "./health/units";
import { categoryFor } from "./targets";
import type { DayType } from "./types";
import { DEFAULT_WATER_GOAL_CUPS, goalFor, OZ_PER_CUP, WATER_GOAL_MIN, type WaterGoalSettings } from "./water";
import type { WaterGoalMode, WaterPrefs } from "./water-prefs";
export const OZ_PER_LB = 0.6;
export const AUTO_GOAL_MIN_OZ = 64;
export const AUTO_GOAL_MAX_OZ = 160;
export const TRAINING_BONUS_OZ = 16;
export const NO_WEIGHT_GOAL_OZ = DEFAULT_WATER_GOAL_CUPS * OZ_PER_CUP;
export type ResolvedWaterGoal = { cups: number; mode: WaterGoalMode; autoCups: number; manualCups: number };
const positive = (value: unknown): number | null => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
};
export function waterWeightKg(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    const kg = positive(candidate);
    if (kg !== null) return kg;
  }
  return null;
}
export function autoGoalOz(weightKg: number | null | undefined, dayType?: DayType): number {
  const kg = positive(weightKg);
  if (kg === null) return NO_WEIGHT_GOAL_OZ;
  const base = Math.min(AUTO_GOAL_MAX_OZ, Math.max(AUTO_GOAL_MIN_OZ, Math.round((kg * LB_PER_KG * OZ_PER_LB) / OZ_PER_CUP) * OZ_PER_CUP));
  const bonus = dayType !== undefined && categoryFor(dayType) !== "rest" ? TRAINING_BONUS_OZ : 0;
  return Math.min(AUTO_GOAL_MAX_OZ, base + bonus);
}
export const autoGoalCups = (weightKg: number | null | undefined, dayType?: DayType): number =>
  autoGoalOz(weightKg, dayType) / OZ_PER_CUP;
export const hasManualGoal = (stored: WaterGoalSettings | undefined | null): boolean =>
  [stored?.water_goal_cups_training, stored?.water_goal_cups_rest, stored?.water_goal_cups].some((value) => {
    const n = positive(value);
    return n !== null && n >= WATER_GOAL_MIN && n !== DEFAULT_WATER_GOAL_CUPS;
  });
export const waterGoalMode = (prefs: WaterPrefs | undefined | null, stored: WaterGoalSettings | undefined | null): WaterGoalMode =>
  prefs?.goal === "auto" || prefs?.goal === "manual" ? prefs.goal : hasManualGoal(stored) ? "manual" : "auto";
export function resolveWaterGoal({ dayType, stored, prefs, weightKg }: {
  dayType: DayType; stored: WaterGoalSettings | undefined | null;
  prefs: WaterPrefs | undefined | null; weightKg: number | null | undefined;
}): ResolvedWaterGoal {
  const autoCups = autoGoalCups(weightKg, dayType);
  const manualCups = goalFor(dayType, stored ?? undefined);
  const mode = waterGoalMode(prefs, stored);
  return { cups: mode === "manual" ? manualCups : autoCups, mode, autoCups, manualCups };
}
