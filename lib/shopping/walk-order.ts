/**
 * Per-store walk order (Phase 20 2a, S7, spec D4): the pure rules. A store's own order names the
 * sections it cares about; the rest follow in the default order (`walkSections`). A trip notes the
 * first tick of each section in memory; three or more noted sections make a suggestion for next
 * time, offered and never applied unasked.
 */
import { walkSections, type Aisle } from "@/lib/foods/aisle";
import { sameOrder, type SavedStore } from "@/lib/shopping/saved-stores";

/** Fewer noted sections say too little about the walk to suggest an order. */
export const SUGGEST_MIN_SECTIONS = 3;

/** The sections of an order in the sequence the list uses: the named ones, then the default rest. */
export function fullOrder(order: readonly Aisle[] | null | undefined): Aisle[] {
  return walkSections(order).map((row) => row.id);
}

/** The first tick of a section is noted; later ticks, and un-ticks, change nothing. */
export function noteSection(noted: readonly Aisle[], aisle: Aisle): readonly Aisle[] {
  return noted.includes(aisle) ? noted : [...noted, aisle];
}

/** What a trip suggests on exit, or null when too few sections were walked. */
export function orderToSuggest(noted: readonly Aisle[]): Aisle[] | null {
  return noted.length >= SUGGEST_MIN_SECTIONS ? [...noted] : null;
}

/** A store's stored suggestion when it would change the order in use; else null. */
export function suggestionToOffer(store: SavedStore | null, inUse: readonly Aisle[] | null):
  { order: Aisle[]; suggestedAt: string } | null {
  if (!store?.suggestedOrder || !store.suggestedAt) return null;
  return sameOrder(fullOrder(store.suggestedOrder), fullOrder(inUse)) ? null
    : { order: store.suggestedOrder, suggestedAt: store.suggestedAt };
}

/** One section moved a place up (-1) or down (+1); at an edge the order is returned unchanged. */
export function moveSection(order: readonly Aisle[], index: number, by: -1 | 1): Aisle[] {
  const target = index + by;
  if (index < 0 || index >= order.length || target < 0 || target >= order.length) return [...order];
  const next = [...order];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
