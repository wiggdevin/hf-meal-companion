"use client";
import { useEffect } from "react";

/** Keeps the screen on while `on`, and takes the lock again when the page comes back. Silent where unsupported. */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null; let wanted = true;
    const take = () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      navigator.wakeLock.request("screen").then(
        (got) => { if (wanted) lock = got; else void got.release(); }, () => { /* refused, e.g. low power */ });
    };
    take(); document.addEventListener("visibilitychange", take);
    return () => { wanted = false; document.removeEventListener("visibilitychange", take); void lock?.release().catch(() => undefined); };
  }, [on]);
}
