/** Converts a catalog revision nutrient map to measured-only `user_foods.per_100g` codes. */
import type { NutrientCode } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";

export const ACCOUNT_FOOD_CODES = [
  "energy_kcal", "energy_kcal_calc", "protein", "carbohydrate", "fat_total",
] as const satisfies readonly NutrientCode[];
export type AccountFoodCode = (typeof ACCOUNT_FOOD_CODES)[number];
export type AccountFoodPer100g = Partial<Record<AccountFoodCode, number>>;
export type CatalogAmounts = Readonly<Record<string, { readonly amount?: unknown } | null | undefined>>;

export function accountFoodPer100g(values: CatalogAmounts): AccountFoodPer100g {
  const out: AccountFoodPer100g = {};
  for (const code of ACCOUNT_FOOD_CODES) {
    const amount = values[code]?.amount;
    if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0) out[code] = amount;
  }
  return out;
}

export const accountFoodKcalPer100g = (per100g: Readonly<Partial<Record<string, unknown>>>): number | null =>
  itemKcal({ energy_kcal: { amount: per100g.energy_kcal }, energy_kcal_calc: { amount: per100g.energy_kcal_calc } });
