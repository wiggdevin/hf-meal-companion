"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { planRelog, runRelog, spendGoneReceipts, undoRefused, undoRelog, type RelogBatch, type RelogDeps } from "@/lib/log/relog-batch";
import { RELOG_UNDO_REFUSED } from "@/lib/log/restore-entry";
import type { LoggedFood, SlotId } from "@/lib/types";

export type RelogStart = (entries: LoggedFood[], opts: { at?: Date; slot?: SlotId; durableKey?: string }) => Promise<RelogBatch | null>;

/** Owns Today's re-log batches, durable receipt resumption, Undo/Retry, and server-refused Undo restore. */
export function useRelogBatches(onChange: () => void, deps: RelogDeps = {}) {
  const [batches, setBatches] = useState<RelogBatch[]>([]), [running, setRunning] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>()), changeRef = useRef(onChange), depsRef = useRef(deps), listRef = useRef<RelogBatch[]>([]);
  useEffect(() => { changeRef.current = onChange; depsRef.current = deps; listRef.current = batches; });

  const put = useCallback((batch: RelogBatch) => {
    const merge = (l: RelogBatch[]) => (l.some((b) => b.opId === batch.opId) ? l.map((b) => (b.opId === batch.opId ? batch : b)) : [...l, batch]);
    listRef.current = merge(listRef.current); setBatches(merge);
  }, []);
  const withLock = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | null> => {
    if (busy.current.has(key)) return null;
    busy.current.add(key); setRunning(new Set(busy.current));
    try { return await fn(); } finally { busy.current.delete(key); setRunning(new Set(busy.current)); }
  }, []);

  useEffect(() => {
    const refused = (e: Event) => {
      const { userId, entryId } = (e as CustomEvent<{ userId: string; entryId: string }>).detail;
      const fixed = listRef.current.filter((b) => b.account.userId === userId)
        .map((b) => undoRefused(b, entryId)).filter((b): b is RelogBatch => b !== null);
      fixed.forEach(put); if (fixed.length) changeRef.current();
    };
    window.addEventListener(RELOG_UNDO_REFUSED, refused);
    return () => window.removeEventListener(RELOG_UNDO_REFUSED, refused);
  }, [put]);

  const start: RelogStart = useCallback((entries, opts) =>
    withLock(`${currentAccountOrNull()?.userId ?? "none"}:${opts.durableKey ?? "relog"}`, async () => {
      const user = currentAccountOrNull()?.userId;
      const stale = new Set(listRef.current.filter((b) => opts.durableKey !== undefined && b.durableKey === opts.durableKey && b.account.userId === user && spendGoneReceipts(b)).map((b) => b.opId));
      if (stale.size > 0) {
        listRef.current = listRef.current.filter((b) => !stale.has(b.opId));
        setBatches((l) => l.filter((b) => !stale.has(b.opId)));
      }
      const planned = await planRelog(entries, opts);
      const done = await runRelog(listRef.current.find((b) => b.opId === planned.opId) ?? planned, depsRef.current);
      put(done); changeRef.current(); return done;
    }).catch(() => null), [put, withLock]);

  const act = useCallback(async (opId: string, step: "retry" | "undo") => {
    const batch = listRef.current.find((b) => b.opId === opId);
    if (!batch) return;
    await withLock(opId, async () => {
      put(step === "undo" ? await undoRelog(batch, depsRef.current) : await runRelog(batch, depsRef.current));
      changeRef.current();
    });
  }, [put, withLock]);

  return { batches, pending: running.size > 0, isRunning: (id: string) => running.has(id), start,
    retry: (id: string) => act(id, "retry"), undo: (id: string) => act(id, "undo"),
    dismiss: useCallback((id: string) => setBatches((l) => l.filter((b) => b.opId !== id)), []) };
}
