// The records and the weeks of one exercise, or of runs, in the words the phone shows. Pure, and only the server loads it.
import { localDateOf } from "@/lib/health/daily";
import { LB_PER_KG, type WeightUnit } from "@/lib/health/units";
import { mondayFor, shiftCalendarDay } from "@/lib/today/calendar";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { clockText, distanceText, fromMetres, lengthText, loadText, repsText, setText, toMetres } from "@/lib/training/figures";
import type { LiftedExercise } from "@/lib/training/schema";

export type LiftedSet = LiftedExercise["sets"][number];
export type Run = { metres: number | null; ms: number };
/** A finished session with what was done in it: the sets of one exercise, or one run. */
export type Day<T> = { id: string; startedAt: string; tz: string; did: T[] };
/** What a record is held in. `of` is null where one does not count for it. */
export type Measure<T> = { name: string; unit: string; of: (x: T) => number | null; /** Of two equal ones the higher is shown. */ tie?: (x: T) => number; say: (x: T, value: number) => string };
type Row = { title: string; meta: string };
export type TrainingHistory = { about: string; records: Row[]; weeks: { points: (number | null)[]; text: string } | null; days: (Row & { id: string })[] };

const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
/** With its year: a history goes back further than one. */
const dateText = (at: string, tz: string) => new Date(at).toLocaleDateString("en-US", { timeZone: tz, year: "numeric", month: "short", day: "numeric" });
const dayOf = (d: Day<unknown>) => dateText(d.startedAt, d.tz);

/** A set in the person's unit, to the tenth. One that was written down in that unit stays as it is. */
export const inUnit = (s: LiftedSet, unit: WeightUnit): LiftedSet => s.load === null || s.unit === null || s.unit === unit ? s
  : { ...s, unit, load: Math.round((unit === "kg" ? s.load / LB_PER_KG : s.load * LB_PER_KG) * 10) / 10 };
/** The Epley formula: weight × (1 + reps / 30). One rep is the weight itself. */
const oneRepMax = (load: number, reps: number) => Math.round(reps === 1 ? load : load * (1 + reps / 30));
const MAX_REPS = 10;
const onSide = (s: LiftedSet, text: string) => (s.side ? `${text}, ${s.side} side` : text);
const figures = (s: LiftedSet) => onSide(s, `${loadText(s)}, ${repsText(s.reps)}`);
/** A set without a rep, or without a word about its reps, holds no record: that is also what a failed try looks like, which a set has no mark for.
 *  Nor has it one for a warm-up, which is lighter and so beats nothing. A set with help counts for none of these. A set of one side
 *  counts, and says which side it was. */
export function liftMeasures(unit: WeightUnit): Measure<LiftedSet>[] {
  const when = (fits: (s: LiftedSet) => boolean, value: (load: number, reps: number) => number) => (s: LiftedSet) => (s.reps && fits(s) ? value(s.load ?? 0, s.reps) : null);
  const weighted = (s: LiftedSet) => !s.bodyweight && (s.load ?? 0) > 0, reps = (s: LiftedSet) => s.reps ?? 0;
  return [
    { name: "heaviest set", unit: ` ${unit}`, of: when(weighted, (load) => load), tie: reps, say: figures },
    { name: "most added weight", unit: ` ${unit}`, of: when((s) => s.bodyweight && (s.load ?? 0) > 0, (load) => load), tie: reps, say: figures },
    { name: "most reps at bodyweight", unit: " reps", of: when((s) => s.bodyweight && !s.load, (_, n) => n), say: (s) => onSide(s, repsText(s.reps)) },
    { name: "best estimated one-rep max", unit: ` ${unit}`, of: when((s) => weighted(s) && s.reps! <= MAX_REPS, oneRepMax), say: (s, v) => `about ${v} ${unit}, from ${figures(s)}` },
  ];
}
/** Metres that a pace is the average of, at least. */
const PACE_FROM = 1000;
/** Kilometres an hour. Faster beats the world record for one kilometre, so the distance or the time was typed wrong. */
const FASTEST = 27.3;
export function runMeasures(unit: DistanceUnit): Measure<Run>[] {
  const seconds = ({ metres, ms }: Run) => metres && metres >= PACE_FROM && metres * 3600 / ms <= FASTEST ? Math.round(ms / 1000 * toMetres(1, unit) / metres) : null;
  const per = unit === "km" ? "per km" : "per mile", far = (r: Run) => distanceText(r.metres, unit);
  return [
    { name: "longest run", unit: ` ${unit}`, of: (r) => (r.metres ? Number(fromMetres(r.metres, unit)) : null), say: far },
    // Fewer seconds are better, so they count below zero.
    { name: "fastest average pace", unit: ` ${per}`, of: (r) => { const s = seconds(r); return s && -s; }, say: (r, v) => `${clockText(-v)} ${per}, over ${far(r)}` },
  ];
}

