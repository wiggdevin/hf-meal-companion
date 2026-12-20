/** Display/parse helpers for onboarding units; defaults imperial while storage stays metric. */
import { kgToLb, lbToKg, LB_PER_KG, type WeightUnit } from "@/lib/health/units";
import { CM_MAX, CM_MIN, cmToFtIn, ftInToCm, isValidFtIn, type HeightUnit } from "@/lib/units/height";
import type { Settings } from "@/lib/types";

export type OnboardingUnits = { height: HeightUnit; weight: WeightUnit };
export const ONBOARDING_DEFAULT_UNITS: OnboardingUnits = { height: "ft_in", weight: "lb" };
export const onboardingUnitsFor = (
  settings: Pick<Settings, "heightUnit" | "weightUnit"> | null | undefined,
): OnboardingUnits => ({
  height: settings?.heightUnit ?? ONBOARDING_DEFAULT_UNITS.height,
  weight: settings?.weightUnit ?? ONBOARDING_DEFAULT_UNITS.weight,
});
const KG_MIN = 20;
const KG_MAX = 400;
const validCm = (cm: number) => Number.isFinite(cm) && cm >= CM_MIN && cm <= CM_MAX;
const validKg = (kg: number) => Number.isFinite(kg) && kg >= KG_MIN && kg <= KG_MAX;
const round1 = (n: number) => Math.round(n * 10) / 10;
export const heightFields = (cm: number | null | undefined): { ft: number; in: number } | null =>
  typeof cm === "number" && validCm(cm) ? cmToFtIn(cm) : null;
export function cmFromHeightFields(ft: number, inches: number): number | null {
  if (!isValidFtIn(ft, inches)) return null;
  const cm = ftInToCm(ft, inches);
  return validCm(cm) ? cm : null;
}

export function weightFieldValue(kg: number | null | undefined, unit: WeightUnit): string {
  if (typeof kg !== "number" || !validKg(kg)) return "";
  return String(round1(unit === "lb" ? kgToLb(kg) : kg));
}

export function kgFromWeightField(value: string | number, unit: WeightUnit): number | null {
  const raw = typeof value === "number" ? value : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const kg = unit === "lb" ? lbToKg(raw) : Math.round(raw * 1000) / 1000;
  return validKg(kg) ? kg : null;
}

export function displayHeight(cm: number | null | undefined, unit: HeightUnit): string {
  const f = unit === "ft_in" ? heightFields(cm) : null;
  if (f) return `${f.ft} ft ${f.in} in`;
  return typeof cm === "number" && validCm(cm) ? `${round1(cm)} cm` : "";
}

export function displayHeightShort(cm: number | null | undefined, unit: HeightUnit): string {
  const f = unit === "ft_in" ? heightFields(cm) : null;
  return f ? `${f.ft}′${f.in}″` : displayHeight(cm, unit);
}

export function displayWeight(kg: number | null | undefined, unit: WeightUnit): string {
  if (typeof kg !== "number" || !validKg(kg)) return "";
  return unit === "lb" ? `${Math.round(kg * LB_PER_KG)} lb` : `${Math.round(kg)} kg`;
}
const FT_IN = /^(\d)\s*(?:'|′|ft\.?|feet|foot)\s*(?:(\d{1,2})\s*(?:"|''|″|in\.?|inch(?:es)?)?)?$/;
const INCHES = /^(\d{2})\s*(?:"|″|in\.?|inch(?:es)?)$/;
const CM = /^(\d{2,3}(?:\.\d+)?)\s*(?:cm|centimet(?:er|re)s?)$/;
const M = /^([12](?:\.\d{1,2})?)\s*(?:m|met(?:er|re)s?)$/;
export function parseHeightInput(text: string, unit: HeightUnit): number | null {
  const value = String(text ?? "").trim().toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, "\"");
  if (!value) return null;
  const ftIn = FT_IN.exec(value);
  if (ftIn) return cmFromHeightFields(Number(ftIn[1]), Number(ftIn[2] ?? 0));
  const inches = INCHES.exec(value);
  if (inches) {
    const total = Number(inches[1]);
    return cmFromHeightFields(Math.floor(total / 12), total % 12);
  }
  const cm = CM.exec(value);
  if (cm) return validCm(Number(cm[1])) ? round1(Number(cm[1])) : null;
  const m = M.exec(value);
  if (m) return validCm(Number(m[1]) * 100) ? round1(Number(m[1]) * 100) : null;
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const n = Number(value);
    return unit === "ft_in" ? (Number.isInteger(n) ? cmFromHeightFields(n, 0) : null) : (validCm(n) ? round1(n) : null);
  }
  return null;
}

export function parseWeightInput(text: string, unit: WeightUnit): number | null {
  const match = /^(\d{2,3}(?:[.,]\d+)?)\s*(lbs?|pounds?|kgs?|kilos?|kilograms?)?$/.exec(String(text ?? "").trim().toLowerCase());
  if (!match) return null;
  const stated = match[2];
  return kgFromWeightField(match[1], !stated ? unit : stated.startsWith("k") ? "kg" : "lb");
}
export const birthYearFromAge = (age: number, now: Date = new Date()): number | null =>
  Number.isInteger(age) && age >= 13 && age <= 100 ? now.getFullYear() - age : null;
export function ageFromBirthYear(birthYear: number | null | undefined, now: Date = new Date()): number | null {
  if (typeof birthYear !== "number" || !Number.isInteger(birthYear)) return null;
  const age = now.getFullYear() - birthYear;
  return age >= 13 && age <= 100 ? age : null;
}
