"use client";

import { useEffect, useState } from "react";

export type WakeLockState = "on" | "off" | "unsupported";

/**
 * Keeps the screen on while the calling view is mounted (Shop mode, Cook mode). It takes the lock
 * again when the page comes back into view; "unsupported" lets the view say the screen may lock.
 */
export function useWakeLock(): WakeLockState {
  const [state, setState] = useState<WakeLockState>(() =>
    typeof navigator !== "undefined" && "wakeLock" in navigator ? "off" : "unsupported");
  useEffect(() => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let live = true;
    let sentinel: WakeLockSentinel | null = null;
    const take = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (!live) { void next.release(); return; }
        sentinel = next;
        setState("on");
        next.addEventListener("release", () => { if (live) setState("off"); });
      } catch { if (live) setState("off"); }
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
