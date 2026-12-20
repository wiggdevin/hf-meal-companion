/** Converts catalog per-100 g nutrient rows to slot FoodComponent lines. Null means unknown, never zero. */
import { macroKcal } from "@/lib/scaling";
import type { FoodComponent } from "@/lib/types";

export type Per100g = Record<string, number | null | undefined>;
type CatalogNutritionGap = "kcal" | "protein" | "carbs" | "fat";

const round1 = (n: number) => Math.round(n * 10) / 10;
const known = (p: Per100g, code: string) => {
  const v = p[code];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
};
const energyOf = (p: Per100g) => known(p, "energy_kcal") ?? known(p, "energy_kcal_calc");

export function catalogNutritionGaps(per100g: Per100g): CatalogNutritionGap[] {
  const protein = known(per100g, "protein");
  const carbs = known(per100g, "carbohydrate");
  const fat = known(per100g, "fat_total");
  const gaps: CatalogNutritionGap[] = [];
  if (energyOf(per100g) === null && (protein === null || carbs === null || fat === null)) gaps.push("kcal");
  if (protein === null) gaps.push("protein");
  if (carbs === null) gaps.push("carbs");
  if (fat === null) gaps.push("fat");
  return gaps;
}

function build(name: string, per100g: Per100g, grams: number): FoodComponent {
  const scale = Number.isFinite(grams) && grams > 0 ? grams / 100 : 0;
  const protein = round1((known(per100g, "protein") ?? 0) * scale);
  const carbs = round1((known(per100g, "carbohydrate") ?? 0) * scale);
  const fat = round1((known(per100g, "fat_total") ?? 0) * scale);
  const energy = energyOf(per100g);
  const kcal = energy !== null ? Math.round(energy * scale) : Math.round(macroKcal({ protein, carbs, fat }));
  // Role "free" keeps catalog picks out of the authored protein-protection rule.
  return { name, qty: scale > 0 ? grams : 0, unit: "g", role: "free", macros: { kcal, protein, carbs, fat } };
}

export const completeComponentFromCatalog = (name: string, per100g: Per100g, grams: number): FoodComponent | null =>
  catalogNutritionGaps(per100g).length === 0 ? build(name, per100g, grams) : null;

export const componentFromCatalog = (name: string, per100g: Per100g, grams: number): FoodComponent =>
  build(name, per100g, grams);
