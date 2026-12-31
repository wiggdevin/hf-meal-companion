/** Local calendar math (noon anchors avoid DST drift) and day-completion labels. Pure. */
import { slotHasOwnLog } from "@/lib/plan/eaten-estimate";
import type { ResolvedDay, StoredDay } from "@/lib/types";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export type DayCompletionStatus = "unplanned" | "not due yet" | "missed" | "all done" | "partially done";

export function shiftCalendarDay(date: string, offset: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(y, m - 1, d, 12);
  next.setDate(next.getDate() + offset);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
}

export const weekdayIndex = (date: string) => (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
export const mondayFor = (date: string) => shiftCalendarDay(date, -weekdayIndex(date));

export function weekCaption(monday: string): string {
  const sunday = shiftCalendarDay(monday, 6);
  const month = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
  return monday.slice(0, 7) === sunday.slice(0, 7) ? month(monday) : `${month(monday)} – ${month(sunday)}`;
}

/** An empty place still asks for a meal, unless a log is filed under it, the person cleared it or marked the day fully logged. */
const hasOpenPlace = (day: ResolvedDay, stored: StoredDay | undefined) => !stored?.dayCompleteAt && day.slots.some((s) =>
  s.slot.startsWith("meal-") && s.meal === null && !stored?.itemOverrides?.[s.slot]?.cleared && !slotHasOwnLog(day, s.slot));

/** The one rule for the day strip and the Week grid. `stored` is the saved day: a resolved place does not say that it was cleared. */
export function completionFor(day: ResolvedDay, today: string, stored: StoredDay | undefined): DayCompletionStatus {
  if (day.date > today) return "not due yet";
  // Keep optional historical hot-chocolate slot from blocking a completed day.
  const meals = day.slots.filter((s) => s.slot !== "hot-chocolate" && s.meal !== null);
  if (!meals.length) return day.extras.length > 0 ? "partially done" : "unplanned";
  const eaten = meals.filter((s) => s.eaten).length;
  if (eaten === 0) return day.date === today ? "not due yet" : "missed";
  return eaten === meals.length && !hasOpenPlace(day, stored) ? "all done" : "partially done";
}

export function dayHeading(date: string, today: string): { title: string; subtitle: string; short: string } {
  const weekday = WEEKDAYS[weekdayIndex(date)];
  const day = Number(date.slice(-2));
  const month = MONTHS[Number(date.slice(5, 7)) - 1];
  const year = date.slice(0, 4) === today.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`;
  const offset = Math.round((Date.parse(`${date}T12:00:00`) - Date.parse(`${today}T12:00:00`)) / 86_400_000);
  const title = date === today ? "Today" : offset === -1 ? "Yesterday" : offset === 1 ? "Tomorrow" : weekday;
  const named = title !== weekday;
  return {
    title,
    subtitle: `${named ? `${weekday} ` : ""}${day} ${month}${year}`,
    short: `${named ? `${weekday.slice(0, 3)} ` : ""}${day} ${month.slice(0, 3)}${year}`,
  };
}
