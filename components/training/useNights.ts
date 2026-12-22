"use client";
import { useEffect, useState } from "react";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { lastNight, nightMinutes } from "@/lib/health/night";
import type { SleepNight } from "@/lib/health/workouts";
import { fetchSleep } from "@/lib/health/workouts-client";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { shiftCalendarDay } from "@/lib/today/calendar";

/** Minutes slept in the night that ended on a date's morning, by the one rule Train and the food engine use; undefined until read.
 * A daily health row files that night a day earlier and never holds a typed one, so no screen reads sleep from it. Covers `date` and the days before it. */
export function useNights(date: string | null, enabled: boolean, days = 1): (morning: string) => number | null | undefined {
  const [held, setHeld] = useState<{ key: string; nights: SleepNight[] }>();
  const key = `${date}|${days}`;
  useEffect(() => {
    const owner = currentAccountOrNull();
    if (!owner || !enabled || !date) return;
    let live = true;
    // At least the week Sleep & recovery reads: one stored copy serves both offline.
    const read = () => void fetchSleep(owner, shiftCalendarDay(date, -Math.max(6, days)), date).then(({ value }) => {
      if (live && isCurrent(owner) && value) setHeld({ key, nights: value });
    }).catch(() => {});
    read(); const events = [BODY_CHANGED_EVENT, SYNCED_EVENT]; events.forEach((n) => window.addEventListener(n, read));
    return () => { live = false; events.forEach((n) => window.removeEventListener(n, read)); };
  }, [date, days, enabled, key]);
  return (morning) => enabled && held?.key === key ? nightMinutes(lastNight(held.nights, morning) ?? undefined) : undefined;
}
