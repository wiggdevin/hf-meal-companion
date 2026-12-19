import { noul } from "@/lib/ai/jev-types";
import type { StoredDay } from "@/lib/types";
export const DAY_COMPLETENESS_THRESHOLD = 0.8;
export const DAY_INCOMPLETE_QUESTION = noul(
  "Judging only from these counts and hours, does this day's food log probably leave out a normal meal or more?",
  {
    true: "The log looks short for this point in the day, or for a whole day, and a meal or more was likely not recorded.",
    false: "The log looks plausible as a complete record of what was eaten, even if the day was light.",
  },
);
export type DayCompletenessState = {
  isToday: boolean;
  localHour: number | null;
  mealsEaten: number;
  entryCount: number;
  lastEntryHour: number | null;
};
const hourOf = (iso: string): number | null => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : at.getHours();
};
export function dayCompletenessState(
  day: StoredDay | undefined, date: string, today: string, now: Date = new Date(),
): DayCompletenessState {
  const stamps = Object.values(day?.eaten ?? {}).filter((stamp): stamp is string => Boolean(stamp));
  const hours = [...stamps, ...(day?.extras ?? []).map((extra) => extra.at)]
    .map((stamp) => (typeof stamp === "string" ? hourOf(stamp) : null))
    .filter((hour): hour is number => hour !== null);
  const isToday = date === today;
  return {
    isToday,
    localHour: isToday ? now.getHours() : null,
    mealsEaten: stamps.length,
    entryCount: Math.min(day?.extras?.length ?? 0, 100),
    lastEntryHour: hours.length > 0 ? Math.max(...hours) : null,
  };
}
export const DAY_NUDGE_TITLE = "A meal may not be logged yet.";
export const DAY_NUDGE_BODY = "Mark it fully logged anyway?";
