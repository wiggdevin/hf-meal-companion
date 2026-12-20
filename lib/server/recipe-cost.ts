import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { listQuotes, priceBookEnabled } from "@/lib/server/price-book";
import { ingredientIdentity } from "@/lib/shopping/ingredient-identity";
import { recipeServingCost } from "@/lib/shopping/pricing";
import type { RecipeCostWire } from "@/lib/shopping/recipe-cost-wire";
import { listPeriods } from "@/lib/shopping/repository";
import type { CatalogRecipe } from "@/lib/recipe-catalog/types";

/** Attaches serving cost when the price book is on; omits `cost` on failure rather than claiming unknown. */
export async function withRecipeCosts<T extends CatalogRecipe>(
  client: SupabaseClient, userId: string, recipes: T[], clientDay?: string | null,
): Promise<(T & { cost?: RecipeCostWire })[]> {
  if (!priceBookEnabled() || recipes.length === 0) return recipes;
  try {
    const [periods, quotes, day] = await Promise.all([
      listPeriods(client, userId), listQuotes(client, userId),
      accountDay(client, userId, { purpose: "GET /api/recipes cost", clientDay }),
    ]);
    const currency = periods.find((period) => period.currency)?.currency ?? null;
    return recipes.map((recipe) => ({
      ...recipe,
      cost: currency
        ? { ...recipeServingCost(recipe, quotes, { identityFor: ingredientIdentity, currency, asOf: day.date }), currency }
        : { status: "unknown", perServing: null, wholePackages: null, pricedIngredients: 0,
            requiredIngredients: recipe.ingredients.filter((i) => i.required).length, currency: null },
    }));
  } catch (error) {
    console.warn("recipe cost: price read failed, recipes sent without cost:",
      error instanceof Error ? error.message : "unknown");
    return recipes;
  }
}
