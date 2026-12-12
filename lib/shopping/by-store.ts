/**
 * Shop by store (Phase 20 2a, S8, spec D5): the list laid out as one group per saved store that
 * has lines, in store-name order, each walked in that store's own section order, then the lines
 * with no store. A line whose store is not one of the account's saved stores (an FK `set null`
 * does not bump the line's revision, so a deleted store can still show on a stale read) is read
 * as having no store.
 */
import { groupByAisle, type Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

export type StoreGroup<T> = {
  /**
   * Stable React key and the part of every DOM id for this group: `store:` and the place id, or
   * `none`. A place id is free text, so the two kinds live in separate namespaces: no place id can
   * make a store's key equal the no-store group's.
   */
  key: string;
  /** The saved store, or null for the "No store" group. */
  store: SavedStore | null;
  label: string;
  count: number;
  sections: { aisle: Aisle; label: string; items: T[] }[];
};

/** The saved store a line belongs to, or null when it has none or names one that is gone. */
export function storeOfLine(line: Pick<ShoppingLine, "storePlaceId">, stores: readonly SavedStore[]): SavedStore | null {
  const id = line.storePlaceId;
  return id ? stores.find((store) => store.placeId === id) ?? null : null;
}

export const NO_STORE_LABEL = "No store";
export const NO_STORE_GROUP_KEY = "none";
/** The group key of a saved store: always `store:` first, which the no-store key never has. */
export const storeGroupKey = (placeId: string): string => `store:${placeId}`;

export function groupByStore<T extends Pick<ShoppingLine, "storePlaceId">>(items: readonly T[],
  stores: readonly SavedStore[], aisleFor: (item: T) => Aisle): StoreGroup<T>[] {
  const byPlace = new Map<string, T[]>();
  const loose: T[] = [];
  for (const item of items) {
    const store = storeOfLine(item, stores);
    if (!store) { loose.push(item); continue; }
    const list = byPlace.get(store.placeId);
    if (list) list.push(item); else byPlace.set(store.placeId, [item]);
  }
  const named = [...stores]
    .sort((a, b) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId))
    .flatMap((store) => {
      const list = byPlace.get(store.placeId);
      return list ? [{ key: storeGroupKey(store.placeId), store, label: store.name, count: list.length,
        sections: groupByAisle(list, aisleFor, store.aisleOrder) }] : [];
    });
  return loose.length ? [...named, { key: NO_STORE_GROUP_KEY, store: null, label: NO_STORE_LABEL, count: loose.length,
    sections: groupByAisle(loose, aisleFor) }] : named;
}
