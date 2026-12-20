import { walkSections, type Aisle } from "@/lib/foods/aisle";
import { sameOrder, type SavedStore } from "@/lib/shopping/saved-stores";

export const SUGGEST_MIN_SECTIONS = 3;
export const fullOrder = (order: readonly Aisle[] | null | undefined): Aisle[] => walkSections(order).map((r) => r.id);
export const noteSection = (noted: readonly Aisle[], aisle: Aisle): readonly Aisle[] => noted.includes(aisle) ? noted : [...noted, aisle];
export const orderToSuggest = (noted: readonly Aisle[]): Aisle[] | null => noted.length >= SUGGEST_MIN_SECTIONS ? [...noted] : null;
export const suggestionToOffer = (store: SavedStore | null, inUse: readonly Aisle[] | null) =>
  !store?.suggestedOrder || !store.suggestedAt || sameOrder(fullOrder(store.suggestedOrder), fullOrder(inUse))
    ? null : { order: store.suggestedOrder, suggestedAt: store.suggestedAt };
export function moveSection(order: readonly Aisle[], index: number, by: -1 | 1): Aisle[] {
  const target = index + by;
  if (index < 0 || index >= order.length || target < 0 || target >= order.length) return [...order];
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
