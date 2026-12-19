/** Maps FDC Branded foods onto the shared `RevisionDraft` shape from `off-map.ts`. */
import type { FdcBrandedFood, FdcNutrient } from "@/lib/catalog/fdc";
import {
  deriveCategory, emptyPer100g, finalizeRevisionDraft, ingredientRows, round4, type RevisionDraft,
} from "@/lib/catalog/off-map";
import { NUTRIENT_UNITS, type NutrientCode } from "@/lib/nutrients/codes";

export type { RevisionDraft } from "@/lib/catalog/off-map";

export const FDC_NUTRIENT_CODES: Record<number, NutrientCode> = {
  1008: "energy_kcal", 1003: "protein", 1005: "carbohydrate", 1004: "fat_total",
  1079: "fiber_total", 2000: "sugars_total", 1063: "sugars_total", 1093: "sodium",
  1092: "potassium", 1087: "calcium", 1089: "iron", 1090: "magnesium", 1095: "zinc",
  1162: "vitamin_c", 1114: "vitamin_d", 1178: "vitamin_b12", 1177: "folate_dfe",
  1190: "folate_dfe", 1106: "vitamin_a_rae", 1258: "saturated_fat", 1253: "cholesterol",
};
const SCALE: Record<string, number> = { G: 1, MG: 1e-3, UG: 1e-6, KCAL: 1 };
const TARGET: Record<string, number> = { kcal: 1, g: 1, mg: 1e-3, "µg": 1e-6 };

export function convertAmount(value: number, unitName: string, code: NutrientCode): number | null {
  const from = SCALE[unitName.toUpperCase()];
  const to = TARGET[NUTRIENT_UNITS[code]];
  return from === undefined || to === undefined ? null : round4((value * from) / to);
}

function readNutrients(list: FdcNutrient[]): Record<NutrientCode, number | null> {
  const per100g = emptyPer100g();
  for (const n of list) {
    const code = FDC_NUTRIENT_CODES[n.nutrientId];
    if (!code || typeof n.value !== "number" || !Number.isFinite(n.value)) continue;
    if (code === "folate_dfe" && n.nutrientId === 1177 && per100g.folate_dfe !== null) continue;
    const amount = convertAmount(n.value, n.unitName ?? "G", code);
    if (amount !== null) per100g[code] = amount;
  }
  return per100g;
}

export function fdcBrandedToRevision(f: FdcBrandedFood, fetchedAt: string): RevisionDraft | { reject: string } {
  const ingredientsText = f.ingredients?.trim() || null;
  const { rows, flags: rowFlags } = ingredientRows(ingredientsText, []);
  const grams = typeof f.servingSize === "number" && f.servingSize > 0 && (f.servingSizeUnit ?? "").toLowerCase().startsWith("g")
    ? round4(f.servingSize) : null;
  return finalizeRevisionDraft({
    description: f.description.trim() || "Scanned product",
    brand: f.brandName?.trim() || f.brandOwner?.trim() || null,
    qualityClass: "label", per100g: readNutrients(f.foodNutrients ?? []),
    portions: grams === null ? [] : [{ description: f.householdServingFullText?.trim() || `${grams} g`, gramWeight: grams }],
    ingredients: rows, ingredientsText, category: deriveCategory(f.brandedFoodCategory),
    publishedAt: f.publishedDate?.trim() || fetchedAt,
  }, rowFlags);
}
