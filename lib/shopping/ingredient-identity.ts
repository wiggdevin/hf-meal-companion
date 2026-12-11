import type { IngredientIdentity } from "@/lib/shopping/types";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";

/**
 * The one ingredient → purchase-identity rule (Phase 20 1a, D4/D7). The plan builder passes it to
 * the aggregate as `identityFor`, and the recipe catalog read passes it to `recipeServingCost`, so
 * a recipe is priced on the same identity key its shopping line will carry. An ingredient pinned
 * to neither a catalog food nor a bundled food has no identity.
 */
export function ingredientIdentity(item: RecipeIngredient): IngredientIdentity | null {
  if (!item.foodRefId && !item.foodDbId) return null;
  return { foodRefId: item.foodRefId, foodDbId: item.foodDbId ?? null,
    catalogFoodRevisionId: item.catalogFoodRevisionId,
    purchaseState: item.state, variantKey: item.state };
}
