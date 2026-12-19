// Client mirror of SQL recipe nutrient sums, null semantics, and coverage (server wins on sync).
import { MACRO_CODES, type NutrientCode } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";

const ENERGY_REPORTED = "energy_kcal";
const ENERGY_CALCULATED = "energy_kcal_calc";

export type RecipeItemInput = {
  seq: number; foodRefId: string; qty: number; unit: string;
  grams: number; state: "raw" | "cooked"; foodRevisionId?: number | null;
  per100g?: Partial<Record<NutrientCode, number | null>> | null;
};
export type Per100gByRef = Record<string, Record<NutrientCode, number | null>>;
export type RecipeNutrition = { perServing: Record<string, number | null>; coverage: number; nutritionComplete: boolean };
export const TRACKED_MACROS: readonly NutrientCode[] = [
  MACRO_CODES.kcal, MACRO_CODES.protein, MACRO_CODES.carbs, MACRO_CODES.fat, MACRO_CODES.fiber,
];

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
export const recipeInputGrams = (items: RecipeItemInput[]) => round4(items.reduce((s, i) => s + i.grams, 0));
export const isNutritionComplete = (coverage: number) => Number.isFinite(coverage) && coverage >= 1;

export function servingGrams(totalGrams: number, servings: number, yieldGrams?: number): number {
  if (!(servings > 0)) throw new RangeError("servings must be greater than 0");
  return round4((yieldGrams ?? totalGrams) / servings);
}

export function recipeNutritionStatus(stored: Readonly<Record<string, unknown>> | null | undefined): {
  coverage: number; nutritionComplete: boolean;
} {
  const raw = stored?.coverage;
  const v = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  const coverage = Number.isFinite(v) && v >= 0 ? Math.min(1, round4(v)) : 0;
  return { coverage, nutritionComplete: isNutritionComplete(coverage) };
}

export function computeRecipeNutrients(
  items: RecipeItemInput[], per100g: Per100gByRef, servings: number, yieldGrams?: number,
): RecipeNutrition {
  if (!(servings > 0)) throw new RangeError("servings must be greater than 0");
  void yieldGrams;
  const totals = new Map<string, number>();
  const measured = new Map<string, number>();
  const add = (code: string, value: number | null | undefined, grams: number) => {
    if (!totals.has(code)) totals.set(code, 0);
    if (value == null) return;
    totals.set(code, (totals.get(code) ?? 0) + (value * grams) / 100);
    measured.set(code, (measured.get(code) ?? 0) + 1);
  };
  for (const item of items) {
    const values = per100g[item.foodRefId] ?? {};
    for (const [code, value] of Object.entries(values)) {
      if (code === ENERGY_REPORTED || code === ENERGY_CALCULATED) continue;
      add(code, value, item.grams);
    }
    if (ENERGY_REPORTED in values || ENERGY_CALCULATED in values) {
      add(ENERGY_REPORTED, itemKcal({
        [ENERGY_REPORTED]: { amount: values[ENERGY_REPORTED as NutrientCode] },
        [ENERGY_CALCULATED]: { amount: values[ENERGY_CALCULATED as NutrientCode] },
      }), item.grams);
    }
  }
  const perServing: Record<string, number | null> = {};
  for (const [code, total] of totals) perServing[code] = (measured.get(code) ?? 0) === 0 ? null : round4(total / servings);
  const coverage = !items.length ? 0 : round4(Math.min(...TRACKED_MACROS.map((c) => (measured.get(c) ?? 0) / items.length)));
  return { perServing, coverage, nutritionComplete: isNutritionComplete(coverage) };
}
