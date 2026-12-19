/** Filters an account's Eats into deduplicated, nutritionally usable plate-generation foods. Pure. */
import type { Food } from "@/lib/foods";
import { macroKcal } from "@/lib/scaling";
import { byCode, carriesPart, foodKey, partsOf } from "@/lib/meals/parts";

export function usableForGeneration(food: Food): boolean {
  const { protein, carbs, fat } = food.perUnit;
  if (![protein, carbs, fat].every((v) => Number.isFinite(v) && v >= 0) || macroKcal(food.perUnit) <= 0) return false;
  return food.role === "protein" ? protein > 0 : food.role === "carb" ? carbs > 0 : fat > 0;
}

export function generationPool(foods: readonly Food[] | Readonly<Record<string, Food>>): Food[] {
  const list = (Array.isArray(foods) ? [...foods] : Object.values(foods)) as Food[];
  const seen = new Set<string>();
  return list
    .filter((f) => f.status === "eats" && usableForGeneration(f))
    .sort((a, b) => byCode(foodKey(a), foodKey(b)) || byCode(a.id, b.id))
    .filter((f) => !seen.has(foodKey(f)) && !!seen.add(foodKey(f)));
}

export function poolAnchors(pool: readonly Food[]): Food[] {
  return pool.filter((f) => partsOf(f).includes("anchor") && carriesPart(f, "anchor"));
}
