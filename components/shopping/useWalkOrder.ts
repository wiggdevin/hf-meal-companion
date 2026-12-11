"use client";

import { useRef, useState } from "react";
import type { Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { StoreOp } from "@/lib/shopping/stores-client";
import { noteSection, orderToSuggest, suggestionToOffer } from "@/lib/shopping/walk-order";

export const NO_STORE = "";

/**
 * The store Shop mode is set to and the walk order it uses (Phase 20 2a, S7). The order is frozen
 * when a store is chosen: a refreshed list or store read mid-trip never reorders the sections under
 * a thumb. Only the person's own act moves it (a saved order, Use on the suggestion). The first tick
 * of each section is noted in memory; on exit, three or more sections go up as a suggestion for the
 * next trip (best effort: a failed send loses only the suggestion).
 */
export function useWalkOrder(stores: readonly SavedStore[], editStore?: (change: StoreOp) => Promise<SavedStore>) {
  const [trip, setTrip] = useState<{ key: string; order: Aisle[] | null }>({ key: NO_STORE, order: null });
  const noted = useRef<readonly Aisle[]>([]);
  const { key } = trip;
  const store = key === NO_STORE ? null : stores.find((row) => row.placeId === key) ?? null;
  // The chosen store was removed (here or on another device): the trip falls back to no store, and
  // the old store's order goes with it, so a store saved again later does not resurrect it.
  if (key !== NO_STORE && !store) setTrip({ key: NO_STORE, order: null });

  return {
    key: store ? key : NO_STORE,
    store,
    /** The order in use: the store's own at the moment it was chosen, or the default. */
    order: store ? trip.order : null,
    choose(next: string) {
      // Choosing the store already chosen is no new trip: it keeps the order and the ticks noted.
      if (next === key) return;
      setTrip({ key: next, order: stores.find((row) => row.placeId === next)?.aisleOrder ?? null });
      noted.current = [];
    },
    /**
     * A saved order, or a suggestion taken, becomes the order in use, but only on the trip to the
     * store it was made for: an answer that arrives after another store was chosen changes nothing.
     */
    adopt(placeId: string, order: Aisle[] | null) {
      setTrip((current) => current.key === placeId ? { key: placeId, order } : current);
    },
    /** The first tick of a section on a trip to a saved store. */
    note(aisle: Aisle) { if (store) noted.current = noteSection(noted.current, aisle); },
    /** Call on the way out; sends the suggestion when the trip walked enough sections. */
    finish() {
      const suggested = orderToSuggest(noted.current);
      if (!store || !editStore || !suggested) return;
      noted.current = [];
      void editStore({ op: "suggest", placeId: store.placeId, order: suggested }).catch(() => undefined);
    },
    offer: suggestionToOffer(store, store ? trip.order : null),
  };
}
