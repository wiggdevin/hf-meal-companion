// Canonical unit conversions for health samples; unknown units throw rather than passing through.
import { signalTypes } from "./ring-signals";
import type { SampleType } from "@/lib/health/contract";

export const LB_PER_KG = 2.2046226218;
export type WeightUnit = "lb" | "kg";
const KCAL_PER_KJ = 4.184;
type RingType = (typeof signalTypes)[keyof typeof signalTypes][0];
const CANONICAL: Record<Exclude<SampleType, RingType>, string> = {
  body_mass: "kg", step_count: "count", active_energy: "kcal", basal_energy: "kcal",
  sleep_asleep: "min", sleep_in_bed: "min", resting_heart_rate: "bpm", hrv_sdnn: "ms", readiness_score: "score",
};
const units = new Map<string, string>([...Object.entries(CANONICAL), ...Object.values(signalTypes)]);
const CONVERSIONS: Record<string, Record<string, number>> = {
  kg: { lb: 1 / LB_PER_KG, lbs: 1 / LB_PER_KG, g: 1 / 1000 },
  min: { h: 60, hr: 60, hour: 60, hours: 60, s: 1 / 60, sec: 1 / 60, seconds: 1 / 60 },
  kcal: { kj: 1 / KCAL_PER_KJ, kilojoules: 1 / KCAL_PER_KJ },
  ms: { s: 1000, sec: 1000 },
};

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
export const lbToKg = (lb: number): number => Math.round((lb / LB_PER_KG) * 1000) / 1000;
export const kgToLb = (kg: number): number => kg * LB_PER_KG;
/** The server keeps grams, so 180 lb comes back as 180.0006. This gives the pounds that somebody typed, when they make the same grams. */
export const kgToTypedLb = (kg: number): number => {
  const lb = kgToLb(kg), typed = Math.round(lb * 100) / 100;
  return lbToKg(typed) === kg ? typed : lb;
};
export const formatWeight = (kg: number | null, unit: WeightUnit): string =>
  kg === null || !Number.isFinite(kg) ? "—" : `${Math.round((unit === "lb" ? kgToLb(kg) : kg) * 10) / 10} ${unit}`;

export function canonicalUnit(type: SampleType): string {
  const unit = units.get(type);
  if (!unit) throw new Error(`unknown sample type "${type}"`);
  return unit;
}

export function toCanonical(type: SampleType, value: number, unit: string): { value: number; unit: string } {
  const [target, from] = [canonicalUnit(type), unit.trim()];
  if (from === target) return { value: round6(value), unit: target };
  const factor = CONVERSIONS[target]?.[from.toLowerCase()];
  if (factor !== undefined) return { value: round6(value * factor), unit: target };
  throw new Error(`unknown unit "${unit}" for ${type}`);
}
