import { macroMinimumKcal } from "@/lib/profile/rate-goal";

export type FloorTargets = {
  kcal_train: number; kcal_rest: number;
  protein_g: number | null; fat_g: number | null; carb_g: number | null;
  kcal_min: number; protein_g_min: number; fat_g_min: number; carb_g_min: number;
};

export const FAT_G_FLOOR = 50;
const minimum = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

/** Checks account revision minimums (never below macro minimum kcal or 50 g fat); order is protein, fat, carbs, kcal. */
export function violatesFloors(proposed: Partial<FloorTargets>, active: FloorTargets): string | null {
  const proteinMin = minimum(active.protein_g_min);
  const fatMin = Math.max(minimum(active.fat_g_min), FAT_G_FLOOR);
  const carbMin = minimum(active.carb_g_min);
  const kcalMin = Math.max(minimum(active.kcal_min),
    macroMinimumKcal({ proteinGMin: proteinMin, fatGMin: fatMin, carbGMin: carbMin }));
  const checks: [keyof FloorTargets, number, string][] = [
    ["protein_g", proteinMin, "g"], ["fat_g", fatMin, "g"], ["carb_g", carbMin, "g"],
    ["kcal_train", kcalMin, "kcal"], ["kcal_rest", kcalMin, "kcal"],
  ];
  for (const [key, floor, unit] of checks) {
    const value = proposed[key];
    if (value != null && value < floor) return `${key} ${value} is below the floor of ${floor} ${unit}`;
  }
  return null;
}
