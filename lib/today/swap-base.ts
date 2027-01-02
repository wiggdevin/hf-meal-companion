/** Keeps accepted `recipe:` ids out of swapped baseMealId and detects replaced slots. */
import type { SlotId, SlotOverride, Store } from "@/lib/types";

const isRecipeMeal = (mealId: string | null | undefined) => mealId?.startsWith("recipe:") === true;
export const swapBaseMealId = (mealId: string | null | undefined) => (mealId && !isRecipeMeal(mealId) ? mealId : null);
export const slotIsReplaced = (override: SlotOverride | undefined, mealId: string | null | undefined) =>
  (!!override && (!override.followPlan || !!override.title)) || isRecipeMeal(mealId);

export function withoutSlotOverride(store: Store, date: string, slot: SlotId): Store {
  const day = store.days[date];
  if (!day?.itemOverrides?.[slot]) return store;
  const itemOverrides = { ...day.itemOverrides };
  delete itemOverrides[slot];
  return { ...store, days: { ...store.days, [date]: { ...day, itemOverrides } } };
}
