import { browserLocale, defaultWaterUnit, isWaterUnit, type WaterUnit } from "./water-units";
export const WATER_GOAL_MODES = ["auto", "manual"] as const;
export type WaterGoalMode = (typeof WATER_GOAL_MODES)[number];
export type WaterPrefs = { unit?: WaterUnit; goal?: WaterGoalMode };
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function waterPrefsFrom(value: unknown): WaterPrefs {
  if (!isRecord(value)) return {};
  return {
    ...(isWaterUnit(value.unit) ? { unit: value.unit } : {}),
    ...(value.goal === "auto" || value.goal === "manual" ? { goal: value.goal } : {}),
  };
}
export function waterPrefsOfDietPrefs(dietPrefs: unknown): WaterPrefs {
  return isRecord(dietPrefs) ? waterPrefsFrom(dietPrefs.water) : {};
}
export function dietPrefsWithWater(dietPrefs: unknown, patch: WaterPrefs): Record<string, unknown> {
  const base = isRecord(dietPrefs) ? dietPrefs : {};
  // A damaged list of diet rules stays as stored: the food rules hold back while it cannot be read.
  return { flags: [], ...base, water: { ...waterPrefsFrom(base.water), ...waterPrefsFrom(patch) } };
}
export function waterUnitFor(prefs: WaterPrefs | undefined, locale: string | null = browserLocale()): WaterUnit {
  return prefs?.unit ?? defaultWaterUnit(locale);
}
