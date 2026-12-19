/** Resolves a logged entry's meal occasion from override, day clock, schedule, or timestamp. Pure. */
import { clockLabel, occasionAt, type Occasion, type OccasionOverrides } from "@/lib/meals/occasion";
import { resolveSlotTimes } from "@/lib/plan";
import type { Settings, SlotId } from "@/lib/types";

type LogOccasionSource = "slot_clock" | "override" | "user";
export type MealSchedule = {
  slotTimes: Readonly<Partial<Record<string, string>>>; shiftMinutes: number;
  mealsPerDay: number | null; trainingKcal: number | null; overrides?: OccasionOverrides;
};
export type LoggedEntry = { slot: string; dayTime?: string | null; eatenAt?: string | null; tz?: string | null };

const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function scheduledClock(schedule: MealSchedule, slot: string): string | null {
  try {
    const settings = {
      slotTimes: schedule.slotTimes as Settings["slotTimes"], shiftMinutes: schedule.shiftMinutes,
      mealsPerDay: schedule.mealsPerDay,
      activeTargetProfile: schedule.trainingKcal === null ? null
        : { training: { kcal: schedule.trainingKcal } } as unknown as Settings["activeTargetProfile"],
    };
    return resolveSlotTimes("rest", settings).find((r) => r.slot === (slot as SlotId))?.time ?? null;
  } catch { return null; }
}

export function eatenClock(eatenAt: string | null | undefined, tz: string | null | undefined): string | null {
  if (!eatenAt) return null;
  const instant = new Date(eatenAt);
  if (Number.isNaN(instant.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz || "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(instant);
    const hour = parts.find((p) => p.type === "hour")?.value;
    const minute = parts.find((p) => p.type === "minute")?.value;
    // Some runtimes emit midnight as "24" even under h23.
    return hour && minute ? clockLabel(`${hour === "24" ? "00" : hour}:${minute}`) : null;
  } catch { return null; }
}

export function entryOccasion(entry: LoggedEntry, schedule: MealSchedule): { occasion: Occasion; source: LogOccasionSource } {
  const chosen = schedule.overrides?.[entry.slot];
  if (chosen) return { occasion: chosen, source: "override" };
  const dayTime = entry.dayTime && CLOCK_TIME.test(entry.dayTime) ? entry.dayTime : null;
  return { occasion: occasionAt(dayTime ?? scheduledClock(schedule, entry.slot) ?? eatenClock(entry.eatenAt, entry.tz)), source: "slot_clock" };
}
