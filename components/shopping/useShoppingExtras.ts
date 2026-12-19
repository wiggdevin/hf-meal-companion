"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountChanged, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { Aisle } from "@/lib/foods/aisle";
import { clearLegacyPicks, legacyPicks } from "@/lib/shopping/legacy-store-picks";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { deleteQuote, loadOverrides, loadPriceBook, saveQuote, writeOverride,
  type PriceBookState, type QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import { readUnlessWritten } from "@/lib/shopping/read-unless-written";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { byName, importStores, loadStores, onStoresChange, patchStore,
  StoreRequestFailed, type StoreOp, type StoresChange } from "@/lib/shopping/stores-client";

type Extras = {
  epoch: number; prices: PriceBookState; overrides: ReadonlyMap<string, Aisle>; overridesRead: boolean; stores: readonly SavedStore[];
};
const NO_STORES: readonly SavedStore[] = []; const LOADING: PriceBookState = { status: "loading", quotes: [] };
const NO_OVERRIDES: ReadonlyMap<string, Aisle> = new Map();
const applyStore = (rows: readonly SavedStore[], c: StoresChange) => c.kind === "replace" ? byName(c.stores)
  : c.kind === "remove" ? rows.filter((r) => r.placeId !== c.placeId)
    : byName([...rows.filter((r) => r.placeId !== c.store.placeId), c.store]);
const fetchPrices = (h: AccountHandle, settle: (p: PriceBookState) => void) =>
  void loadPriceBook(h).then(settle, (c) => { if (!(c instanceof AccountChanged)) settle({ status: "failed", quotes: [] }); });

/** Loads and mutates account-scoped quotes, aisle overrides, and saved stores for Shopping. */
export function useShoppingExtras(owner: AccountHandle | null) {
  const [extras, setExtras] = useState<Extras | null>(null);
  const epoch = owner?.epoch ?? null; const mine = extras?.epoch === epoch ? extras : null;
  const moveSeq = useRef(new Map<string, number>()); const storeWrites = useRef(0);
  const readStores = useCallback((h: AccountHandle) => readUnlessWritten(() => loadStores(h), () => storeWrites.current), []);

  useEffect(() => {
    if (!owner) return;
    let live = true; moveSeq.current = new Map(); storeWrites.current = 0;
    const base = (cur: Extras | null): Extras => cur?.epoch === owner.epoch ? cur
      : { epoch: owner.epoch, prices: LOADING, overrides: NO_OVERRIDES, overridesRead: false, stores: NO_STORES };
    const patch = (chg: Partial<Omit<Extras, "epoch">>) => { if (live) setExtras((c) => ({ ...base(c), ...chg })); };
    fetchPrices(owner, (prices) => patch({ prices }));
    void loadOverrides(owner).then((ov) => patch(ov ? { overrides: ov, overridesRead: true } : { overridesRead: true }),
      () => patch({ overridesRead: true }));
    void (async () => {
      let rows = await readStores(owner); const picks = legacyPicks(owner.userId);
      if (picks.length) {
        const before = storeWrites.current; const merged = await importStores(owner, picks);
        if (merged) { clearLegacyPicks(owner.userId); rows = storeWrites.current === before ? merged : null; }
        else rows = await readStores(owner);
      }
      if (rows) patch({ stores: byName(rows) });
    })().catch(() => undefined);
    const off = onStoresChange((chg, chgEpoch) => {
      if (!live || chgEpoch !== owner.epoch) return;
      storeWrites.current += 1; setExtras((c) => { const b = base(c); return { ...b, stores: applyStore(b.stores, chg) }; });
    });
    return () => { live = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  const setOverride = useCallback((h: AccountHandle, key: string, section: Aisle | null) => setExtras((c) => {
    if (!c || c.epoch !== h.epoch) return c;
    const next = new Map(c.overrides); if (section) next.set(key, section); else next.delete(key);
    return { ...c, overrides: next };
  }), []);
  const moveSection = useCallback(async (name: string, section: Aisle | null) => {
    if (!owner || !mine?.overridesRead) throw new Error("Sections are still loading. Try again.");
    const key = normalizedNameKey(name); if (!key) return;
    const before = mine.overrides.get(key) ?? null;
    const seq = (moveSeq.current.get(key) ?? 0) + 1; moveSeq.current.set(key, seq); setOverride(owner, key, section);
    try { await writeOverride(owner, key, section); }
    catch (c) {
      if (moveSeq.current.get(key) === seq && currentAccountOrNull()?.epoch === owner.epoch) setOverride(owner, key, before);
      throw c;
    }
  }, [owner, mine, setOverride]);
  const retryPrices = useCallback(() => {
    if (!owner) return;
    const settle = (prices: PriceBookState) => setExtras((c) => c?.epoch === owner.epoch ? { ...c, prices } : c);
    settle(LOADING); fetchPrices(owner, settle);
  }, [owner]);
  const patchQuotes = (h: AccountHandle, fn: (qs: readonly PriceBookQuote[]) => PriceBookQuote[]) => setExtras((c) =>
    c?.epoch !== h.epoch || c.prices.status !== "ready" ? c : { ...c, prices: { status: "ready", quotes: fn(c.prices.quotes) } });
  const recordQuote = useCallback(async (input: QuoteInput) => {
    if (!owner) throw new AccountChanged();
    const { quote, deleted } = await saveQuote(owner, input);
    patchQuotes(owner, (qs) => [...qs.filter((r) => r.id !== quote.id), ...(deleted ? [] : [quote])]);
    return quote;
  }, [owner]);
  const removeQuote = useCallback(async (id: string) => {
    if (!owner) throw new AccountChanged();
    await deleteQuote(owner, id); patchQuotes(owner, (qs) => qs.filter((r) => r.id !== id));
  }, [owner]);
  const editStore = useCallback((op: StoreOp) => {
    if (!owner) return Promise.reject(new AccountChanged());
    return patchStore(owner, op).catch(async (c: unknown) => {
      if (c instanceof StoreRequestFailed && (c.code === "stale_store" || c.code === "stale_suggestion")) {
        const rows = await readStores(owner).catch(() => null);
        if (rows) setExtras((cur) => cur?.epoch === owner.epoch ? { ...cur, stores: byName(rows) } : cur);
      }
      throw c;
    });
  }, [owner, readStores]);
  return { prices: mine?.prices ?? LOADING, retryPrices, overrides: mine?.overrides ?? NO_OVERRIDES, moveSection,
    recordQuote, removeQuote, stores: mine?.stores ?? NO_STORES, editStore };
}
