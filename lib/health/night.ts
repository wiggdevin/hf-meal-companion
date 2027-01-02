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
type Span = Pick<Typed, "start" | "end">;
const overlap = (a: Span, b: Span) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
const spanMinutes = (s: Span) => Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60_000);
/** Begun after noon and over the same day: a nap if short, a day or evening sleep if not. */
const daytime = (s: Span, tz: string) => { const [from, to] = [local(s.start, tz), local(s.end, tz)]; return from.date === to.date && from.hour >= 12; };
/** Asleep this long, a sleep is a main sleep at any hour, measured or typed. */
const NAP_UNDER_MIN = 180;
/** From falling asleep to waking in less than this, it is a doze: never the whole of a night. Minutes asleep do not say that: a broken night can hold very few. */
const DOZE_UNDER_MIN = 60;
/** A sleep that ended before midnight is the start of that evening's night, for the evidence against a cut: any begun from 8 pm,
 * and from 5 pm one that ran 3 h or more from falling asleep to waking, however little of it was slept and however many records it was split into. */
const [NIGHT_FROM_HOUR, EARLY_NIGHT_FROM_HOUR] = [20, 17];
/** Records an hour or less apart are one stretch of sleep: a short waking, or one device taking over from another. */
const SAME_STRETCH_MIN = 61;
/** Records in runs: each begins less than `gap` minutes after everything before it in its run had ended. At 0, those that overlap. */
function runs<S extends Span>(all: readonly S[], gap: number): S[][] {
  const out: S[][] = []; let to = -Infinity;
  for (const s of [...all].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    if (Date.parse(s.start) - to < gap * 60_000) out[out.length - 1].push(s); else out.push([s]);
    to = Math.max(to, Date.parse(s.end));
  }
  return out;
}
/** How long the stretch each record belongs to ran, first falling asleep to last waking. */
const stretches = <S extends Span>(all: readonly S[]): Map<S, number> => new Map(runs(all, SAME_STRETCH_MIN).flatMap((run) => {
  const ran = Math.round((Math.max(...run.map((s) => Date.parse(s.end))) - Date.parse(run[0].start)) / 60_000);
  return run.map((s): [S, number] => [s, ran]);
}));
const isNap = (s: Span, minutes: number, tz: string) => minutes < NAP_UNDER_MIN && daytime(s, tz);
/** The sleep that speaks for this evening is a nap: no night was recorded. */
export const onlyANap = (n: FiledNight<Measured, Typed>, evening: string, tz: string): boolean => {
  const spoken = n.day ? (n.day.sleeps ?? []).find((s) => s.minutes === n.minutes && eveningOf(s, tz) === evening) : n.manual;
  return !!spoken && isNap(spoken, n.minutes ?? spanMinutes(spoken), tz);
};
const eveningOf = (s: Span, tz: string) => addDays(local(s.end, tz).date, -1);
/** A later save replaces an earlier one only when it is of the same morning and covers at least half of it; hours that merely touch are another sleep. */
const corrects = (later: Typed, s: Typed, tz: string) => Date.parse(later.savedAt) > Date.parse(s.savedAt) && eveningOf(later, tz) === eveningOf(s, tz)
  && (Math.min(Date.parse(later.end), Date.parse(s.end)) - Math.max(Date.parse(later.start), Date.parse(s.start))) * 2 >= Date.parse(s.end) - Date.parse(s.start);

/** Nights typed in by hand, each under the evening before the morning it ended, whichever side of midnight it began. Saving the same
 * morning again is a correction, so the latest save speaks for it; an afternoon nap does so only when no night was typed in. */
export function typedNights<T extends Typed>(typed: readonly T[], tz: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const s of typed) {
    const evening = eveningOf(s, tz); const held = out.get(evening);
    if (held) {
      const [nap, heldNap] = [isNap(s, spanMinutes(s), tz), isNap(held, spanMinutes(held), tz)];
      if (nap !== heldNap ? nap : Date.parse(s.savedAt) < Date.parse(held.savedAt)) continue;
    }
    out.set(evening, s);
  }
  return out;
}

type Measured = Pick<DailyHealthRow, "local_date" | "sleeps">;
/** One evening: the measured sleep with the daily row it came from, if any, and what was typed in for it. `minutes` is the measured figure.
 * `shortest` is the least any record of that night says, spoken for or not: food is never cut while it is short. */
export type FiledNight<D, T> = { day: D | null; minutes: number | null; kind: string | null; manual: T | null; shortest: number | null; ring?: DailySleep["ring"] };
type Slept<D> = DailySleep & { day: D };
/** The one measured sleep that speaks for a morning. Records that overlap are one sleep: Oura's, else the one on the earlier row, else the longest.
 * Of sleeps hours apart the longest speaks; they are never added up. */
