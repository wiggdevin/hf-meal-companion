"use client";

import { useState, useSyncExternalStore } from "react";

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

/**
 * Lets a number that grows with time stand still, instead of fall, once the clock was set back. The
 * time source stays the wall clock: `performance.now` can stop while a phone is locked. This is the limit
 * of it: until the number has caught up it stands still, and after a reload, or for what is
 * stored in that time, the new clock is taken as it is. Nothing here finds out the true time.
 */
function neverBack(): (now: Date, value: number) => number {
  let last = 0;
  let shown = 0;
  let wentBack = false;
  return (now, value) => {
    wentBack ||= now.getTime() < last;
    last = now.getTime();
    // Without a clock change a smaller number is a real one, like a start that was corrected elsewhere.
    if (value >= shown) wentBack = false;
    if (!wentBack) shown = value;
    return shown;
  };
}

/** `useClock` for the elapsed time of a session. */
export function useElapsed(read: (now: Date) => number): number {
  const [steady] = useState(neverBack);
  return useClock((now) => steady(now, read(now)));
}
