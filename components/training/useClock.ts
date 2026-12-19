"use client";
import { useState, useSyncExternalStore } from "react";

const monoNow = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());
const subscribe = (refresh: () => void) => {
  const timer = setInterval(refresh, 500); document.addEventListener("visibilitychange", refresh);
  return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
};
/** Re-renders only when the sampled clock number changes. */
export const useClock = (read: (now: Date) => number) => {
  const snap = () => read(new Date()); return useSyncExternalStore(subscribe, snap, snap);
};
/** Monotonic-safe elapsed seconds tracker immune to backward wall-clock jumps and DST. */
export function createElapsedTracker(): (now: Date, value: number, paused?: boolean, mono?: number) => number {
  let [lastWall, shown, anchorValue, anchorMono, wentBack] = [-Infinity, 0, 0, 0, false];
  return (now, value, paused = false, mono = monoNow()) => {
    const [wall, safe] = [now.getTime(), Math.max(0, value)];
    if (lastWall !== -Infinity && wall < lastWall) { wentBack = true; anchorValue = shown; anchorMono = mono; }
    lastWall = wall; if (!wentBack) return (shown = safe);
    const monoVal = Math.max(0, anchorValue + (paused ? 0 : Math.floor(Math.max(0, mono - anchorMono) / 1000)));
    if (paused) { anchorValue = shown; anchorMono = mono; }
    if (safe >= monoVal) { wentBack = false; return (shown = safe); }
    return (shown = Math.max(shown, monoVal));
  };
}
/** Monotonic-safe countdown tracker in ms, clamped to `[0, maxMs]`. */
export function createCountdownTracker(): (now: Date, remainingMs: number, resetKey: string, maxMs: number, mono?: number) => number {
  let lastKey = ""; let [lastWall, lastShownMs, anchorMs, anchorMono, wentBack] = [-Infinity, 0, 0, 0, false];
  return (now, remainingMs, resetKey, maxMs, mono = monoNow()) => {
    const [safeMax, wall] = [Math.max(0, maxMs), now.getTime()];
    const clamped = Math.max(0, Math.min(remainingMs, safeMax));
    if (resetKey !== lastKey) {
      lastKey = resetKey; lastWall = wall; wentBack = false; anchorMs = clamped; anchorMono = mono; return (lastShownMs = clamped);
    }
    if (lastWall !== -Infinity && wall < lastWall) { wentBack = true; anchorMs = lastShownMs; anchorMono = mono; }
    lastWall = wall; if (!wentBack) return (lastShownMs = clamped);
    const monoLeft = Math.max(0, anchorMs - Math.max(0, mono - anchorMono));
    if (remainingMs <= monoLeft) { wentBack = false; return (lastShownMs = clamped); }
    return (lastShownMs = Math.max(0, Math.min(safeMax, monoLeft)));
  };
}
export function useElapsed(read: (now: Date) => number, paused = false): number {
  const [track] = useState(createElapsedTracker); return useClock((now) => track(now, read(now), paused));
}
export function useCountdown(readMs: (now: Date) => number, resetKey: string, maxMs: number): number {
  const [track] = useState(createCountdownTracker);
  return useClock((now) => Math.ceil(track(now, readMs(now), resetKey, maxMs) / 1000));
}