function speaker<D extends Measured>(all: readonly Slept<D>[]): Slept<D> | null {
  const kept: Slept<D>[] = [];
  for (const s of [...all].sort((a, b) => Number(b.kind === "oura") - Number(a.kind === "oura") || Number(!!b.ring) - Number(!!a.ring) || a.day.local_date.localeCompare(b.day.local_date) || b.minutes - a.minutes))
    if (!kept.some((k) => overlap(k, s))) kept.push(s);
  return kept.reduce<Slept<D> | null>((held, s) => (!held || s.minutes > held.minutes ? s : held), null);
}
/** Those that ran through the night, once one of them is a main sleep: a sleep begun later that day then neither stands in for them nor contradicts them. */
function throughNight<S extends Span & { minutes: number }>(all: readonly S[], tz: string): S[] | null {
  const kept = all.filter((s) => !daytime(s, tz));
  return kept.some((s) => s.minutes >= NAP_UNDER_MIN) ? kept : null;
}
/** Measured and typed nights side by side, both under the evening before the morning they ended where the person is, so two records of one
 * morning always meet and the measured one speaks. A measured nap (under 3 h, at any hour) never stands in for a night, measured or typed; one that
 * overlaps the sleep typed in is no nap but a record of that same sleep. A sleep that ran through the night (3 h or more) speaks before one begun later that day. */
export function filedNights<D extends Measured, T extends Typed>(days: readonly D[], typed: readonly T[], tz: string): Map<string, FiledNight<D, T>> {
  const measured = new Map<string, Slept<D>[]>(); const every = days.flatMap((day) => (day.sleeps ?? []).map((s) => ({ ...s, day })));
  for (const s of every) measured.set(eveningOf(s, tz), [...(measured.get(eveningOf(s, tz)) ?? []), s]);
  const said = [...every, ...typed.filter((s) => !typed.some((o) => corrects(o, s, tz))).map((s) => ({ ...s, minutes: spanMinutes(s) }))];
  const ran = stretches(said); const logged = typedNights(typed, tz); const out = new Map<string, FiledNight<D, T>>();
  for (const evening of new Set([...measured.keys(), ...logged.keys()])) {
    const manual = logged.get(evening) ?? null; const all = measured.get(evening) ?? [];
    const night = manual && !isNap(manual, spanMinutes(manual), tz) ? manual : null;
    const nights = all.filter((s) => s.minutes >= NAP_UNDER_MIN || (night ? overlap(s, night) : !daytime(s, tz)));
    const main = throughNight(nights, tz) ?? nights;
    const slept = speaker(main.length || night ? main : all); const spoken = slept ?? manual;
    // Every record of the night counts against a cut, measured or typed, whichever side of midnight it ended, unless it is plainly not that night's
    // sleep: a lone doze, or a sleep begun after noon the next day when a main sleep came before it. A record of the very hours that speak always counts.
    // The list is of what is left out, so a case nobody thought of keeps the food as planned.
    const begun = (s: Span) => local(s.start, tz);
    const ended = said.filter((s) => eveningOf(s, tz) === evening || (begun(s).date === evening && begun(s).hour >= (ran.get(s)! >= NAP_UNDER_MIN ? EARLY_NIGHT_FROM_HOUR : NIGHT_FROM_HOUR)));
    const nextDay = (s: Span) => begun(s).date > evening && daytime(s, tz); const slept3h = ended.some((s) => s.minutes >= NAP_UNDER_MIN && !nextDay(s));
    const [dozes, sleeps] = [true, false].map((doze) => ended.filter((s) => spanMinutes(s) < DOZE_UNDER_MIN === doze && !(slept3h && nextDay(s))));
    // Two dozes apart are what a broken night leaves behind, so all of them are one record of it. Records of the same doze are one doze, at its least.
    const broken = dozes.some((a) => dozes.some((b) => Date.parse(a.end) <= Date.parse(b.start))) ? [runs(dozes, 0).reduce((sum, same) => sum + Math.min(...same.map((s) => s.minutes)), 0)] : [];
    const least = [...broken, ...[...sleeps, ...said.filter((s) => spoken && overlap(s, spoken))].map((s) => s.minutes)];
    out.set(evening, { day: slept?.day ?? null, minutes: slept?.minutes ?? null, kind: slept?.kind ?? null, manual, ...(slept?.ring ? { ring: slept.ring } : {}),
      shortest: spoken === null ? null : Math.min(slept?.minutes ?? spanMinutes(spoken), ...least) });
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
    const date = d.local_date; const night = filed.get(date) ?? { day: null, minutes: null, kind: null, manual: null, shortest: null };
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
