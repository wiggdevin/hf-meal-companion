"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { clampTilt } from "@/lib/today/water-liquid";

type Permission = "unavailable" | "prompt" | "granted" | "denied";
type OrientationGate = { requestPermission?: () => Promise<string> };

let permission: Permission | null = null, asked = false, notifiedTilt = 0;
const listeners = new Set<() => void>(), tiltListeners = new Set<() => void>();
const gate = (): OrientationGate | null => typeof window === "undefined" ? null
  : (window as unknown as { DeviceOrientationEvent?: OrientationGate }).DeviceOrientationEvent ?? null;
const snapshot = (): Permission => {
  if (permission === null) {
    const g = gate();
    permission = !g ? "unavailable" : typeof g.requestPermission === "function" ? "prompt" : "granted";
  }
  return permission;
};
const settle = (next: Permission) => { permission = next; for (const fn of listeners) fn(); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const subscribeTilt = (onTilt: () => void) => { tiltListeners.add(onTilt); return () => { tiltListeners.delete(onTilt); }; };

/** Call from a user gesture; prompts iOS once and silently stays level on denial or missing sensor. */
export function requestTiltPermission(): void {
  if (asked || snapshot() !== "prompt") return;
  asked = true;
  try {
    gate()?.requestPermission?.().then((a) => settle(a === "granted" ? "granted" : "denied"), () => settle("denied"));
  } catch { settle("denied"); }
}

/** Clamped device roll (±15°) ref for water/pond frame loops; 0 while disabled. */
export function useWaterTilt(enabled: boolean): RefObject<number> {
  const state = useSyncExternalStore(subscribe, snapshot, () => "unavailable" as Permission);
  const tilt = useRef(0);
  useEffect(() => {
    tilt.current = 0; notifiedTilt = 0;
    if (!enabled || state !== "granted") return;
    const onOrientation = (e: DeviceOrientationEvent) => {
      const next = clampTilt(e.gamma); tilt.current = next;
      if (Math.abs(next - notifiedTilt) < 1) return;
      notifiedTilt = next; for (const fn of tiltListeners) fn();
    };
    window.addEventListener("deviceorientation", onOrientation);
    return () => window.removeEventListener("deviceorientation", onOrientation);
  }, [enabled, state]);
  return tilt;
}
