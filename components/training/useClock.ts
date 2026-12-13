"use client";

import { useSyncExternalStore } from "react";

/** Twice a second, so a shown second is never skipped. */
const TICK_MS = 500;

function subscribe(refresh: () => void): () => void {
  const timer = setInterval(refresh, TICK_MS);
  // A locked phone stops the timer. The screen is right again before its first tick.
  document.addEventListener("visibilitychange", refresh);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
  };
}

/**
 * A number read from the clock and from stored times at every render. Nothing is counted here, so
 * a lock, a reload or a slow phone cannot make it drift. It renders again only when the number changes.
 */
export function useClock(read: (now: Date) => number): number {
  const snapshot = () => read(new Date());
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
