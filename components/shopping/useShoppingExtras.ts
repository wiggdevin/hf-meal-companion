"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AccountChanged, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { Aisle } from "@/lib/foods/aisle";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { deleteQuote, loadOverrides, loadPriceBook, saveQuote, writeOverride, type PriceBookState,
  type QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import { clearLegacyPicks, legacyPicks } from "@/lib/shopping/legacy-store-picks";
import { readUnlessWritten } from "@/lib/shopping/read-unless-written";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { byName, importStores, loadStores, onStoresChange, patchStore, StoreRequestFailed, type StoreOp,
  type StoresChange } from "@/lib/shopping/stores-client";

/** `overridesRead`: the account's section read has settled, so a move can no longer be overwritten by it. */
type Extras = { epoch: number; prices: PriceBookState; overrides: ReadonlyMap<string, Aisle>; overridesRead: boolean;
  stores: readonly SavedStore[] };
const NO_STORES: readonly SavedStore[] = [];
function applyChange(rows: readonly SavedStore[], change: StoresChange): readonly SavedStore[] {
  if (change.kind === "replace") return byName(change.stores);
  if (change.kind === "remove") return rows.filter((row) => row.placeId !== change.placeId);
  return byName([...rows.filter((row) => row.placeId !== change.store.placeId), change.store]);
}
const LOADING: PriceBookState = { status: "loading", quotes: [] };
const NO_OVERRIDES: ReadonlyMap<string, Aisle> = new Map();

/**
 * The account's quotes, section moves and saved stores on Shopping (Phase 20 1a D9-D11, 2a D3). Each
 * is read once per bound account and belongs to it: a new account epoch shows none of the last account's data, and
 * an answer that arrives after the switch is dropped (D10).
 */
