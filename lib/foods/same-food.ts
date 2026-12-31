/** Is a saved food the one that a person adds again? Its name alone never says so: two products can share it, and a check of one would count for the other. */
import type { Food } from "@/lib/foods";
import { accountUnitGrams } from "@/lib/foods/unit-grams";

const MACROS = ["protein", "carbs", "fat"] as const;
const nameKey = (name: string) => name.trim().toLowerCase();
export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);

/** Saved rows keep 0.1 g per 100 g, or four decimals for a unit without a known weight. */
function sameNumbers(a: Food, b: Food): boolean {
  if ([a, b].some((food) => food.nutritionUnknown || food.unmeasured?.length)) return false;
  const [gramsA, gramsB] = [accountUnitGrams(a), accountUnitGrams(b)];
  if (gramsA !== null && gramsB !== null) {
    return MACROS.every((k) => Math.abs(a.perUnit[k] / gramsA - b.perUnit[k] / gramsB) * 100 < 0.06);
  }
  return gramsA === gramsB && a.unit === b.unit && MACROS.every((k) => Math.abs(a.perUnit[k] - b.perUnit[k]) < 0.0001);
}
/** The same catalog food, or the same name and numbers where the saved one has no label, brand or ingredients of its own. */
export const isSameFood = (saved: Food, food: Food): boolean =>
  saved.catalogFoodId !== undefined || food.catalogFoodId !== undefined ? saved.catalogFoodId === food.catalogFoodId
    : !saved.ownLabel && sameName(saved.name, food.name) && sameNumbers(saved, food);
