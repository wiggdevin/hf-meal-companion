"use client";
import { useEffect, useState } from "react";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { cachedRead } from "@/lib/health/cached-read";
import type { Workout } from "@/lib/health/workouts";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { shiftCalendarDay } from "@/lib/today/calendar";

/** Six weeks: a program of four, and the one before it. */
const DAYS = 42;
type Held = { workouts: readonly Workout[]; /** The day it was read on, and the first date it covers. Null for a stored copy, which can lack the last days. */ live: { on: string; from: string } | null };
/** The workout log of the last weeks for Train. `logFrom` is the first date whose workouts are all known, null while they are not. */
export function useWorkoutLog(h: AccountHandle, today: string): { workouts: readonly Workout[] | null; logFrom: string | null } {
  const [held, setHeld] = useState<Held | null>(null);
  useEffect(() => {
    const from = shiftCalendarDay(today, 1 - DAYS); let live = true, asked = 0, shown = 0;
    const read = () => {
      const mine = ++asked; // One key for every day: an older copy is true as well, and all there is without a connection.
      void cachedRead<{ workouts: Workout[] }>(h, "training_workouts", "log", `/api/health/workouts?from=${from}&to=${today}`).then(({ value, offline }) => {
        if (!live || !isCurrent(h) || mine < shown) return;
        if (offline) { if (value) setHeld((before) => before ?? { workouts: value.workouts, live: null }); return; }
        shown = mine; setHeld({ workouts: value?.workouts ?? [], live: { on: today, from } });
      }).catch(() => undefined); // What was read before stands.
    };
    read(); const events = [SYNCED_EVENT, BODY_CHANGED_EVENT]; events.forEach((n) => window.addEventListener(n, read));
    return () => { live = false; events.forEach((n) => window.removeEventListener(n, read)); };
  }, [h, today]);
  return { workouts: held?.workouts ?? null, logFrom: held?.live?.on === today ? held.live.from : null };
}
