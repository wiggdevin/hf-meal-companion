"use client";
import { useEffect, useState } from "react";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { lastNight, nightMinutes } from "@/lib/health/night";
import type { SleepNight } from "@/lib/health/workouts";
import { fetchSleepWeek } from "@/lib/health/workouts-client";
import { SYNCED_EVENT } from "@/lib/sync/client";

/** Minutes slept in the night that ended on a date's morning, by the one rule Train and the food engine use; undefined until read.
 * A daily health row files that night a day earlier and never holds a typed one, so no screen reads sleep from it. Covers `date` and the six days before it. */
export function useNights(date: string | null, enabled: boolean): (morning: string) => number | null | undefined {
  const [held, setHeld] = useState<{ date: string; nights: SleepNight[] }>();
  useEffect(() => {
    const owner = currentAccountOrNull();
    if (!owner || !enabled || !date) return;
    let latest = 0; // An answer that comes back after a later question is dropped: it can be from before a night was saved.
    const read = () => {
      const mine = ++latest;
      // A refresh that fails leaves no figure: the one on screen can be from before the night was saved.
      void fetchSleepWeek(owner, date).then(({ value }) => value, () => null).then((nights) => { if (mine === latest && isCurrent(owner)) setHeld(nights ? { date, nights } : undefined); });
    };
    read(); const events = [BODY_CHANGED_EVENT, SYNCED_EVENT]; events.forEach((n) => window.addEventListener(n, read));
    return () => { latest = -1; events.forEach((n) => window.removeEventListener(n, read)); };
  }, [date, enabled]);
  return (morning) => enabled && held?.date === date ? nightMinutes(lastNight(held.nights, morning) ?? undefined) : undefined;
}
