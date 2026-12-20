/** Pure water unit, goal-column, progress, and greatest-wins merge helpers. */
import type { DayType } from "./types";
import { categoryFor } from "./targets";
export const CUP_ML = 240;
export const OZ_PER_CUP = 8;
export const WATER_GOAL_MIN = 1;
export const WATER_GOAL_MAX = 30;
export const WATER_GOAL_UI_MAX = 20;
export const DEFAULT_WATER_GOAL_CUPS = 8;
export type WaterGoalSettings = {
  water_goal_cups_training?: number | null;
  water_goal_cups_rest?: number | null;
  water_goal_cups?: number | null;
};
export const wholeCups = (ml: number): number => (!Number.isFinite(ml) || ml <= 0 ? 0 : Math.round(ml / CUP_ML));
export const cupsLabel = (cups: number): string => `${cups} ${cups === 1 ? "cup" : "cups"} (${cups * 8} oz)`;
export const cupsToOz = (cups: number): number => cups * OZ_PER_CUP;
export const mergeCups = (mine: number, theirs: number): number => Math.max(mine, theirs);
export const waterProgress = (cups: number, goal: number): { pct: number; met: boolean } =>
  !(goal > 0) ? { pct: 0, met: false }
    : { pct: Math.min(100, Math.max(0, Math.round((cups / goal) * 100))), met: cups >= goal };
export const clampGoal = (cups: number): number => Math.min(WATER_GOAL_MAX, Math.max(WATER_GOAL_MIN, Math.round(cups)));
export const clampUiGoal = (cups: number): number => Math.min(WATER_GOAL_UI_MAX, Math.max(WATER_GOAL_MIN, Math.round(cups)));
export const goalColumnFor = (dayType: DayType): "water_goal_cups_training" | "water_goal_cups_rest" =>
  categoryFor(dayType) === "rest" ? "water_goal_cups_rest" : "water_goal_cups_training";
export const goalLabelFor = (dayType: DayType): string =>
  categoryFor(dayType) === "rest" ? "Rest-day goal" : "Training-day goal";
export function goalFor(dayType: DayType, settings: WaterGoalSettings | undefined): number {
  const goal = Number(settings?.[goalColumnFor(dayType)] ?? settings?.water_goal_cups);
  return Number.isFinite(goal) && goal >= WATER_GOAL_MIN ? goal : DEFAULT_WATER_GOAL_CUPS;
}
export const barScale = (cups: number, goal: number): number => Math.max(cups, goal, WATER_GOAL_MIN);
export const barPct = (value: number, scale: number): number =>
  !(scale > 0) ? 0 : Math.min(100, Math.max(0, Math.round((value / scale) * 100)));
