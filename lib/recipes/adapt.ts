import type { CatalogRecipe, RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { hasCanonicalIngredientIdentity } from "@/lib/recipes/eligibility";
import { dbFood } from "@/lib/food-db";
import { proteinShortfallFit } from "@/lib/meals/size";

export const FIT_MACROS = ["kcal", "protein", "carbs", "fat"] as const;
export type AdaptationIssue = { code: string; message: string; ingredientSeq?: number };
export type AdaptedLine = {
  seq: number; name: string; foodRefId: string | null; foodDbId: string | null; foodRevisionId: number | null;
  quantity: number; unit: string; grams: number | null; purchaseGrams: number | null;
  state: CatalogRecipe["ingredients"][number]["state"]; nutritionEvidence?: Record<string, RecipeNutrient>;
};
export type Adaptation = { parentRevisionId: string; servingFraction: number; lines: AdaptedLine[]; nutrition: Record<string, RecipeNutrient>; exactFitAvailable: boolean; approximateFitAvailable: boolean; issues: AdaptationIssue[] };
export type AdaptationEvidence = { retainedFractionBySeq: Readonly<Record<number, number>> };
export type ServingFit = { kcalFit: number; proteinFit: number; proteinGapGrams: number | null };
export type CookLine = { seq: number; name: string; quantity: number; unit: string; grams: number | null };

const round = (v: number) => Math.round(v * 10_000) / 10_000;
const usableTarget = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const servingValue = (n: RecipeNutrient | undefined) => !n || n.status === "unknown" || n.value === null || !Number.isFinite(n.value) ? null : n.value;
const scaleLine = (ing: Pick<CatalogRecipe["ingredients"][number], "quantity" | "grams" | "purchaseGrams">, batch: number) => ({
  quantity: round(ing.quantity * batch),
  grams: ing.grams === null ? null : round(ing.grams * batch),
  purchaseGrams: ing.purchaseGrams === null ? null : round(ing.purchaseGrams * batch),
});

export function recipeServingFit(recipe: CatalogRecipe | RecipeCandidate, fraction: number, targetKcal: number | null, targetProtein?: number | null): ServingFit {
  const kcal = servingValue(recipe.nutritionPerServing.kcal); const protein = servingValue(recipe.nutritionPerServing.protein);
  const kcalFit = usableTarget(targetKcal) && kcal !== null ? Math.exp(-Math.abs(kcal * fraction - targetKcal) / targetKcal / 0.08) : 0;
  if (!usableTarget(targetProtein)) return { kcalFit, proteinFit: 1, proteinGapGrams: null };
  if (protein === null) return { kcalFit, proteinFit: 0, proteinGapGrams: null };
  return { kcalFit, proteinFit: proteinShortfallFit(protein * fraction, targetProtein), proteinGapGrams: Math.round((protein * fraction - targetProtein) * 10) / 10 };
}
export function suggestedServingFraction(recipe: CatalogRecipe | RecipeCandidate, targetKcal: number | null): number {
  const kcal = servingValue(recipe.nutritionPerServing.kcal);
  const raw = !usableTarget(targetKcal) || kcal === null || kcal <= 0 ? 1 : round(targetKcal / kcal);
  return Math.max(recipe.minServingFraction, Math.min(raw, recipe.maxServingFraction));
}
export const servingLines = (recipe: Pick<CatalogRecipe, "ingredients" | "servings">, fraction = 1): CookLine[] => {
  const batch = recipe.servings > 0 ? fraction / recipe.servings : 0;
  return [...recipe.ingredients].sort((a, b) => a.seq - b.seq).map((i) => ({ seq: i.seq, name: i.name, unit: i.unit, ...scaleLine(i, batch) }));
};
export function adaptRecipeServing(recipe: CatalogRecipe | RecipeCandidate, fraction: number, evidence: AdaptationEvidence): Adaptation {
  if (recipe.publicationState !== "published") throw new Error("Recipe revision is unavailable");
  if (!Number.isFinite(fraction) || fraction < recipe.minServingFraction || fraction > recipe.maxServingFraction || fraction <= 0) throw new RangeError("Serving fraction is outside this recipe's practical range");
  if (!(recipe.servings > 0)) throw new RangeError("Recipe servings must be positive");
  const batch = fraction / recipe.servings; const issues: AdaptationIssue[] = [];
  const push = (code: string, message: string, ingredientSeq?: number) => issues.push({ code, message, ...(ingredientSeq === undefined ? {} : { ingredientSeq }) });
  const lines = recipe.ingredients.map((ing) => {
    if (!(ing.quantity > 0) || !ing.unit.trim()) push("ingredient_quantity", `${ing.name} has no usable quantity.`, ing.seq);
    if (!hasCanonicalIngredientIdentity(ing)) push("food_identity", `${ing.name} lacks a canonical food identity.`, ing.seq);
    if (ing.grams === null || !(ing.grams > 0)) push("mass_unknown", `${ing.name} has no measured mass.`, ing.seq);
    if (ing.purchaseConversionStatus !== "known" || ing.purchaseGrams === null) push("purchase_conversion", `Raw purchase amount for ${ing.name} is not known.`, ing.seq);
    const scaled = scaleLine(ing, batch);
    // Preserve key order for snapshot byte stability.
    return { seq: ing.seq, name: ing.name, foodRefId: ing.foodRefId, foodDbId: ing.foodDbId ?? null, foodRevisionId: ing.catalogFoodRevisionId, quantity: scaled.quantity, unit: ing.unit, grams: scaled.grams, purchaseGrams: scaled.purchaseGrams, state: ing.state, nutritionEvidence: ing.nutrition };
  });
  if (recipe.yieldStatus !== "known" || recipe.yieldGrams === null) push("yield_unknown", "The finished yield is not measured.");
  const nutrition: Record<string, RecipeNutrient> = {};
  for (const code of new Set([...recipe.ingredients.flatMap((i) => Object.keys(i.nutrition)), ...FIT_MACROS])) {
    let total = 0; let status: RecipeNutrient["status"] = "known";
    for (const ing of recipe.ingredients) {
      const n = ing.nutrition[code]; const retained = evidence.retainedFractionBySeq[ing.seq];
      const retOk = retained !== undefined && Number.isFinite(retained) && retained >= 0 && retained <= 1;
      if (!retOk) { if (status === "known") status = "estimated"; push("retention_unknown", `Retained amount for ${ing.name} is unknown.`, ing.seq); }
      const pinned = ing.foodRefId && ing.catalogFoodRevisionId !== null && n?.sourceRevisionId === ing.catalogFoodRevisionId;
      const bundled = ing.foodDbId && dbFood(ing.foodDbId) && n?.status === "estimated" && n.sourceKey === `food-db:${ing.foodDbId}`;
      if (!n || n.value === null || !Number.isFinite(n.value) || n.status === "unknown" || (!pinned && !bundled)) {
        status = "unknown"; push("nutrition_unknown", `${code} evidence for ${ing.name} is incomplete.`, ing.seq);
      } else if (n.status === "estimated" && status === "known") status = "estimated";
      if (n?.value != null && Number.isFinite(n.value)) total += n.value * (retOk ? retained : 1) * batch;
    }
    nutrition[code] = { value: status === "unknown" ? null : round(total), status, sourceRevisionId: null };
  }
  return {
    parentRevisionId: recipe.revisionId, servingFraction: fraction, lines, nutrition, issues,
    exactFitAvailable: !issues.length && FIT_MACROS.every((c) => nutrition[c].status === "known"),
    approximateFitAvailable: lines.every((l) => l.quantity > 0) && !issues.some((i) => i.code === "food_identity" || i.code === "mass_unknown") && FIT_MACROS.every((c) => nutrition[c].value !== null),
  };
}
