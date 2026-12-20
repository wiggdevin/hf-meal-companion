/** Display formatting for food energy per 100 g, 100 ml, or one serving. */
import { foodKcalPerUnit, UNIT_LABELS, type Food } from "@/lib/foods";
import { accountUnitGrams } from "@/lib/foods/unit-grams";

export const NO_NUTRITION_LABEL = "No nutrition yet";

export const unitGrams = (food: Pick<Food, "name" | "unit">): number | null =>
  food.unit === "g" || food.unit === "ml" ? 1 : accountUnitGrams(food);

export function per100Base(food: Pick<Food, "name" | "unit">): { factor: number; label: string } {
  const grams = unitGrams(food);
  if (grams === null || grams <= 0) return { factor: 1, label: `1 ${UNIT_LABELS[food.unit]}` };
  return { factor: 100 / grams, label: food.unit === "ml" ? "100 ml" : "100 g" };
}

export function kcalPer100Label(
  food: Pick<Food, "name" | "unit" | "perUnit" | "kcalPerUnit" | "nutritionUnknown">,
): string {
  const perUnit = foodKcalPerUnit(food);
  if (!Number.isFinite(perUnit) || perUnit < 0 || (perUnit === 0 && food.nutritionUnknown)) return NO_NUTRITION_LABEL;
  const { factor, label } = per100Base(food);
  return `${Math.round(perUnit * factor)} kcal / ${label}`;
}
