/** Canonical unit-to-gram resolver for account foods (starter portion first, then food-db/units). */
import type { Food } from "@/lib/foods";
import { starterPortionGrams } from "@/lib/foods/starter";
import { gramsPerUnit } from "@/lib/units";

export function firstRealWeight(...candidates: (number | null | undefined)[]): number | null {
  for (const grams of candidates) {
    if (typeof grams === "number" && Number.isFinite(grams) && grams > 0) return grams;
  }
  return null;
}

export const accountUnitGrams = (food: Pick<Food, "name" | "unit">): number | null =>
  firstRealWeight(starterPortionGrams(food.name, food.unit), gramsPerUnit(food.name, food.unit));

/** Pre-resolver weight kept only so starter-attestation recognizes older rows. */
export const legacyWriterUnitGrams = (food: Pick<Food, "name" | "unit">): number | null =>
  firstRealWeight(food.unit === "ml" ? 1 : gramsPerUnit(food.name, food.unit), starterPortionGrams(food.name, food.unit));
