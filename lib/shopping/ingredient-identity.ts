import type { IngredientIdentity } from "@/lib/shopping/types";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import { OFFERED_NAME } from "@/lib/shopping/name-key";
import { purchaseStateFor } from "@/lib/shopping/purchase-form";

/**
 * The one ingredient → purchase-identity rule (Phase 20 1a, D4/D7; JD-012). The plan builder
 * passes it to the aggregate as `identityFor`, and the recipe catalog read passes it to
 * `recipeServingCost`, so a recipe is priced on the same identity key its shopping line will carry.
 * A cooked ingredient with a known raw `purchaseGrams` resolves to `"raw"`; one without stays
 * `"cooked"`. An ingredient pinned to neither a catalog food nor a bundled food has no identity.
 */
export function ingredientIdentity(item: RecipeIngredient): IngredientIdentity | null {
  if (!item.foodRefId && !item.foodDbId) return null;
  const purchaseState = purchaseStateFor(item);
  return { foodRefId: item.foodRefId, foodDbId: item.foodDbId ?? null,
    catalogFoodRevisionId: item.catalogFoodRevisionId,
    purchaseState, variantKey: purchaseState };
}
const onlyName = (key: string): IngredientIdentity => ({ foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: key.slice(0, 120) });
/** A food in the kitchen of which only the name is known. */
export const nameIdentity = (name: string) => onlyName(name.trim().toLowerCase());
/** The same for a food that comes from the list, where a name without a record has no mark of its own. */
export const listedIdentity = (name: string) => onlyName(`${OFFERED_NAME}${name.trim().toLowerCase()}`);
