import type { SlotOverride } from "@/lib/types";

const isRecipeMeal = (mealId: string | null | undefined) => mealId?.startsWith("recipe:") === true;

/**
 * The base meal id a swap or a reset saves. An accepted recipe's `recipe:` id never carries over:
 * the slot then holds foods, and a `recipe:` base would judge those foods as an unchecked recipe.
 */
export function swapBaseMealId(mealId: string | null | undefined): string | null {
  return mealId && !isRecipeMeal(mealId) ? mealId : null;
}

/** Whether the slot shows something other than its suggestion, so Swap can offer the way back. An
 *  accepted recipe lives in its own rows, not in the day's override, so its meal id says it. */
export function slotIsReplaced(override: SlotOverride | undefined, mealId: string | null | undefined): boolean {
  return (!!override && (!override.followPlan || !!override.title)) || isRecipeMeal(mealId);
}
