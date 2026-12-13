/**
 * The training week a person keeps on this phone (JADOS): which dates of four weeks are training
 * days, under one name. It is only a calendar. The calendar card (components/jados/Training.tsx)
 * writes it; the start area of Train (components/training/TrainingArea.tsx) reads it, so a planned day
 * starts with one tap.
 */
import { currentAccountOrNull, isAccountClosing, onAccountGone, onAccountReady } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";

export const SCHEDULE_KEY = "training-schedule";
export const SCHEDULE_CHANGED = "jados:training";
export const SCHEDULE_WEEKS = 4;
export const SCHEDULE_LAYOUTS = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 2, 4, 6] };
export type ScheduleCount = keyof typeof SCHEDULE_LAYOUTS;
export type Schedule = { start: string; count: ScheduleCount; name: string };

export function parseSchedule(raw: string | null): Schedule | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value.name !== "string" || value.name.length > 60 ||
      typeof value.start !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value.start)
      || shiftCalendarDay(value.start, 0) !== value.start || ![2, 3, 4].includes(value.count)) return null;
    return value;
  } catch { return null; }
}

export function subscribeSchedule(refresh: () => void): () => void {
  const ready = onAccountReady(refresh);
  const gone = onAccountGone(refresh);
  window.addEventListener(SCHEDULE_CHANGED, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    ready(); gone();
    window.removeEventListener(SCHEDULE_CHANGED, refresh);
    window.removeEventListener("storage", refresh);
  };
}

/** The signed-in account this device is bound to, as a snapshot; undefined while there is none. */
export function accountEpoch(): number | undefined {
  return isAccountClosing() ? undefined : currentAccountOrNull()?.epoch;
}

export function storedSchedule(): string | null {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, SCHEDULE_KEY) : null;
}

/** The plan's name when `today` is one of its training dates, else null. */
export function plannedOn(schedule: Schedule | null, today: string): string | null {
  const name = schedule?.name.trim();
  if (!schedule || !name) return null;
  const dates = Array.from({ length: SCHEDULE_WEEKS }, (_, week) => SCHEDULE_LAYOUTS[schedule.count]
    .map((day) => shiftCalendarDay(schedule.start, week * 7 + day))).flat();
  return dates.includes(today) ? name : null;
}
