// Which night is "last night", in one place: the food engine, the training card and Sleep & recovery must all name the same one.
import type { DailyHealthRow } from "@/lib/health/contract";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ManualSleep, SleepNight } from "@/lib/health/workouts";

const FORMATS = new Map<string, Intl.DateTimeFormat>();
function local(iso: string, tz: string): { date: string; hour: number } {
  let format = FORMATS.get(tz);
  if (!format) FORMATS.set(tz, format = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }));
  const at = Object.fromEntries(format.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${at.year}-${at.month}-${at.day}`, hour: Number(at.hour) };
}
type Typed = Pick<ManualSleep, "start" | "end" | "savedAt">;
const isNap = (s: Pick<Typed, "start" | "end">, tz: string) => { const [from, to] = [local(s.start, tz), local(s.end, tz)]; return from.date === to.date && from.hour >= 12; };

/** Nights typed in by hand, each under the evening before the morning it ended, whichever side of midnight it began. Saving the same
 * morning again is a correction, so the latest save speaks for it; an afternoon nap does so only when no night was typed in. */
export function typedNights<T extends Typed>(typed: readonly T[], tz: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const s of typed) {
    const evening = addDays(local(s.end, tz).date, -1); const held = out.get(evening);
    if (held) {
      const [nap, heldNap] = [isNap(s, tz), isNap(held, tz)];
      if (nap !== heldNap ? nap : Date.parse(s.savedAt) < Date.parse(held.savedAt)) continue;
    }
    out.set(evening, s);
  }
  return out;
}

type Measured = Pick<DailyHealthRow, "local_date" | "sleep_minutes" | "provenance">;
/** One evening: the day's row that measured its sleep, if any, and what was typed in for it. `minutes` is the measured figure. */
export type FiledNight<D, T> = { day: D | null; minutes: number | null; manual: T | null };
/** Measured and typed nights side by side, both under the evening before the morning they ended, so two records of one morning always meet
 * and the measured one speaks. A day's row files its sleep under the date it began, which for a bedtime past midnight is a day later. The row
 * that began in the evening wins over a later sleep that day, and a measured afternoon nap never stands in for a night. */
export function filedNights<D extends Measured, T extends Typed>(days: readonly D[], typed: readonly T[], tz: string): Map<string, FiledNight<D, T>> {
  const out = new Map<string, FiledNight<D, T>>(); const naps = new Map<string, D>();
  for (const day of days) {
    if (day.sleep_minutes === null) continue;
    const end = day.provenance.sleep_asleep?.end;
    const evening = end ? addDays(local(end, tz).date, -1) : day.local_date;
    // Only the end is kept with the row; time asleep puts the start late enough to tell an afternoon from a night.
    const nap = end !== undefined && isNap({ start: new Date(Date.parse(end) - day.sleep_minutes * 60_000).toISOString(), end }, tz);
    if (nap) naps.set(evening, day);
    else if (!out.has(evening) || day.local_date === evening) out.set(evening, { day, minutes: day.sleep_minutes, manual: null });
  }
  for (const [evening, manual] of typedNights(typed, tz)) out.set(evening, { ...(out.get(evening) ?? { day: null, minutes: null }), manual });
  for (const [evening, day] of naps) if (!out.has(evening)) out.set(evening, { day, minutes: day.sleep_minutes, manual: null });
  return out;
}

type Night = Pick<SleepNight, "date" | "minutes"> & { manual?: Pick<ManualSleep, "minutes"> | null };
export const nightMinutes = (n: { minutes: number | null; manual?: Pick<ManualSleep, "minutes"> | null } | undefined): number | null => n?.minutes ?? n?.manual?.minutes ?? null;
/** The night filed under yesterday evening, else one filed today: the order the food engine reads them in. */
export function lastNight<T extends Night>(nights: readonly T[], today: string): T | null {
  for (const date of [addDays(today, -1), today]) {
    const night = nights.find((n) => n.date === date);
    if (night && nightMinutes(night) !== null) return night;
  }
  return null;
}
