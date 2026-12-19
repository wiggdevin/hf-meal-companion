import { groupByAisle, type Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

export type StoreGroup<T> = {
  key: string; store: SavedStore | null; label: string; count: number;
  sections: { aisle: Aisle; label: string; items: T[] }[];
};
export const NO_STORE_LABEL = "No store";
export const NO_STORE_GROUP_KEY = "none";
export const storeGroupKey = (placeId: string): string => `store:${placeId}`;
export const storeOfLine = (line: Pick<ShoppingLine, "storePlaceId">, stores: readonly SavedStore[]) =>
  line.storePlaceId ? stores.find((s) => s.placeId === line.storePlaceId) ?? null : null;

export function groupByStore<T extends Pick<ShoppingLine, "storePlaceId">>(
  items: readonly T[], stores: readonly SavedStore[], aisleFor: (item: T) => Aisle,
): StoreGroup<T>[] {
  const byPlace = new Map<string, T[]>();
  const loose: T[] = [];
  for (const item of items) {
    const store = storeOfLine(item, stores);
    if (!store) loose.push(item);
    else byPlace.set(store.placeId, [...(byPlace.get(store.placeId) ?? []), item]);
  }
  const named = [...stores].sort((a, b) => a.name.localeCompare(b.name) || a.placeId.localeCompare(b.placeId))
    .flatMap((store) => {
      const list = byPlace.get(store.placeId);
      return list ? [{ key: storeGroupKey(store.placeId), store, label: store.name, count: list.length,
        sections: groupByAisle(list, aisleFor, store.aisleOrder) }] : [];
    });
  return loose.length ? [...named, { key: NO_STORE_GROUP_KEY, store: null, label: NO_STORE_LABEL, count: loose.length,
    sections: groupByAisle(loose, aisleFor) }] : named;
}
