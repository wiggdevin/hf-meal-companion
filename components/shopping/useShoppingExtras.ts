"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountChanged, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { Aisle } from "@/lib/foods/aisle";
import { clearLegacyPicks, legacyPicks } from "@/lib/shopping/legacy-store-picks";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { loadOverrides, writeOverride } from "@/lib/shopping/price-book-client";
import { readUnlessWritten } from "@/lib/shopping/read-unless-written";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { byName, importStores, loadStores, onStoresChange, type StoresChange } from "@/lib/shopping/stores-client";

type Extras = { epoch: number; overrides: ReadonlyMap<string, Aisle>; overridesRead: boolean; stores: readonly SavedStore[] };
const NO_STORES: readonly SavedStore[] = [], NO_OVERRIDES: ReadonlyMap<string, Aisle> = new Map();
const applyStore = (rows: readonly SavedStore[], c: StoresChange) => c.kind === "replace" ? byName(c.stores)
  : c.kind === "remove" ? rows.filter((r) => r.placeId !== c.placeId)
    : byName([...rows.filter((r) => r.placeId !== c.store.placeId), c.store]);

/** Loads and mutates the account's sections and saved stores for Shopping. */
export function useShoppingExtras(owner: AccountHandle | null) {
  const [extras, setExtras] = useState<Extras | null>(null);
  const epoch = owner?.epoch ?? null, mine = extras?.epoch === epoch ? extras : null;
  const moveSeq = useRef(new Map<string, number>()), storeWrites = useRef(0);

  useEffect(() => {
    if (!owner) return;
    let live = true; moveSeq.current = new Map(); storeWrites.current = 0;
    const readStores = () => readUnlessWritten(() => loadStores(owner), () => storeWrites.current);
    const base = (cur: Extras | null): Extras => cur?.epoch === owner.epoch ? cur
      : { epoch: owner.epoch, overrides: NO_OVERRIDES, overridesRead: false, stores: NO_STORES };
    const patch = (chg: Partial<Omit<Extras, "epoch">>) => { if (live) setExtras((c) => ({ ...base(c), ...chg })); };
    void loadOverrides(owner).then((ov) => patch(ov ? { overrides: ov, overridesRead: true } : { overridesRead: true }),
      () => patch({ overridesRead: true }));
    void (async () => {
      let rows = await readStores(); const picks = legacyPicks(owner.userId);
      if (picks.length) {
        const before = storeWrites.current, merged = await importStores(owner, picks);
        if (merged) { clearLegacyPicks(owner.userId); rows = storeWrites.current === before ? merged : null; }
        else rows = await readStores();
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
    if (!owner) throw new AccountChanged();
    if (!mine?.overridesRead) throw new Error("Sections are still loading. Try again.");
    const key = normalizedNameKey(name); if (!key) return;
    const before = mine.overrides.get(key) ?? null;
    const seq = (moveSeq.current.get(key) ?? 0) + 1; moveSeq.current.set(key, seq); setOverride(owner, key, section);
    try { await writeOverride(owner, key, section); }
    catch (c) {
      if (moveSeq.current.get(key) === seq && currentAccountOrNull()?.epoch === owner.epoch) setOverride(owner, key, before);
      throw c;
    }
  }, [owner, mine, setOverride]);
  return { overrides: mine?.overrides ?? NO_OVERRIDES, moveSection, stores: mine?.stores ?? NO_STORES };
}
