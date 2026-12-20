/** Keeps accepted `recipe:` ids out of swapped baseMealId and detects replaced slots. */
import type { SlotOverride } from "@/lib/types";

const isRecipeMeal = (mealId: string | null | undefined) => mealId?.startsWith("recipe:") === true;
export const swapBaseMealId = (mealId: string | null | undefined) => (mealId && !isRecipeMeal(mealId) ? mealId : null);
export const slotIsReplaced = (override: SlotOverride | undefined, mealId: string | null | undefined) =>
  (!!override && (!override.followPlan || !!override.title)) || isRecipeMeal(mealId);
