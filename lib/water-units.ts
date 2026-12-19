/** Display conversion for water stored as whole US cups (1 cup = 8 oz = 237 ml). */
import { OZ_PER_CUP } from "./water";
export const WATER_UNITS = ["oz", "cups", "ml"] as const;
export type WaterUnit = (typeof WATER_UNITS)[number];
export const ML_PER_CUP = 237;
export const UNIT_NAMES: Record<WaterUnit, string> = { oz: "Ounces", cups: "Cups", ml: "Millilitres" };
export const isWaterUnit = (value: unknown): value is WaterUnit =>
  typeof value === "string" && (WATER_UNITS as readonly string[]).includes(value);
export const defaultWaterUnit = (_locale?: string | null): WaterUnit => { void _locale; return "oz"; };
export const browserLocale = (): string | null =>
  typeof navigator !== "undefined" && typeof navigator.language === "string" ? navigator.language : null;
export const waterValue = (cups: number, unit: WaterUnit): number => {
  const safe = Number.isFinite(cups) ? cups : 0;
  return unit === "oz" ? Math.round(safe * OZ_PER_CUP) : unit === "ml" ? Math.round(safe * ML_PER_CUP) : Math.round(safe * 10) / 10;
};
export const waterNumber = (cups: number, unit: WaterUnit): string => waterValue(cups, unit).toLocaleString("en-US");
export const unitWord = (unit: WaterUnit, value: number): string =>
  unit === "cups" ? (Math.abs(value) === 1 ? "cup" : "cups") : unit;
export const formatWater = (cups: number, unit: WaterUnit): string =>
  `${waterNumber(cups, unit)} ${unitWord(unit, waterValue(cups, unit))}`;
export const formatWaterOf = (cups: number, goal: number, unit: WaterUnit): string =>
  `${waterNumber(cups, unit)} of ${formatWater(goal, unit)}`;
export const formatWaterDelta = (cups: number, unit: WaterUnit): string =>
  `${cups < 0 ? "−" : "+"}${formatWater(Math.abs(cups), unit)}`;
export const stepPhrase = (unit: WaterUnit): string => (unit === "cups" ? "a cup" : formatWater(1, unit));
export const stepLabel = (unit: WaterUnit): string => (unit === "cups" ? "Cup" : formatWater(1, unit));
