import type { RuleMark } from "@/lib/types";
import type { MealPeople } from "@/lib/shopping/diners";

export const PRICE_MODES = ["save_money", "balanced", "premium"] as const;
export type PriceMode = (typeof PRICE_MODES)[number];

export type ShoppingPeriod = {
  id: string; userId: string; startDate: string; endDate: string; timezone: string;
  people: number; mealPeople?: MealPeople; mealCoverage: string[];
  mode: "simple" | "balanced"; priceMode?: PriceMode; effort: "none" | "minimal" | "standard";
  maxActiveMinutes: number | null; variety: "repeat_friendly" | "balanced" | "high";
  budgetAmount: number | null; currency: string | null; locale: string | null;
  lockMode: "none" | "ingredients" | "available_quantities";
  title?: string | null; updatedAt?: string; planRevision: number; revision: number;
  /** Others shop from it too: the list is this account's, or somebody else's. `aside`: a list of their own of somebody who shops
   * from somebody else's. It opens only when they pick it. */
  shared?: "mine" | "theirs" | "aside";
};
export type IngredientIdentity = {
  foodRefId: string | null; foodDbId?: string | null; catalogFoodRevisionId: number | null;
  purchaseState: "raw" | "cooked" | "ready_to_eat" | "as_purchased"; variantKey: string;
};
export type ShoppingSource = {
  localDate: string; slotId: string;
  /** Null for a planned meal that is no recipe. */
  recipeId: string | null; recipeRevisionId: string | null;
  ingredientSeq: number; batchId: string | null; requiredGrams: number | null; ingredientName?: string;
  /** What this meal uses, exactly. The row's note says the sum of them in words, rounded for the shop. */
  amount?: { qty: number; unit: string; cooked?: true };
};
export type ShoppingLine = {
  id: string; periodId: string; origin: "plan" | "manual"; name: string;
  identity: IngredientIdentity | null; category: "core" | "pantry_top_up" | "optional_extra" | "manual";
  needGrams: number | null; confirmedStockGrams: number | null; buyGrams: number | null;
  packageGrams: number | null; purchaseConversionStatus: "known" | "estimated" | "unknown";
  sources: ShoppingSource[]; pinned: boolean; checked: boolean; note: string | null; revision: number;
  storePlaceId?: string | null; ruleMark?: RuleMark | null;
  pantryCheck?: { staleGrams: number; confirmedAt: string; prompt: string } | null;
};
export type PantryItem = {
  id: string; userId: string; name: string; identity: IngredientIdentity;
  confirmedGrams: number | null; confirmedAt: string; revision: number;
  source: "manual" | "photo"; ruleMark?: RuleMark | null;
  /** Known only from a tick on a list, whose line gives the id: the kitchen has no saved row of it yet. */
  bought?: true;
  /** It was here, and by now it can be used up. */
  unsure?: true;
};
export type ShoppingPurchaseWindow = {
  id: string; periodId: string; lineId: string; windowStartDate: string; windowEndDate: string;
  needGrams: number | null; confirmedStockGrams: number | null; buyGrams: number | null;
  checked: boolean; note: string | null; revision: number;
};
