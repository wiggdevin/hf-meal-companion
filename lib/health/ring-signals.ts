import type { Night } from "@/lib/health-week/schema";

export const stressLevels = ["restored", "normal", "stressful"] as const;
export const resilienceLevels = ["limited", "adequate", "solid", "strong", "exceptional"] as const;
export type RingDetail = NonNullable<Night["detail"]>;

// Store each signal under the wake or activity date. It has its own correction
// key, so a later partial response doesn't overwrite another measurement.
export const signalTypes = {
  deep: ["sleep_deep", "min"], rem: ["sleep_rem", "min"], light: ["sleep_light", "min"], awake: ["sleep_awake", "min"],
  efficiency: ["sleep_efficiency", "%"], sleepScore: ["sleep_score", "score"], activityScore: ["activity_score", "score"],
  tempDelta: ["temperature_deviation", "degC"], spo2: ["spo2_average", "%"], respiratoryRate: ["breathing_rate", "breaths per minute"],
  stressHigh: ["stress_high", "min"], recoveryHigh: ["recovery_high", "min"],
  stressSummary: ["stress_summary", "category"], resilience: ["resilience_level", "category"],
  workoutMinutes: ["workout_duration", "min"], workoutCount: ["workout_count", "count"], workoutCalories: ["workout_calories", "kcal"],
} as const satisfies Record<keyof RingDetail, readonly [string, string]>;

const keys = Object.keys(signalTypes) as (keyof RingDetail)[];
const names = new Map<string, keyof RingDetail>(keys.map(key => [signalTypes[key][0], key]));
export function ringSamples(nights: Night[]) {
  return nights.flatMap(n => keys.flatMap(key => {
    const raw = n.detail?.[key];
    if (raw == null) return [];
    const [type, unit] = signalTypes[key];
    const value = typeof raw === "number" ? raw :
      (key === "stressSummary" ? stressLevels : resilienceLevels).findIndex(s => s === raw);
    const at = n.date + "T12:00:00.000Z";
    return [{ type, value, unit, start_time: at, end_time: at, tz:"UTC", device_label:"Oura", vendor_sample_id: n.date + ":" + type }];
  }));
}

export function addSignal(detail: RingDetail, type: string, value: number, unit: string): boolean {
  const key = names.get(type);
  if (!key) return false;
  if (signalTypes[key][1] !== unit || !Number.isFinite(value)) return true;
  if (key === "stressSummary") {
    if (stressLevels[value]) detail.stressSummary = stressLevels[value];
  } else if (key === "resilience") {
    if (resilienceLevels[value]) detail.resilience = resilienceLevels[value];
  } else detail[key] = value;
  return true;
}
