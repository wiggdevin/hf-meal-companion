"use client";
/**
 * Dynamically loaded helper for MealSwapSheet's catalog-recipe path and empty-state guidance
 * (JA-005). Keeps swap-recipe admission and placement code off Today's initial `/` bundle while
 * reusing the existing catalog search, freshness, and preview/accept boundaries.
 */
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { acceptRecipePlan, previewRecipePlan } from "@/lib/recipe-plan-client";
import { displayAmount } from "@/lib/recipes/preview-display";
import { judgedRulesKey, phoneRulesKey, recipesJudgedNow } from "@/lib/recipes/recipe-freshness";
import { recipePhoto } from "@/lib/recipes-hub/hub";
import { localDate } from "@/lib/recipes-hub/put-in-meal";
import {
  admittedSwapRecipes, emptySwapGuidance, estimatedRecipeNutrition, recipeAvoidedLocally, scaledRecipeIngredients,
  swapRecipeQuery, type AdmittedSwapRecipe, type SwapEmptyGuidance, type SwapRecipeAdmission,
} from "@/lib/meals/swap-recipes";
import { syncOnce } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";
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
  userId: string;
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
    refs: readPrefRefCache(input.userId),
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

/**
 * Whether this day's own edits have reached the server, pushing them first. The accept records the
 * slot as the server holds it: a swap still queued here would count as a newer choice and hide the
 * recipe the person just picked.
 */
async function dayEditsSaved(h: AccountHandle, date: string): Promise<boolean> {
  const queued = async () => (await allOps(h))
    .some((op) => op.entity === "plan_days" && op.entity_id === date);
  try {
    if (!await queued()) return true;
    await syncOnce(h);
    // A pass already running read the outbox before this edit; one more sends it.
    if (await queued()) await syncOnce(h);
    return !await queued();
  } catch (cause) {
    rethrowAccountChanged(cause);
    return false;
  }
}

/** Places the recipe at the portion its card showed, so the saved numbers are the ones chosen. */
export async function commitSwapRecipe(input: {
  account: AccountHandle;
  admitted: AdmittedSwapRecipe;
  foods: Readonly<Record<string, Food>>;
  date?: string;
  slot: SlotId;
  stale: boolean;
}): Promise<void> {
  assertCurrent(input.account);
  if (input.stale || input.admitted.recipe.ruleMarkRulesKey !== phoneRulesKey()
    || recipeAvoidedLocally(input.admitted.recipe, input.foods, readPrefRefCache(input.account.userId))) {
    throw new Error("Your food rules changed. Reopen swaps to see safe choices.");
  }
  const targetDate = input.date ?? localDate();
  if (!await dayEditsSaved(input.account, targetDate)) {
    throw new Error("Your last change to this day hasn’t saved yet. Check your connection and try again.");
  }
  assertCurrent(input.account);
  const preview = await previewRecipePlan(input.admitted.recipe.recipeId, targetDate, input.slot,
    input.admitted.servingFraction);
  assertCurrent(input.account);
  if (preview.recipe.revisionId !== input.admitted.recipe.revisionId) {
    throw new Error("This recipe changed. Reopen swaps to see the latest version.");
  }
  if (!preview.approximateFitAvailable) {
    throw new Error("Some nutrition is missing, so this recipe can’t be sized for this meal.");
  }
  await acceptRecipePlan(input.admitted.recipe.recipeId, preview.previewId, crypto.randomUUID(),
    !preview.exactFitAvailable);
  assertCurrent(input.account);
  window.dispatchEvent(new Event("recipe-plan-accepted"));
}
