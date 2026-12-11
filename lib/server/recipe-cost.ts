/**
 * Recipe cost for the catalog read (Phase 20 1a, D7). The route attaches `cost` to each recipe only
 * when the price book is on; the account already has Shopping access, because `requireRecipeUser`
 * answered first. A failed quote or period read is logged and attaches nothing: a recipe with no
 * `cost` shows no price, which is honest, where "Price unknown" would claim the book was read.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { listQuotes, priceBookEnabled } from "@/lib/server/price-book";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import { recipeServingCost } from "@/lib/shopping/pricing";
import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";
import { listPeriods } from "@/lib/shopping/repository";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";

/**
 * The currency of the first list that has one, in the list picker's order (start date newest first,
 * then last updated, then id; `listPeriods` reads in that order). Null when no list has one.
 */
async function pickerCurrency(client: SupabaseClient, userId: string): Promise<string | null> {
  const periods = await listPeriods(client, userId);
  return periods.find((period) => period.currency)?.currency ?? null;
}

/** Each recipe with its D7 cost, or the recipes untouched (same objects) when off or unreadable. */
export async function withRecipeCosts<T extends CatalogRecipe>(client: SupabaseClient, userId: string,
  recipes: T[], clientDay?: string | null): Promise<(T & { cost?: RecipeCostWire })[]> {
  if (!priceBookEnabled() || recipes.length === 0) return recipes;
  try {
    const [currency, quotes, day] = await Promise.all([
      pickerCurrency(client, userId), listQuotes(client, userId),
      accountDay(client, userId, { purpose: "GET /api/recipes cost", clientDay }),
    ]);
    return recipes.map((recipe) => ({ ...recipe, cost: currency
      ? { ...recipeServingCost(recipe, quotes, { identityFor: ingredientIdentity, currency,
        asOf: day.date }), currency }
      : { status: "unknown", perServing: null, wholePackages: null, pricedIngredients: 0,
        requiredIngredients: recipe.ingredients.filter((i) => i.required).length, currency: null } }));
  } catch (error) {
    console.warn("recipe cost: price read failed, recipes sent without cost:",
      error instanceof Error ? error.message : "unknown");
    return recipes;
  }
}