/** The best of a measure. `days` come with the oldest first, and of two that are equal in all the first one holds it. */
export function best<T>(days: readonly Day<T>[], m: Measure<T>): { value: number; did: T; day: Day<T> } | null {
  let held: { value: number; did: T; day: Day<T> } | null = null;
  for (const day of days) for (const did of day.did) {
    const value = m.of(did); if (value === null) continue;
    if (!held || value > held.value || (value === held.value && m.tie && m.tie(did) > m.tie(held.did))) held = { value, did, day };
  }
  return held;
}
/** The first record that fell on this day, against the days before it. Null where none of them has anything to compare with. */
export function fallen<T>(day: Day<T>, before: readonly Day<T>[], measures: readonly Measure<T>[]): string | null {
  for (const m of measures) {
    const now = best([day], m), first = before.find((d) => best([d], m));
    if (now && first && now.value > best(before, m)!.value) return `${cap(m.say(now.did, now.value))}. Your ${m.name} since ${dayOf(first)}.`;
  }
  return null;
}

/** Half a year. */
const WEEKS = 26;
/** The best of each week, up to the last one with it, in what the last day counts in. Null while there are fewer than two such weeks. */
function weekly<T>(days: readonly Day<T>[], measures: readonly Measure<T>[]): TrainingHistory["weeks"] {
  const m = days.flatMap((d) => measures.find((x) => best([d], x)) ?? []).at(-1); if (!m) return null;
  const held = new Map<string, number>();
  for (const d of days) {
    const top = best([d], m), week = mondayFor(localDateOf(d.startedAt, d.tz));
    if (top) held.set(week, Math.max(top.value, held.get(week) ?? top.value));
  }
  const last = [...held.keys()].sort().at(-1)!, all = Array.from({ length: WEEKS }, (_, i) => shiftCalendarDay(last, 7 * (i + 1 - WEEKS)));
  const weeks = all.slice(all.findIndex((w) => held.has(w))), known = weeks.flatMap((w) => held.get(w) ?? []);
  if (known.length < 2) return null;
  const on = (week: string) => dateText(`${week}T12:00:00Z`, "UTC");
  return { points: weeks.map((w) => held.get(w) ?? null),
    text: `${cap(m.name)} of each week, ${on(weeks[0])} to ${on(last)}. Lowest ${Math.min(...known)}, highest ${Math.max(...known)}${m.unit}.` };
}
/** `days` come with the oldest first. `unread` is how many sessions could not be read. */
function tell<T>(days: readonly Day<T>[], unread: number, measures: readonly Measure<T>[], one: string, say: (did: T[]) => string): TrainingHistory {
  const records = measures.flatMap((m): Row[] => { const b = best(days, m); return b ? [{ title: cap(m.say(b.did, b.value)), meta: `${cap(m.name)}, ${dayOf(b.day)}` }] : []; });
  const lost = unread > 0 ? ` ${unread} more can't be read and ${unread === 1 ? "isn't" : "aren't"} counted.` : "";
  return { records, weeks: weekly(days, measures),
    about: (days.length === 0 ? "Nothing here yet. What you finish on Train shows once it is saved to your account."
      : `${days.length} ${one}${days.length === 1 ? "" : "s"} on Train since ${dayOf(days[0])}, saved to your account.`) + lost,
    days: days.map((d) => ({ id: d.id, title: dayOf(d), meta: say(d.did) })).reverse() };
}
export const liftHistory = (days: readonly Day<LiftedSet>[], unread: number, unit: WeightUnit) => tell(days, unread, liftMeasures(unit), "lift", (sets) => sets.map((s) => onSide(s, setText(s))).join(" · "));
export const runHistory = (days: readonly Day<Run>[], unread: number, unit: DistanceUnit) => {
  const [, pace] = runMeasures(unit);
  return tell(days, unread, runMeasures(unit), "run", ([r]) => [...(r.metres ? [distanceText(r.metres, unit)] : []), lengthText(r.ms), ...(pace.of(r) === null ? [] : [`${clockText(-pace.of(r)!)}${pace.unit}`])].join(", "));
};
