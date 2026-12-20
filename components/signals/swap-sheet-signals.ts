import { SIGNAL_SLATE_MAX, SWAP_SHEET_RANKING_VERSION } from "@/lib/foods/signals";
import { componentFoodKey } from "@/lib/meals/food-key";
import type { Occasion } from "@/lib/meals/occasion";
import type { SwapAlternative } from "@/lib/today/swap-alternatives";
import type { Food } from "@/lib/foods";
import type { FoodComponent } from "@/lib/types";
import type { FoodSignalInput } from "@/lib/foods/signals-client";

export { SWAP_SHEET_RANKING_VERSION };

export const swapOptionKey = (option: Pick<SwapAlternative, "proteinKey">, foods: Record<string, Food>): string | undefined =>
  foods[option.proteinKey] ? componentFoodKey(foods[option.proteinKey]) : undefined;

export const currentMealKey = (components: readonly FoodComponent[]): string | undefined =>
  components.find((c) => c.role === "protein")?.foodKey;

export type SwapSignalsInput = {
  slateId: string; currentComponents: readonly FoodComponent[]; shownOptions: readonly SwapAlternative[];
  chosenOption: SwapAlternative; foods: Record<string, Food>; occasion: Occasion;
};

/** Builds swapped_away + picked events with shown options listed first before capping at SIGNAL_SLATE_MAX. */
export function swapSignalEvents(input: SwapSignalsInput): FoodSignalInput[] {
  const offeredKeys: string[] = [];
  const add = (key: string | undefined) => {
    if (key && !offeredKeys.includes(key) && offeredKeys.length < SIGNAL_SLATE_MAX) offeredKeys.push(key);
  };
  for (const option of input.shownOptions) add(swapOptionKey(option, input.foods));
  const swappedAwayKey = currentMealKey(input.currentComponents);
  add(swappedAwayKey);
  const chosenKey = swapOptionKey(input.chosenOption, input.foods);
  const make = (kind: "swapped_away" | "picked", key: string): FoodSignalInput => ({
    slateId: input.slateId, surface: "swap_sheet", kind, occasion: input.occasion,
    chosenKey: key, offeredKeys, rankingVersion: SWAP_SHEET_RANKING_VERSION,
  });
  return [
    ...(swappedAwayKey && offeredKeys.includes(swappedAwayKey) ? [make("swapped_away", swappedAwayKey)] : []),
    ...(chosenKey && offeredKeys.includes(chosenKey) ? [make("picked", chosenKey)] : []),
  ];
}
