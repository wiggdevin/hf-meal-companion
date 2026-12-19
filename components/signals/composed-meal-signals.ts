import { PLAN_SHEET_RANKING_VERSION, SIGNAL_SLATE_MAX, SUGGESTION_CARD_RANKING_VERSION, type SignalSurface } from "@/lib/foods/signals";
import { isFoodKey } from "@/lib/meals/food-key";
import type { Occasion } from "@/lib/meals/occasion";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { FoodSignalInput } from "@/lib/foods/signals-client";

export { PLAN_SHEET_RANKING_VERSION, SUGGESTION_CARD_RANKING_VERSION };

export function composedMealKey(meal: Pick<ComposedMeal, "items">): string | undefined {
  for (const item of meal.items) if (isFoodKey(item.foodKey)) return item.foodKey;
  return undefined;
}

export type ComposedMealSignalInput = {
  slateId: string; surface: SignalSurface; kind: "picked" | "not_this" | "added";
  slate: readonly ComposedMeal[]; chosen: ComposedMeal; occasion: Occasion; rankingVersion: string;
};

export function composedMealSignalEvents(input: ComposedMealSignalInput): FoodSignalInput[] {
  const offeredKeys: string[] = [];
  for (const meal of input.slate) {
    const key = composedMealKey(meal);
    if (key && !offeredKeys.includes(key) && offeredKeys.length < SIGNAL_SLATE_MAX) offeredKeys.push(key);
  }
  const chosenKey = composedMealKey(input.chosen);
  if (!chosenKey || !offeredKeys.includes(chosenKey)) return [];
  return [{ slateId: input.slateId, surface: input.surface, kind: input.kind, occasion: input.occasion,
    chosenKey, offeredKeys, rankingVersion: input.rankingVersion }];
}
