// Which night is "last night", in one place: the food engine, the training card and Sleep & recovery must all name the same one.
import type { DailyHealthRow, DailySleep } from "@/lib/health/contract";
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

type Measured = Pick<DailyHealthRow, "local_date" | "sleeps">;
/** One evening: the measured sleep with the daily row it came from, if any, and what was typed in for it. `minutes` is the measured figure. */
export type FiledNight<D, T> = { day: D | null; minutes: number | null; kind: string | null; manual: T | null };
type Span = Pick<Typed, "start" | "end">;
export const sleepsOverlap = (a: Span, b: Span) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
type Slept<D> = DailySleep & { day: D };
/** The longest sleep of a morning speaks for it, and pieces hours apart are never added up. Two records of the same hours are one sleep: Oura's, else the one that started first. */
const speaksOver = <D>(a: Slept<D>, b: Slept<D>) => !sleepsOverlap(a, b) ? a.minutes > b.minutes
  : (a.kind === "oura") !== (b.kind === "oura") ? a.kind === "oura" : Date.parse(a.start) < Date.parse(b.start);
const speaker = <D>(all: readonly Slept<D>[]) => all.reduce<Slept<D> | null>((held, s) => (!held || speaksOver(s, held) ? s : held), null);
/** Measured and typed nights side by side, both under the evening before the morning they ended where the person is, so two records of one
 * morning always meet and the measured one speaks. A measured afternoon nap never stands in for a night, measured or typed; one that
 * overlaps the sleep typed in is no nap but a record of that same sleep. */
export function filedNights<D extends Measured, T extends Typed>(days: readonly D[], typed: readonly T[], tz: string): Map<string, FiledNight<D, T>> {
  const measured = new Map<string, Slept<D>[]>();
  for (const day of days) for (const s of day.sleeps ?? []) {
    const evening = addDays(local(s.end, tz).date, -1);
    measured.set(evening, [...(measured.get(evening) ?? []), { ...s, day }]);
  }
  const logged = typedNights(typed, tz); const out = new Map<string, FiledNight<D, T>>();
  for (const evening of new Set([...measured.keys(), ...logged.keys()])) {
    const manual = logged.get(evening) ?? null; const all = measured.get(evening) ?? [];
    const nights = all.filter((s) => !isNap(s, tz) || (manual && !isNap(manual, tz) && sleepsOverlap(s, manual)));
    const slept = speaker(nights.length || (manual && !isNap(manual, tz)) ? nights : all);
    out.set(evening, { day: slept?.day ?? null, minutes: slept?.minutes ?? null, kind: slept?.kind ?? null, manual });
  }
  return out;
}
/** How far around a range the rows of its nights can lie: one begun after midnight is a day on, and a row dated in another time zone one more either way. */
export const nightReach = (from: string, to: string) => ({ from: addDays(from, -1), to: addDays(to, 2) });
/** The nights of a range, one for each daily row in it, with that row's heart and readiness figures. They go with the first night the row measured, and are shown once. */
export function nightsIn<D extends Measured, T extends Typed>(days: readonly D[], typed: readonly T[], tz: string, from: string, to: string) {
  const filed = filedNights(days, typed, tz); const owner = new Map<D, string>();
  for (const [evening, { day }] of filed) if (day && evening < (owner.get(day) ?? "9999")) owner.set(day, evening);
  return days.filter((d) => d.local_date >= from && d.local_date <= to).map((d) => {
    const date = d.local_date; const night = filed.get(date) ?? { day: null, minutes: null, kind: null, manual: null };
    const body = night.day && owner.get(night.day) === date ? night.day : (owner.get(d) ?? date) === date ? d : null;
    return { date, ...night, body };
  });
}

type Night = Pick<SleepNight, "date" | "minutes"> & { manual?: Pick<ManualSleep, "minutes"> | null };
export const nightMinutes = (n: { minutes: number | null; manual?: Pick<ManualSleep, "minutes"> | null } | undefined): number | null => n?.minutes ?? n?.manual?.minutes ?? null;
/** The night that ended this morning, or none: the one the food engine reads. */
export function lastNight<T extends Night>(nights: readonly T[], today: string): T | null {
  const night = nights.find((n) => n.date === addDays(today, -1));
  return night && nightMinutes(night) !== null ? night : null;
}
