"use client";

import { useEffect, useRef, useState } from "react";
import { completionFor, type DayCompletionStatus } from "@/lib/today/calendar";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import type { TodayLive } from "@/lib/today/resolve-inputs";
import type { Store } from "@/lib/types";

const CHUNK_BUDGET_MS = 8;

/** Incrementally resolves calendar-strip day statuses in 8 ms macrotask chunks without blocking render. */
export function useStripStatuses(store: Store, live: TodayLive | undefined, today: string,
  dates: readonly string[]): ReadonlyMap<string, DayCompletionStatus> {
  const [statuses, setStatuses] = useState<ReadonlyMap<string, DayCompletionStatus>>(() => new Map());
  const generation = useRef(0);
  useEffect(() => {
    const mine = ++generation.current, queue = dates.filter((d) => d <= today);
    let index = 0, timer: ReturnType<typeof setTimeout> | null = null;
    const runChunk = () => {
      if (mine !== generation.current) return;
      const start = performance.now(), updates: [string, DayCompletionStatus][] = [];
      while (index < queue.length && performance.now() - start < CHUNK_BUDGET_MS) {
        const d = queue[index++];
        updates.push([d, completionFor(resolveStripDay(store, d, live), today, store.days[d])]);
      }
      if (updates.length) setStatuses((prev) => new Map([...prev, ...updates]));
      timer = index < queue.length ? setTimeout(runChunk, 0) : null;
    };
    if (queue.length) timer = setTimeout(runChunk, 0);
    return () => { generation.current = mine + 1; if (timer) clearTimeout(timer); };
  }, [store, live, today, dates]);
  return statuses;
}
