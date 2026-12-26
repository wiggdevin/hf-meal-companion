// The four-week training schedule, one per account (Calendar card and Train screen). Plan-sync keeps the one on this phone and the one in the account the same.
import { currentAccountOrNull, isAccountClosing, onAccountGone, onAccountReady } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { originOf, parseMoves, PLAN_WEEKS, type WorkoutMove } from "@/lib/training/moves";

export const SCHEDULE_KEY = "training-schedule";
export const SCHEDULE_CHANGED = "jados:training";
export const SCHEDULE_WEEKS = PLAN_WEEKS;
export const SCHEDULE_LAYOUTS = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 2, 4, 6] };
export type ScheduleCount = keyof typeof SCHEDULE_LAYOUTS;
export type Schedule = { start: string; count: ScheduleCount; name: string; moves?: WorkoutMove[] };

export function parseSchedule(raw: string | null): Schedule | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v.name !== "string" || v.name.length > 60 || typeof v.start !== "string"
      || !/^\d{4}-\d\d-\d\d$/.test(v.start) || shiftCalendarDay(v.start, 0) !== v.start || ![2, 3, 4].includes(v.count)) return null;
    const { moves, ...week } = v, moved = parseMoves(moves);
    return { ...week, ...(moved.length ? { moves: moved } : {}) };
  } catch { return null; }
}

export function subscribeSchedule(refresh: () => void): () => void {
  const [ready, gone] = [onAccountReady(refresh), onAccountGone(refresh)];
  window.addEventListener(SCHEDULE_CHANGED, refresh);
  window.addEventListener("storage", refresh);
  return () => { ready(); gone(); window.removeEventListener(SCHEDULE_CHANGED, refresh); window.removeEventListener("storage", refresh); };
}

export const accountEpoch = (): number | undefined => (isAccountClosing() ? undefined : currentAccountOrNull()?.epoch);
export const storedSchedule = (): string | null => {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, SCHEDULE_KEY) : null;
};

/** The dates that the even spread of a week gives, before any move. */
export const scheduleDates = (schedule: Schedule): string[] =>
  Array.from({ length: SCHEDULE_WEEKS }, (_, w) => SCHEDULE_LAYOUTS[schedule.count].map((d) => shiftCalendarDay(schedule.start, w * 7 + d))).flat();
export function plannedOn(schedule: Schedule | null, today: string): string | null {
  const name = schedule?.name.trim();
  if (!schedule || !name) return null;
  const origin = originOf(schedule.moves, today);
  return origin !== null && scheduleDates(schedule).includes(origin) ? name : null;
}
