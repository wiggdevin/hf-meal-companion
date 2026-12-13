/**
 * Deterministic admission and empty-state guidance for catalog recipes inside the Swap flow
 * (JA-005). Reuses the existing catalog search order and eligibility verdicts (no second ranking):
 * every admitted recipe must be published, server-cleared under the phone's current rules key,
 * carry complete usable nutrition, clear live local Avoid marks, and differ from the current meal.
 *
 * Pure. No I/O.
 */
import { dbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { baseFoodName } from "@/lib/foods/base-name";
import type { FoodPrefRefCache } from "@/lib/foods/prefs-client";
import { occasionAt } from "@/lib/meals/occasion";
import { localAvoidFamilies } from "@/lib/meals/open-world";
import { RECIPE_MACROS, type RecipeCandidate, type RecipeNutrient, type RecipeSearch } from "@/lib/recipe-catalog/types";
import type { Macros, SlotId } from "@/lib/types";

const MEAL_SLOT = /^meal-[1-6]$/;
const DEFAULT_LIMIT = 8;

/** The catalog recipe search for one meal slot: reuses GET /api/recipes occasion ranking, or null
 *  for non-meal slots (which the recipe plan API cannot place into). */
export function swapRecipeQuery(slot: SlotId, clock?: string | null, limit = DEFAULT_LIMIT): RecipeSearch | null {
  if (!MEAL_SLOT.test(slot)) return null;
  const occasion = occasionAt(clock, { slot });
  return { query: occasion === "other" ? "" : occasion, limit };
}

function knownNumber(nutrient: RecipeNutrient | undefined): number | null {
  return nutrient && nutrient.status !== "unknown" && typeof nutrient.value === "number"
    && Number.isFinite(nutrient.value) && nutrient.value >= 0 ? nutrient.value : null;
}

/** Usable energy and macro values on the serving and every ingredient (matches canFit). */
export function hasUsableRecipeNutrition(recipe: RecipeCandidate): boolean {
  const kcal = knownNumber(recipe.nutritionPerServing.kcal);
  if (kcal === null || kcal <= 0) return false;
  if (!RECIPE_MACROS.every((key) => knownNumber(recipe.nutritionPerServing[key]) !== null)) return false;
  return recipe.ingredients.every((item) =>
    RECIPE_MACROS.every((key) => knownNumber(item.nutrition[key]) !== null));
}

/** Whether any number on the card rests on an estimate, which the card then says. */
export function estimatedRecipeNutrition(recipe: RecipeCandidate): boolean {
  return [recipe.nutritionPerServing, ...recipe.ingredients.map((item) => item.nutrition)]
    .some((nutrition) => Object.values(nutrition).some((value) => value.status === "estimated"));
}

/** Whether any ingredient matches a live Avoid mark held on this device (name family or ref id). */
export function recipeAvoidedLocally(
  recipe: Pick<RecipeCandidate, "ingredients">,
  foods: Readonly<Record<string, Food>>,
  refs?: FoodPrefRefCache,
): boolean {
  const families = localAvoidFamilies(foods);
  const avoidRefs = new Set<string>();
  if (refs) {
    for (const food of Object.values(foods)) {
      if (food.status !== "avoid") continue;
      const mapped = refs[food.id];
      if (mapped?.userRefId) avoidRefs.add(mapped.userRefId);
      if (mapped?.catalogRefId) avoidRefs.add(mapped.catalogRefId);
    }
  }
  if (!families.size && !avoidRefs.size) return false;
  return recipe.ingredients.some((item) => {
    if (item.foodRefId && avoidRefs.has(item.foodRefId)) return true;
    const names = [item.name, item.catalogFoodName, item.foodDbId ? dbFood(item.foodDbId)?.name : undefined];
    return names.some((name) => {
      const key = baseFoodName(name ?? "");
      return key.length > 0 && families.has(key);
    });
  });
}

const normalizeName = (value: string | undefined) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** True when this catalog recipe is already the meal sitting in the slot. */
export function recipeMatchesCurrentMeal(
  recipe: Pick<RecipeCandidate, "revisionId" | "name">,
  currentMealId?: string,
  currentMealName?: string,
): boolean {
  if (currentMealId && currentMealId === `recipe:${recipe.revisionId}`) return true;
  const current = normalizeName(currentMealName);
  return current.length > 0 && current === normalizeName(recipe.name);
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The ratio-preserving serving fraction and macros previewRecipe uses for this slot's calories. */
export function sizedRecipeMacros(
  recipe: RecipeCandidate,
  targetKcal: number,
): { servingFraction: number; macros: Macros } {
  const kcal = knownNumber(recipe.nutritionPerServing.kcal) ?? 0;
  const protein = knownNumber(recipe.nutritionPerServing.protein) ?? 0;
  const carbs = knownNumber(recipe.nutritionPerServing.carbs) ?? 0;
  const fat = knownNumber(recipe.nutritionPerServing.fat) ?? 0;
  const raw = Number.isFinite(targetKcal) && targetKcal > 0 && kcal > 0 ? targetKcal / kcal : 1;
  const servingFraction = Math.max(recipe.minServingFraction, Math.min(round4(raw), recipe.maxServingFraction));
  return {
    servingFraction,
    macros: {
      kcal: kcal * servingFraction,
      protein: protein * servingFraction,
      carbs: carbs * servingFraction,
      fat: fat * servingFraction,
    },
  };
}

export type SwapRecipeIngredientLine = { seq: number; name: string; quantity: number; unit: string; kcal: number };

/** Ingredient amounts scaled to `servingFraction` servings for the open swap card. */
export function scaledRecipeIngredients(
  recipe: Pick<RecipeCandidate, "ingredients" | "servings">,
  servingFraction: number,
): SwapRecipeIngredientLine[] {
  const batchFraction = recipe.servings > 0 ? servingFraction / recipe.servings : 0;
  return [...recipe.ingredients].sort((a, b) => a.seq - b.seq).map((item) => ({
    seq: item.seq,
    name: item.name,
    quantity: round2(item.quantity * batchFraction),
    unit: item.unit,
    kcal: Math.round((knownNumber(item.nutrition.kcal) ?? 0) * batchFraction),
  }));
}

export type AdmittedSwapRecipe = {
  recipe: RecipeCandidate;
  servingFraction: number;
  macros: Macros;
};

export type SwapRecipeAdmission = {
  recipes: AdmittedSwapRecipe[];
  /** True when the response or any row was not judged under the phone's current rules key. */
  rulesUnchecked: boolean;
  excludedCount: number;
};

/**
 * Deterministic admission of catalog recipes for Swap, keeping the server's own ranking order.
 * Fails closed: stale reads, unchecked rules, blocked/unknown eligibility, non-null rule marks,
 * incomplete nutrition, and live local Avoids are never admitted.
 */
export function admittedSwapRecipes(input: {
  recipes: readonly RecipeCandidate[];
  responseJudgedKey: string;
  phoneRulesKey: string;
  stale: boolean;
  foods: Readonly<Record<string, Food>>;
  refs?: FoodPrefRefCache;
  target: Macros;
  currentMealId?: string;
  currentMealName?: string;
  limit?: number;
}): SwapRecipeAdmission {
  if (input.stale || input.responseJudgedKey !== input.phoneRulesKey) {
    return { recipes: [], rulesUnchecked: true, excludedCount: input.recipes.length };
  }
  const limit = input.limit ?? DEFAULT_LIMIT;
  const out: AdmittedSwapRecipe[] = [];
  let rulesUnchecked = false;
  let excludedCount = 0;
  for (const recipe of input.recipes) {
    if (recipe.ruleMarkRulesKey !== input.phoneRulesKey) {
      rulesUnchecked = true;
      excludedCount += 1;
      continue;
    }
    if (recipe.publicationState !== "published"
      || recipe.eligibility.status !== "eligible"
      || recipe.ruleMark !== null
      || recipe.source.rightsKind === "link_only"
      || recipe.ingredients.length === 0
      || recipe.steps.length === 0
      || !hasUsableRecipeNutrition(recipe)
      || recipeAvoidedLocally(recipe, input.foods, input.refs)) {
      excludedCount += 1;
      continue;
    }
    if (recipeMatchesCurrentMeal(recipe, input.currentMealId, input.currentMealName)) continue;
    out.push({ recipe, ...sizedRecipeMacros(recipe, input.target.kcal) });
    if (out.length >= limit) break;
  }
  return { recipes: out, rulesUnchecked, excludedCount };
}

export type SwapEmptyGuidance = {
  title: string;
  body: string;
  nextStep: { label: string; href: string };
};

/** Plain-language reason why Swap has no options right now, plus one existing route to act on it. */
export function emptySwapGuidance(input: {
  eatsCount: number;
  isOpenWorld: boolean;
  recipesOn: boolean;
  rulesExcludedCount: number;
  recipeExcludedCount: number;
  recipeLimitations: readonly string[];
}): SwapEmptyGuidance {
  const limitation = input.recipeLimitations.find((line) => line.trim().length > 0);
  if (!input.isOpenWorld && input.eatsCount === 0) {
    if (input.recipesOn && (limitation || input.recipeExcludedCount > 0)) {
      return {
        title: "No recipes fit this meal under your current food rules.",
        body: limitation ?? "Your current food rules or Avoid list excluded the available recipes.",
        nextStep: { label: "Review food rules", href: "/settings" },
      };
    }
    if (input.recipesOn) {
      return {
        title: "No other recipes fit this meal right now.",
        body: "Add foods you eat to Favorites for more swap choices, or edit this meal.",
        nextStep: { label: "Add foods", href: "/foods" },
      };
    }
    return {
      title: "No swap options yet — you haven’t added any foods to your list.",
      body: "Add foods you eat to Favorites to see meal swaps for this slot, or edit this meal.",
      nextStep: { label: "Add foods", href: "/foods" },
    };
  }
  if (input.rulesExcludedCount > 0 || input.recipeExcludedCount > 0 || limitation) {
    return {
      title: "No meals match this slot under your current food rules.",
      body: limitation ?? "Your current food rules or Avoid list excluded the foods needed to size this slot.",
      nextStep: { label: "Review food rules", href: "/settings" },
    };
  }
  return {
    title: "No other meals match this slot’s targets yet.",
    body: "Add more protein, carb, or fat foods to Favorites for more swap choices, or edit this meal.",
    nextStep: { label: "Add foods", href: "/foods" },
  };
}
