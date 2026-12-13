"use client";
/**
 * Dynamically loaded helper for MealSwapSheet's catalog-recipe path and empty-state guidance
 * (JA-005). Keeps swap-recipe admission and placement code off Today's initial `/` bundle while
 * reusing the existing catalog search, freshness, and preview/accept boundaries.
 */
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { acceptRecipePlan, previewRecipePlan } from "@/lib/recipe-plan-client";
import { displayAmount } from "@/lib/recipes/preview-display";
import { judgedRulesKey, localAvoidMark, phoneRulesKey, recipeRuleInputs, recipesJudgedNow } from "@/lib/recipes/recipe-freshness";
import { recipePhoto } from "@/lib/recipes-hub/hub";
import { localDate } from "@/lib/recipes-hub/put-in-meal";
import {
  admittedSwapRecipes, emptySwapGuidance, estimatedRecipeNutrition, scaledRecipeIngredients,
  swapRecipeQuery, type AdmittedSwapRecipe, type SwapEmptyGuidance, type SwapRecipeAdmission,
} from "@/lib/meals/swap-recipes";
import type { Macros, SlotId } from "@/lib/types";

export type CatalogRead = { recipes: RecipeCandidate[]; judgedKey: string; limitations: string[] };
export type { AdmittedSwapRecipe, SwapEmptyGuidance, SwapRecipeAdmission };
export { emptySwapGuidance };

export function isCatalogJudgedNow(read: CatalogRead): boolean {
  return read.judgedKey === phoneRulesKey() && recipesJudgedNow(read.recipes);
}

export async function fetchSwapCatalog(slot: SlotId, clock: string | null | undefined,
  signal: AbortSignal): Promise<CatalogRead | null> {
  const query = swapRecipeQuery(slot, clock);
  if (!query) return null;
  const res = await searchCatalogRecipes(query, signal);
  return { recipes: res.recipes, judgedKey: judgedRulesKey(res), limitations: res.limitations ?? [] };
}

export function admitSwapCatalog(input: {
  read: CatalogRead;
  stale: boolean;
  foods: Readonly<Record<string, Food>>;
  target: Macros;
  currentMealId?: string;
  currentMealName?: string;
}): SwapRecipeAdmission {
  return admittedSwapRecipes({
    recipes: input.read.recipes,
    responseJudgedKey: input.read.judgedKey,
    phoneRulesKey: phoneRulesKey(),
    stale: input.stale,
    foods: input.foods,
    target: input.target,
    currentMealId: input.currentMealId,
    currentMealName: input.currentMealName,
  });
}

export function recipeCardView(admitted: AdmittedSwapRecipe) {
  const lines = scaledRecipeIngredients(admitted.recipe, admitted.servingFraction);
  return {
    id: `catalog:${admitted.recipe.revisionId}`,
    name: admitted.recipe.name,
    image: recipePhoto(admitted.recipe),
    macros: admitted.macros,
    estimated: estimatedRecipeNutrition(admitted.recipe),
    rows: lines.map((item) => ({
      key: item.seq,
      label: `${displayAmount(item.quantity, 2)} ${item.unit} ${item.name}`,
      kcal: item.kcal,
    })),
  };
}

const RULES_CHANGED = "Your food rules changed. Reopen swaps to see safe choices.";

/** Places the recipe at the portion its card showed, so the saved numbers are the ones chosen. */
export async function commitSwapRecipe(input: {
  account: AccountHandle;
  admitted: AdmittedSwapRecipe;
  date?: string;
  slot: SlotId;
  stale: boolean;
}): Promise<void> {
  assertCurrent(input.account);
  if (input.stale || input.admitted.recipe.ruleMarkRulesKey !== phoneRulesKey()
    || localAvoidMark(input.admitted.recipe.ingredients)) {
    throw new Error(RULES_CHANGED);
  }
  const inputs = recipeRuleInputs();
  const targetDate = input.date ?? localDate();
  const preview = await previewRecipePlan(input.admitted.recipe.recipeId, targetDate, input.slot,
    input.admitted.servingFraction);
  assertCurrent(input.account);
  if (preview.recipe.revisionId !== input.admitted.recipe.revisionId) {
    throw new Error("This recipe changed. Reopen swaps to see the latest version.");
  }
  if (!preview.approximateFitAvailable) {
    throw new Error("Some nutrition is missing, so this recipe can’t be sized for this meal.");
  }
  // Only a clear card is offered: a rule or an Avoid that moved while it was sized stops it, and so
  // does a preview that the server no longer judged clear, or judged under no known or other diet flags.
  if (inputs !== recipeRuleInputs() || preview.ruleMark || judgedRulesKey(preview) !== phoneRulesKey())
    throw new Error(RULES_CHANGED);
  await acceptRecipePlan(input.admitted.recipe.recipeId, preview.previewId, crypto.randomUUID(),
    !preview.exactFitAvailable);
  assertCurrent(input.account);
  window.dispatchEvent(new Event("recipe-plan-accepted"));
}
