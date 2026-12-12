"use client";

import { useEffect, useState } from "react";

/**
 * "pending" while the first request is out, "on" while the lock holds, "off" when a request failed
 * or a held lock was released (the page went out of view, battery saver), and "unsupported" where
 * the browser has no wake lock.
 */
export type WakeLockState = "pending" | "on" | "off" | "unsupported";

/**
 * Keeps the screen on while the calling view is mounted (Shop mode, Cook mode). It takes the lock
 * again when the page comes back into view, one request at a time and one lock at most.
 */
export function useWakeLock(): WakeLockState {
  const [state, setState] = useState<WakeLockState>(() =>
    typeof navigator !== "undefined" && "wakeLock" in navigator ? "pending" : "unsupported");
  useEffect(() => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let live = true;
    let sentinel: WakeLockSentinel | null = null;
    let requesting = false;
    const take = async () => {
      if (document.visibilityState !== "visible" || requesting || (sentinel && !sentinel.released)) return;
      requesting = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (!live) { void next.release(); return; }
        sentinel = next;
        setState("on");
        next.addEventListener("release", () => { if (live && sentinel === next) setState("off"); });
      } catch { if (live) setState("off"); }
      finally { requesting = false; }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void take(); };
    void take();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);
  return state;
}
