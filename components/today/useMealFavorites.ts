"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MealFavorite } from "@/components/MealFavoriteHeart";
import type { ActionFeedbackNotice } from "@/components/ui/ActionFeedback";
import { AccountChanged } from "@/lib/device/account";
import { favoriteMealFor, removeFavoriteMeal, saveFavoriteMeal, undoSaveFavoriteMeal, type FavoriteMealSource }
  from "@/lib/favorite-meals-client";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { ResolvedSlot } from "@/lib/types";

type Feedback = { notify: (notice: ActionFeedbackNotice) => void };
const sourceOf = (date: string, slot: ResolvedSlot): FavoriteMealSource => ({ date, slotId: slot.slot, mealId: slot.meal?.id ?? null });
const keyOf = (s: FavoriteMealSource) => `${s.date}|${s.slotId}|${s.mealId ?? ""}`;

/** Tracks and toggles saved favorite meal hearts per date/slot/meal plate across syncs. */
export function useMealFavorites({ eligible, feedback }: { eligible: ReadonlySet<string> | null; feedback: Feedback }) {
  const [saved, setSaved] = useState<Record<string, string | null>>({});
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Map<string, FavoriteMealSource>()), reading = useRef(new Map<string, { token: symbol; at: number }>());
  const writing = useRef(new Set<string>()), epoch = useRef(0), readAt = useRef(new Map<string, number>());
  const failures = useRef(new Map<string, number>()), retries = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const mounted = useRef(true), [, setSyncs] = useState(0);

  useEffect(() => {
    const onSynced = () => { epoch.current += 1; failures.current.clear(); setSyncs((v) => v + 1); };
    const timers = retries.current; mounted.current = true;
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => {
      mounted.current = false; window.removeEventListener(SYNCED_EVENT, onSynced);
      timers.forEach(clearTimeout); timers.clear();
    };
  }, []);

  useEffect(() => {
    for (const [key, source] of asked.current) {
      if (readAt.current.get(key) === epoch.current || reading.current.get(key)?.at === epoch.current) continue;
      const token = Symbol(key), at = epoch.current; reading.current.set(key, { token, at });
      void favoriteMealFor(source).then((id) => ({ ok: true as const, id }), () => ({ ok: false as const }))
        .then((read) => {
          if (reading.current.get(key)?.token === token) reading.current.delete(key);
          if (!mounted.current || at !== epoch.current) return;
          if (read.ok) { readAt.current.set(key, at); failures.current.delete(key); setSaved((v) => ({ ...v, [key]: read.id })); return; }
          const tries = (failures.current.get(key) ?? 0) + 1; failures.current.set(key, tries);
          if (tries > 3) { readAt.current.set(key, at); return; }
          clearTimeout(retries.current.get(key));
          retries.current.set(key, setTimeout(() => { retries.current.delete(key); if (mounted.current) setSyncs((v) => v + 1); }, 1000 * 2 ** (tries - 1)));
        });
    }
    asked.current.clear();
  });

  const runWrite = useCallback(async (key: string, fn: () => Promise<void>) => {
    writing.current.add(key); setPending((v) => new Set(v).add(key));
    try { await fn(); } catch (error) { if (!(error instanceof AccountChanged)) throw error; }
    finally { writing.current.delete(key); setPending((v) => { const n = new Set(v); n.delete(key); return n; }); }
  }, []);
  const clearIf = (key: string, id: string) => setSaved((v) => (v[key] === id ? { ...v, [key]: null } : v));

  const save = useCallback((slot: ResolvedSlot, source: FavoriteMealSource, withUndo: boolean) => {
    const key = keyOf(source), name = slot.meal?.name ?? slot.label;
    return runWrite(key, async () => {
      const res = await saveFavoriteMeal({ name, components: slot.components, source }, { eligible: eligible ?? undefined });
      if (!res.ok) { feedback.notify({ tone: "error", message: res.message }); return; }
      readAt.current.set(key, epoch.current); setSaved((v) => ({ ...v, [key]: res.id }));
      if (!withUndo) return;
      const skipped = res.skipped.length > 0 ? ` Not favored yet: ${res.skipped.join(", ")}.` : "";
      feedback.notify({ tone: "success", message: `${name} saved to favorite meals.${skipped}`,
        action: { label: "Undo", action: () => {
          if (writing.current.has(key)) return;
          void runWrite(key, async () => {
            const undone = await undoSaveFavoriteMeal(res.id, res.newlyFavored);
            if (!undone.ok) feedback.notify({ tone: "error", message: undone.message }); else clearIf(key, res.id);
          });
        } } });
    });
  }, [eligible, feedback, runWrite]);

  const remove = useCallback((slot: ResolvedSlot, source: FavoriteMealSource, id: string) => {
    const key = keyOf(source), name = slot.meal?.name ?? slot.label;
    return runWrite(key, async () => {
      const res = await removeFavoriteMeal(id);
      if (!res.ok) { feedback.notify({ tone: "error", message: res.message }); return; }
      clearIf(key, id);
      feedback.notify({ tone: "success", message: `${name} removed from favorite meals. Your Favored foods are unchanged.`,
        action: { label: "Undo", action: () => { if (!writing.current.has(key)) void save(slot, source, false); } } });
    });
  }, [feedback, runWrite, save]);

  const favoriteFor = (slot: ResolvedSlot, date: string): MealFavorite | undefined => {
    if (slot.meal === null) return undefined;
    const source = sourceOf(date, slot), key = keyOf(source);
    if (readAt.current.get(key) !== epoch.current) asked.current.set(key, source);
    if (!(key in saved)) return undefined;
    const id = saved[key];
    return { on: id !== null, pending: pending.has(key),
      onToggle: () => { if (!writing.current.has(key)) void (id ? remove(slot, source, id) : save(slot, source, true)); } };
  };
  return { favoriteFor };
}
