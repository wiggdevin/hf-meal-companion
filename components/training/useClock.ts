"use client";

import { useState, useSyncExternalStore } from "react";

/** Twice a second, so a shown second is never skipped. */
const TICK_MS = 500;

function monoNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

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
 * Keeps elapsed session time advancing smoothly via monotonic clock deltas (`performance.now()`)
 * whenever the wall clock jumps backwards (NTP step, manual clock change, or DST anomaly), while
 * staying anchored to UTC epoch milliseconds across locks and reloads and never displaying negative
 * durations. When the session is paused during a backward jump, the monotonic delta does not accrue.
 */
export function createElapsedTracker(): (now: Date, value: number, paused?: boolean, mono?: number) => number {
  let lastWall = -Infinity;
  let shown = 0;
  let wentBack = false;
  let anchorValue = 0;
  let anchorMono = 0;
  return (now, value, paused = false, mono = monoNow()) => {
    const wall = now.getTime();
    const safeValue = Math.max(0, value);
    if (lastWall !== -Infinity && wall < lastWall) {
      if (!wentBack) {
        wentBack = true;
        anchorValue = shown;
        anchorMono = mono;
      } else {
        // Another backward jump while already tracking monotonically: preserve accrued elapsed time.
        anchorValue = shown;
        anchorMono = mono;
      }
    }
    lastWall = wall;
    if (wentBack) {
      const monoDeltaSec = paused ? 0 : Math.floor(Math.max(0, mono - anchorMono) / 1000);
      const monotonicValue = Math.max(0, anchorValue + monoDeltaSec);
      if (paused) {
        // Re-anchor while paused so unpausing later counts only active monotonic time.
        anchorValue = shown;
        anchorMono = mono;
      }
      if (safeValue >= monotonicValue) {
        wentBack = false;
        shown = safeValue;
      } else {
        shown = Math.max(shown, monotonicValue);
      }
      return shown;
    }
    shown = safeValue;
    return shown;
  };
}

/**
 * Keeps a rest countdown ticking smoothly via monotonic clock deltas (`performance.now()`) if the
 * wall clock jumps backwards, clamped to `[0, maxMs]` so it never stalls or displays negatives.
 */
export function createCountdownTracker(): (now: Date, remainingMs: number, resetKey: string, maxMs: number, mono?: number) => number {
  let lastKey = "";
  let lastWall = -Infinity;
  let lastShownMs = 0;
  let wentBack = false;
  let anchorMs = 0;
  let anchorMono = 0;
  return (now, remainingMs, resetKey, maxMs, mono = monoNow()) => {
    const safeMax = Math.max(0, maxMs);
    const clampedWall = Math.max(0, Math.min(remainingMs, safeMax));
    if (resetKey !== lastKey) {
      lastKey = resetKey;
      lastWall = now.getTime();
      lastShownMs = clampedWall;
      wentBack = false;
      anchorMs = clampedWall;
      anchorMono = mono;
      return lastShownMs;
    }
    const wall = now.getTime();
    if (lastWall !== -Infinity && wall < lastWall) {
      wentBack = true;
      anchorMs = lastShownMs;
      anchorMono = mono;
    }
    lastWall = wall;
    if (wentBack) {
      const elapsedMono = Math.max(0, mono - anchorMono);
      const monoLeft = Math.max(0, anchorMs - elapsedMono);
      // Compare against raw `remainingMs` (not clamped) so a wall clock jumped far behind
      // does not falsely look "caught up" just because it was clamped to `maxMs`.
      if (remainingMs <= monoLeft) {
        wentBack = false;
        lastShownMs = clampedWall;
      } else {
        lastShownMs = Math.max(0, Math.min(safeMax, monoLeft));
      }
      return lastShownMs;
    }
    lastShownMs = clampedWall;
    return lastShownMs;
  };
}

/** `useClock` for the elapsed time of a session, safe across backward wall-clock jumps and DST. */
export function useElapsed(read: (now: Date) => number, paused = false): number {
  const [track] = useState(createElapsedTracker);
  return useClock((now) => track(now, read(now), paused));
}

/** `useClock` for a rest countdown in whole seconds, safe across backward wall-clock jumps and DST. */
export function useCountdown(readMs: (now: Date) => number, resetKey: string, maxMs: number): number {
  const [track] = useState(createCountdownTracker);
  return useClock((now) => Math.ceil(track(now, readMs(now), resetKey, maxMs) / 1000));
}
