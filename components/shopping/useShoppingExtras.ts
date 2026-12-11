"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AccountChanged, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { Aisle } from "@/lib/foods/aisle";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { deleteQuote, loadOverrides, loadPriceBook, saveQuote, writeOverride, type PriceBookState,
  type QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";

/** `overridesRead`: the account's section read has settled, so a move can no longer be overwritten by it. */
type Extras = { epoch: number; prices: PriceBookState; overrides: ReadonlyMap<string, Aisle>; overridesRead: boolean };
const LOADING: PriceBookState = { status: "loading", quotes: [] };
const NO_OVERRIDES: ReadonlyMap<string, Aisle> = new Map();

/**
 * The account's quotes and section moves on Shopping (Phase 20 1a, D9-D11). Both are read once per
 * bound account and belong to it: a new account epoch shows none of the last account's data, and
 * an answer that arrives after the switch is dropped (D10).
 */
export function useShoppingExtras(owner: AccountHandle | null) {
  const [extras, setExtras] = useState<Extras | null>(null);
  const epoch = owner?.epoch ?? null;
  const mine = extras !== null && extras.epoch === epoch ? extras : null;
  const moveSeq = useRef(new Map<string, number>());
  useEffect(() => {
    if (!owner) return;
    let live = true;
    moveSeq.current = new Map();
    const patch = (change: Partial<Omit<Extras, "epoch">>) => {
      if (live) setExtras((current) => ({ epoch: owner.epoch,
        prices: current?.epoch === owner.epoch ? current.prices : LOADING,
        overrides: current?.epoch === owner.epoch ? current.overrides : NO_OVERRIDES,
        overridesRead: current?.epoch === owner.epoch ? current.overridesRead : false, ...change }));
    };
    void loadPriceBook(owner).then((prices) => patch({ prices }), (cause) => {
      if (!(cause instanceof AccountChanged)) patch({ prices: { status: "failed", quotes: [] } });
    });
    // Moves wait for this read, so an older answer can never replace a newer move.
    void loadOverrides(owner).then((overrides) => patch(overrides ? { overrides, overridesRead: true }
      : { overridesRead: true }), () => patch({ overridesRead: true }));
    return () => { live = false; };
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

  return { prices: mine?.prices ?? LOADING, overrides: mine?.overrides ?? NO_OVERRIDES, moveSection, recordQuote,
    removeQuote };
}
