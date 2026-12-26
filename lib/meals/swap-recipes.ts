/** Deterministic catalog-recipe admission and empty-state guidance for Swap. Pure. */
import type { Food } from "@/lib/foods";
import { occasionAt } from "@/lib/meals/occasion";
import { RECIPE_MACROS, type RecipeCandidate, type RecipeNutrient, type RecipeSearch } from "@/lib/recipe-catalog/types";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";
import type { Macros, SlotId } from "@/lib/types";

const round = (n: number, scale: number) => Math.round(n * scale) / scale;
const norm = (v: string | undefined) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const knownNumber = (n: RecipeNutrient | undefined): number | null =>
  n && n.status !== "unknown" && typeof n.value === "number" && Number.isFinite(n.value) && n.value >= 0 ? n.value : null;

export function swapRecipeQuery(slot: SlotId, clock?: string | null, limit = 8): RecipeSearch | null {
  if (!/^meal-[1-6]$/.test(slot)) return null;
  const occasion = occasionAt(clock, { slot });
  return { query: occasion === "other" ? "" : occasion, limit };
}

export const hasUsableRecipeNutrition = (r: RecipeCandidate) => {
  const kcal = knownNumber(r.nutritionPerServing.kcal);
  return kcal !== null && kcal > 0 && RECIPE_MACROS.every((k) => knownNumber(r.nutritionPerServing[k]) !== null)
    && r.ingredients.every((i) => RECIPE_MACROS.every((k) => knownNumber(i.nutrition[k]) !== null));
};
export const estimatedRecipeNutrition = (r: RecipeCandidate) =>
  [r.nutritionPerServing, ...r.ingredients.map((i) => i.nutrition)].some((n) => Object.values(n).some((v) => v.status === "estimated"));
export const recipeAvoidedLocally = (r: Pick<RecipeCandidate, "ingredients">, foods: Readonly<Record<string, Food>>) =>
  avoidedLine(r.ingredients, localAvoids(foods)) !== undefined;

export function sizedRecipeMacros(r: RecipeCandidate, targetKcal: number): { servingFraction: number; macros: Macros } {
  const n = r.nutritionPerServing;
  const kcal = knownNumber(n.kcal) ?? 0;
  const raw = Number.isFinite(targetKcal) && targetKcal > 0 && kcal > 0 ? targetKcal / kcal : 1;
  const servingFraction = Math.max(r.minServingFraction, Math.min(round(raw, 10_000), r.maxServingFraction));
  return { servingFraction, macros: { kcal: kcal * servingFraction, protein: (knownNumber(n.protein) ?? 0) * servingFraction, carbs: (knownNumber(n.carbs) ?? 0) * servingFraction, fat: (knownNumber(n.fat) ?? 0) * servingFraction } };
}

export const scaledRecipeIngredients = (r: Pick<RecipeCandidate, "ingredients" | "servings">, servingFraction: number) => {
  const batch = r.servings > 0 ? servingFraction / r.servings : 0;
  return [...r.ingredients].sort((a, b) => a.seq - b.seq).map((i) => ({ seq: i.seq, name: i.name, quantity: round(i.quantity * batch, 100), unit: i.unit, kcal: Math.round((knownNumber(i.nutrition.kcal) ?? 0) * batch) }));
};

export type AdmittedSwapRecipe = { recipe: RecipeCandidate; servingFraction: number; macros: Macros };
export type SwapRecipeAdmission = { recipes: AdmittedSwapRecipe[]; rulesUnchecked: boolean; excludedCount: number };
export type SwapEmptyGuidance = { title: string; body: string; nextStep: { label: string; href: string } };

export function admittedSwapRecipes(input: {
  recipes: readonly RecipeCandidate[]; responseJudgedKey: string; phoneRulesKey: string; stale: boolean;
  foods: Readonly<Record<string, Food>>; target: Macros; currentMealId?: string; currentMealName?: string; limit?: number;
}): SwapRecipeAdmission {
  if (input.stale || input.responseJudgedKey !== input.phoneRulesKey) return { recipes: [], rulesUnchecked: true, excludedCount: input.recipes.length };
  const recipes: AdmittedSwapRecipe[] = [];
  let rulesUnchecked = false;
  let excludedCount = 0;
  const curName = norm(input.currentMealName);
  for (const r of input.recipes) {
    if (r.ruleMarkRulesKey !== input.phoneRulesKey) { rulesUnchecked = true; excludedCount += 1; continue; }
    if (r.publicationState !== "published" || r.eligibility.status !== "eligible" || r.ruleMark !== null || r.source.rightsKind === "link_only"
      || !r.ingredients.length || !r.steps.length || !hasUsableRecipeNutrition(r) || recipeAvoidedLocally(r, input.foods)) {
      excludedCount += 1; continue;
    }
    if (input.currentMealId === `recipe:${r.revisionId}` || (curName && curName === norm(r.name))) continue;
    recipes.push({ recipe: r, ...sizedRecipeMacros(r, input.target.kcal) });
    if (recipes.length >= (input.limit ?? 8)) break;
  }
  return { recipes, rulesUnchecked, excludedCount };
}

export function emptySwapGuidance(input: {
  eatsCount: number; isOpenWorld: boolean; recipesOn: boolean;
  rulesExcludedCount: number; recipeExcludedCount: number; recipeLimitations: readonly string[];
}): SwapEmptyGuidance {
  const limitation = input.recipeLimitations.find((l) => l.trim().length > 0);
  const rulesBlocked = input.rulesExcludedCount > 0 || input.recipeExcludedCount > 0 || !!limitation;
  const rules = (title: string, fallback: string): SwapEmptyGuidance => ({ title, body: limitation ?? fallback, nextStep: { label: "Review food rules", href: "/foods#avoids" } });
  const add = (title: string, body: string): SwapEmptyGuidance => ({ title, body, nextStep: { label: "Add foods", href: "/foods" } });
  if (!input.isOpenWorld && input.eatsCount === 0) {
    if (input.recipesOn && (limitation || input.recipeExcludedCount > 0)) return rules("No recipes fit this meal under your current food rules.", "Your current food rules or Avoid list excluded the available recipes.");
    return input.recipesOn
      ? add("No other recipes fit this meal right now.", "Add foods you eat to Favorites for more swap choices, or edit this meal.")
      : add("No swap options yet — you haven’t added any foods to your list.", "Add foods you eat to Favorites to see meal swaps for this slot, or edit this meal.");
  }
  return rulesBlocked
    ? rules("No meals match this slot under your current food rules.", "Your current food rules or Avoid list excluded the foods needed to size this slot.")
    : add("No other meals match this slot’s targets yet.", "Add more protein, carb, or fat foods to Favorites for more swap choices, or edit this meal.");
}
