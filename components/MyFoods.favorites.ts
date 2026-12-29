"use client";

import { useEffect, useRef, useState } from "react";
import type { Food } from "@/lib/foods";
import { FAVORITES_CHANGED_EVENT, type FavoriteRow } from "@/lib/favorites";
import { listFavorites, setFavorite } from "@/lib/favorites-client";
import { foodRefsFor, readPrefRefCache } from "@/lib/foods/prefs-client";
import { accountHandle, assertCurrent, currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";

type Refs = { userRefId: string; catalogRefId?: string };
const foodRefs = (rows: FavoriteRow[]) => new Set(rows.filter((r) => r.kind === "food").map((r) => r.id));
const storedState = async (key: string) => { try { return foodRefs(await listFavorites()).has(key); } catch { return null; } };

export function useFoodFavorites() {
  const [starred, setStarred] = useState<Set<string> | null>(null);
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({});
  const [resolved, setResolved] = useState<Record<string, Refs>>({});
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());
  const generation = useRef(0);

  useEffect(() => {
    let live = true;
    const reload = () => {
      const h = currentAccountOrNull();
      if (!h) return;
      const run = ++generation.current;
      const fresh = () => live && run === generation.current && isCurrent(h);
      void listFavorites().then((rows) => { if (fresh()) setStarred(foodRefs(rows)); })
        .catch(() => { if (fresh()) setStarred((cur) => cur ?? new Set()); });
    };
    reload();
    window.addEventListener(FAVORITES_CHANGED_EVENT, reload);
    window.addEventListener(SYNCED_EVENT, reload);
    const offGone = onAccountGone(() => { generation.current += 1; setStarred(null); setOptimistic({}); setResolved({}); setError(null); inFlight.current.clear(); });
    const offReady = onAccountReady(reload);
    return () => { live = false; window.removeEventListener(FAVORITES_CHANGED_EVENT, reload); window.removeEventListener(SYNCED_EVENT, reload); offGone(); offReady(); };
  }, []);

  const refsOf = (food: Food): Refs | undefined => {
    if (resolved[food.id]) return resolved[food.id];
    const h = currentAccountOrNull();
    const cached = h ? readPrefRefCache(h.userId)[food.id] : undefined;
    return cached?.userRefId ? { userRefId: cached.userRefId, catalogRefId: cached.catalogRefId } : undefined;
  };
  const starredRef = (refs: Refs | undefined) => !refs || !starred ? null
    : starred.has(refs.userRefId) ? refs.userRefId : (refs.catalogRefId && starred.has(refs.catalogRefId) ? refs.catalogRefId : null);
  const isStarred = (food: Food) => (food.id in optimistic ? optimistic[food.id] : starredRef(refsOf(food)) !== null);
  const settle = (key: string, on: boolean) => {
    generation.current += 1;
    setStarred((cur) => { const next = new Set(cur ?? []); if (on) next.add(key); else next.delete(key); return next; });
  };

  async function toggle(food: Food): Promise<void> {
    if (inFlight.current.has(food.id)) return;
    const want = !isStarred(food);
    const tappedAt = new Date().toISOString(); // before the food is looked up, which can take a while
    let h;
    try { h = accountHandle(); } catch { setError("Sign in to star a food."); return; }
    inFlight.current.add(food.id);
    setOptimistic((cur) => ({ ...cur, [food.id]: want }));
    setError(null);
    let key: string | null = null;
    try {
      const refs = refsOf(food) ?? await foodRefsFor(food, h);
      if (!refs) throw new Error("food refs unavailable");
      assertCurrent(h);
      key = want ? refs.userRefId : (starredRef(refs) ?? refs.userRefId);
      setResolved((cur) => ({ ...cur, [food.id]: refs }));
      const now = await setFavorite("food", key, want, { name: food.name, catalogFoodId: food.catalogFoodId ?? null }, h, tappedAt);
      assertCurrent(h);
      if (now !== want) throw new Error("favorite did not change");
      settle(key, want);
      window.dispatchEvent(new Event(FAVORITES_CHANGED_EVENT));
    } catch {
      if (!isCurrent(h)) return;
      const stored = key === null ? null : await storedState(key);
      if (!isCurrent(h)) return;
      if (key !== null && stored !== null) settle(key, stored);
      if (stored !== want) setError(want ? `Could not star ${food.name}. Try again.` : `Could not unstar ${food.name}. Try again.`);
      else window.dispatchEvent(new Event(FAVORITES_CHANGED_EVENT));
    } finally {
      inFlight.current.delete(food.id);
      if (isCurrent(h)) setOptimistic((cur) => { const next = { ...cur }; delete next[food.id]; return next; });
    }
  }

  return { isStarred, toggle, error };
}