export function useShoppingExtras(owner: AccountHandle | null) {
  const [extras, setExtras] = useState<Extras | null>(null);
  const epoch = owner?.epoch ?? null;
  const mine = extras !== null && extras.epoch === epoch ? extras : null;
  const moveSeq = useRef(new Map<string, number>());
  /** Store writes heard on this screen: a list read that crossed one is read again, never applied. */
  const storeWrites = useRef(0);
  const readStores = useCallback((h: AccountHandle) =>
    readUnlessWritten(() => loadStores(h), () => storeWrites.current), []);
  useEffect(() => {
    if (!owner) return;
    let live = true;
    moveSeq.current = new Map();
    storeWrites.current = 0;
    const patch = (change: Partial<Omit<Extras, "epoch">>) => {
      if (live) setExtras((current) => ({ epoch: owner.epoch,
        prices: current?.epoch === owner.epoch ? current.prices : LOADING,
        overrides: current?.epoch === owner.epoch ? current.overrides : NO_OVERRIDES,
        overridesRead: current?.epoch === owner.epoch ? current.overridesRead : false,
        stores: current?.epoch === owner.epoch ? current.stores : NO_STORES, ...change }));
    };
    void loadPriceBook(owner).then((prices) => patch({ prices }), (cause) => {
      if (!(cause instanceof AccountChanged)) patch({ prices: { status: "failed", quotes: [] } });
    });
    // Moves wait for this read, so an older answer can never replace a newer move.
    void loadOverrides(owner).then((overrides) => patch(overrides ? { overrides, overridesRead: true }
      : { overridesRead: true }), () => patch({ overridesRead: true }));
    // Picks an earlier build kept in this browser go up once; the old copy goes only after a 200, so
    // Shop mode sees them even when the build flow never opens.
    void (async () => {
      let rows = await readStores(owner);
      const picks = legacyPicks(owner.userId);
      if (picks.length) {
        const before = storeWrites.current;
        const merged = await importStores(owner, picks);
        if (merged) {
          clearLegacyPicks(owner.userId);
          // The import's own answer is announced to every screen as it arrives; it is applied here
          // only when nothing was written meanwhile, so it never undoes a newer write.
          rows = storeWrites.current === before ? merged : null;
        } else {
          // Not all picks fit (or the call failed): the browser keeps its copy and tries next load,
          // and the list shows what the account holds now, including the picks that did fit.
          rows = await readStores(owner);
        }
      }
      if (rows) patch({ stores: byName(rows) });
    })().catch(() => undefined);
    // Writes made anywhere (the build flow's store step, the order sheet) reach this list at once.
    const unsubscribe = onStoresChange((change, changeEpoch) => {
      if (live && changeEpoch === owner.epoch) {
        storeWrites.current += 1;
        setExtras((current) => {
          const base: Extras = current?.epoch === owner.epoch ? current : { epoch: owner.epoch, prices: LOADING,
            overrides: NO_OVERRIDES, overridesRead: false, stores: NO_STORES };
          return { ...base, stores: applyChange(base.stores, change) };
        });
      }
    });
    return () => { live = false; unsubscribe(); };
    // The handle is fixed per epoch: re-reading on the epoch alone is the account binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  const setOverride = useCallback((h: AccountHandle, key: string, section: Aisle | null) => {
    setExtras((current) => {
      if (!current || current.epoch !== h.epoch) return current;
      const next = new Map(current.overrides);
      if (section) next.set(key, section); else next.delete(key);
      return { ...current, overrides: next };
    });
  }, []);

  /** Moves an item name to `section`, or back to its default (`null`). A failed write rolls back. */
  const moveSection = useCallback(async (name: string, section: Aisle | null) => {
    if (!owner || !mine?.overridesRead) throw new Error("Sections are still loading. Try again.");
    const key = normalizedNameKey(name);
    if (!key) return;
    const before = mine.overrides.get(key) ?? null;
    const seq = (moveSeq.current.get(key) ?? 0) + 1;
    moveSeq.current.set(key, seq);
    setOverride(owner, key, section);
    try { await writeOverride(owner, key, section); }
    catch (cause) {
      // Only the newest move of this name rolls back, and only for the account that made it.
      if (moveSeq.current.get(key) === seq && currentAccountOrNull()?.epoch === owner.epoch) setOverride(owner, key, before);
      throw cause;
    }
  }, [owner, mine, setOverride]);

  /** Reads the price book again after a failed read: the Budget tab shows loading, then the answer. */
  const retryPrices = useCallback(() => {
    if (!owner) return;
    const settle = (prices: PriceBookState) => setExtras((current) =>
      current?.epoch === owner.epoch ? { ...current, prices } : current);
    settle(LOADING);
    void loadPriceBook(owner).then(settle, (cause) => {
      if (!(cause instanceof AccountChanged)) settle({ status: "failed", quotes: [] });
    });
  }, [owner]);

  /** Saves one price under the account bound now; the meter reprices with it at once. */
  const recordQuote = useCallback(async (input: QuoteInput): Promise<PriceBookQuote> => {
    if (!owner) throw new AccountChanged();
    const { quote, deleted } = await saveQuote(owner, input);
    // A retry of a price deleted since answers with that deleted row: it stays out of the meter.
    setExtras((current) => current?.epoch !== owner.epoch || current.prices.status !== "ready" ? current
      : { ...current, prices: { status: "ready", quotes: [...current.prices.quotes.filter((row) => row.id !== quote.id),
        ...(deleted ? [] : [quote])] } });
    return quote;
  }, [owner]);

  /** Deletes one saved price; it leaves the meter at once. */
  const removeQuote = useCallback(async (id: string): Promise<void> => {
    if (!owner) throw new AccountChanged();
    await deleteQuote(owner, id);
    setExtras((current) => current?.epoch !== owner.epoch || current.prices.status !== "ready" ? current
      : { ...current, prices: { status: "ready", quotes: current.prices.quotes.filter((row) => row.id !== id) } });
  }, [owner]);

  /** Edits one saved store's walk order under the account bound now. */
  const editStore = useCallback((op: StoreOp): Promise<SavedStore> => {
    if (!owner) return Promise.reject(new AccountChanged());
    return patchStore(owner, op).catch(async (cause: unknown) => {
      // A stale revision or suggestion means another device changed this store: read the list again
      // so the screen shows what is there now, then let the caller say so.
      if (cause instanceof StoreRequestFailed && (cause.code === "stale_store" || cause.code === "stale_suggestion")) {
        const rows = await readStores(owner).catch(() => null);
        if (rows) setExtras((current) => current?.epoch === owner.epoch ? { ...current, stores: byName(rows) } : current);
      }
      throw cause;
    });
  }, [owner, readStores]);

  return { prices: mine?.prices ?? LOADING, retryPrices, overrides: mine?.overrides ?? NO_OVERRIDES, moveSection, recordQuote,
    removeQuote, stores: mine?.stores ?? NO_STORES, editStore };
}
