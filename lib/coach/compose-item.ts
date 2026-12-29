import type { FoodHit } from "@/lib/coach/executors";
import type { ComposedItem, ComposedMeal } from "@/lib/coach/compose";
import { macrosFor, type MealMacros } from "@/lib/coach/compose-size";
import { allergenFacts, checkItem, type Verdict } from "@/lib/coach/policy";
import { isFoodKey } from "@/lib/meals/food-key";
import type { ConstraintProfile } from "@/lib/policy/constraints";

export const ZERO_MACROS: MealMacros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
/** Pouches may hold apple filler (confirmed trigger). */
export const POUCH = /\bpouch(es)?\b/i;

export const round1 = (value: number) => Math.round(value * 10) / 10;
export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase().replace(/\s+/g, " ") === b.trim().toLocaleLowerCase().replace(/\s+/g, " ");
export const headOf = (name: string) => name.split(",")[0].trim().toLowerCase();
export const isEatsRow = (hit: FoodHit, name: string) => hit.prefStatus === "eats" && sameName(hit.name, name);
export const usableHit = (hit: FoodHit, allowAvoid = false) =>
  hit.foodRefId !== null && (allowAvoid || hit.prefStatus !== "avoid") && !POUCH.test(hit.name);
export const itemFoodKey = (hit: Pick<FoodHit, "foodKey">): { foodKey?: string } =>
  isFoodKey(hit.foodKey) ? { foodKey: hit.foodKey } : {};

export function sumMacros(items: readonly { macros: MealMacros }[]): MealMacros {
  return items.reduce((t, item) => ({
    kcal: t.kcal + item.macros.kcal,
    protein: round1(t.protein + item.macros.protein),
    carbs: round1(t.carbs + item.macros.carbs),
    fat: round1(t.fat + item.macros.fat),
  }), { ...ZERO_MACROS });
}

export function hitVerdict(hit: FoodHit, profile: ConstraintProfile, grams: number | null): Verdict["verdict"] {
  if (hit.blocked) return "blocked";
  const { verdict } = checkItem({
    foodRefId: hit.foodRefId, name: hit.name, grams,
    allergenTags: hit.allergenTags ?? null, ...allergenFacts(hit), category: hit.category ?? null,
    rowRead: hit.rowRead, onEatsList: hit.prefStatus === "eats", onAvoidList: hit.prefStatus === "avoid",
  }, profile);
  return hit.unverified && verdict === "allowed" ? "unverified" : verdict;
}

export function hitToComposedItem(
  hit: FoodHit, grams: number, verdict: Verdict["verdict"],
  extra: Pick<ComposedItem, "insteadOf" | "addedFor" | "part"> = {},
  macros: MealMacros = macrosFor(hit, grams),
): ComposedItem {
  return {
    name: hit.name, foodRefId: hit.foodRefId as string,
    catalogFoodRevisionId: hit.catalogFoodRevisionId ?? null, grams,
    kcalPer100g: hit.kcalPer100g, proteinPer100g: hit.proteinPer100g ?? null,
    carbsPer100g: hit.carbsPer100g ?? null, fatPer100g: hit.fatPer100g ?? null,
    macros, verdict, ...extra, ...itemFoodKey(hit),
  };
}

export const flaggedNames = (items: readonly ComposedItem[]) =>
  items.filter((item) => item.verdict === "blocked").map((item) => item.name);

export const emptyMeal = (
  wish: string, slot: string | null | undefined, target: MealMacros, extra: Partial<ComposedMeal> = {},
): ComposedMeal => ({
  wish, slot: slot ?? null, items: [], totals: { ...ZERO_MACROS }, target,
  flagged: [], fitsTarget: false, fitNote: null, ...extra,
});
