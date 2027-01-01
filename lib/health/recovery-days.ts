import type { DailyHealthRow, RecoveryMorning } from "@/lib/health/contract";
import { filedNights, nightMinutes, onlyANap } from "@/lib/health/night";
import type { ManualSleep } from "@/lib/health/workouts";
import { addDays } from "@/lib/recipes-hub/put-in-meal";

/** A ring records a pulse for each sleep under the date it began. Apple and
 * readiness observations stay on the date the provider assigned them. */
export function withRecovery(days: DailyHealthRow[], tz: string, typed: ManualSleep[] = []): DailyHealthRow[] {
  const nights = filedNights(days, typed, tz);
  return days.map((day) => {
    const evening = addDays(day.local_date, -1);
    const candidate = nights.get(evening);
    const night = candidate && !onlyANap(candidate, evening, tz) ? candidate : undefined;
    const minutes = nightMinutes(night);
    const observation = (field: "hrv_sdnn" | "resting_heart_rate", ring: number | null | undefined) => {
      if (ring != null) return { value: ring, kind: "oura" };
      const kind = day.provenance[field]?.kind;
      if (kind && kind !== "oura" && kind !== "unknown" && day[field] != null) return { value: day[field], kind };
      return { value: null, kind: null };
    };
    const hrv = observation("hrv_sdnn", night?.ring?.hrv);
    const rhr = observation("resting_heart_rate", night?.ring?.rhr);
    const morning: RecoveryMorning = {
      minutes, sleepSource: night?.kind ?? (night?.manual ? "manual" : null),
      disputed: minutes !== null && minutes >= 360 && (night?.shortest ?? minutes) < 360,
      hrv: hrv.value, hrvSource: hrv.kind, rhr: rhr.value, rhrSource: rhr.kind, inBed: night?.ring?.inBed ?? null,
    };
    return { ...day, morning };
  });
}
