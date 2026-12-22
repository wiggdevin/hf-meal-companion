// Pure words and figures that join today's training, food and sleep. Reads only: it never sets a target, and short sleep never lowers food.
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import { localDateOf } from "@/lib/health/daily";
import type { ManualSleep, SleepNight } from "@/lib/health/workouts";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { shiftCalendarDay } from "@/lib/today/calendar";
import type { NextMeal } from "@/lib/today/board";
import { loadText, repsText } from "@/lib/training/figures";
import { routineNameForDay, type ProgramDoc } from "@/lib/training/program-builder";
import type { SessionKind, TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, exerciseKey, isRefusedSession, liveSets } from "@/lib/training/shared";
import type { DayType, Macros, ResolvedDay } from "@/lib/types";

/** Under six hours counts as a short night, as in the food engine. */
export const SHORT_NIGHT_MIN = 360;
/** Room to change and cool down around a session, on top of its own length. */
const AROUND_MIN = 15;
/** Past this a meal is a question of logging, not of eating before a session. */
const LATE_MIN = 120;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** `saved` is the name its saved routine starts under; `exercises` is what the plan asks for, when it says. */
export type PlannedWorkout = { name: string; kind: "lift" | "run"; minutes: number | null; saved?: string; exercises?: readonly string[] };
/** `minutes` is not rounded; `exercises` are those with a completed set, unknown for a session only the account holds. */
export type FinishedWorkout = { id: string; kind: SessionKind; name: string | null; minutes: number | null; endedAt: string; exercises?: readonly string[] };
export type TodaysWorkout = { planned: PlannedWorkout | null; done: FinishedWorkout[]; met: boolean };

const programDay = (doc: ProgramDoc, date: string): PlannedWorkout | null => {
  if (date < doc.schedule.start || date >= shiftCalendarDay(doc.schedule.start, doc.weeks * 7)) return null;
  const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const day = doc.days.find((d) => d.weekday === weekday);
  return day ? { name: day.name, kind: day.kind, minutes: day.minutes, saved: routineNameForDay(doc.name, day.name), exercises: day.exercises } : null;
};
/** What the plan holds on that very date, never the next session standing in for it. */
export function workoutOn(program: ProgramDoc | null, planned: string | null, date: string): PlannedWorkout | null {
  if (program) return programDay(program, date);
  return planned === null ? null : { name: planned, kind: "lift", minutes: null };
}
export function workoutAfter(program: ProgramDoc | null, date: string): { name: string; when: string } | null {
  if (!program) return null;
  for (let n = 1; n <= 7; n++) {
    const next = shiftCalendarDay(date, n); const day = programDay(program, next);
    if (day) return { name: day.name, when: n === 1 ? "tomorrow" : `${n === 7 ? "next" : "on"} ${WEEKDAYS[new Date(`${next}T12:00:00Z`).getUTCDay()]}` };
  }
  return null;
}

/** The date a session belongs to is the day it began, where it began: a lift that runs past midnight is still that evening's lift. */
export function finishedOn(date: string, sessions: readonly LocalTrainingSession[], recent: readonly TrainingSummary[]): FinishedWorkout[] {
  const out = new Map<string, FinishedWorkout>();
  const on = (s: { startedAt: string; tz: string }) => localDateOf(s.startedAt, s.tz) === date;
  const local = new Set<string>();
  for (const held of sessions) {
    if (isRefusedSession(held)) continue; // The account's own row, if there is one, speaks for it.
    const s = held.session; local.add(s.id);
    if (s.status !== "finished" || s.endedAt === null || !on(s)) continue;
    out.set(s.id, { id: s.id, kind: s.kind, name: s.details.title, endedAt: s.endedAt, minutes: activeMs(s, new Date(s.endedAt)) / 60_000,
      exercises: doneSets(s).map((x) => x.exercise) });
  }
  // A summary knows when it ended, not how long was paused, so it claims no minutes.
  for (const r of recent) if (!local.has(r.id) && r.endedAt !== null && on(r)) {
    out.set(r.id, { id: r.id, kind: r.kind, name: r.title, endedAt: r.endedAt, minutes: null });
  }
  return [...out.values()].sort((a, b) => a.endedAt.localeCompare(b.endedAt));
}
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Any run counts on a run day. A named lift counts under the plan's name or its saved routine's; one without a name only when it holds
 * at least half of the planned movements, or when the plan names none to compare with. */
function meets(plan: PlannedWorkout, d: FinishedWorkout): boolean {
  if (d.kind !== plan.kind) return false;
  if (plan.kind === "run") return true;
  if (d.name !== null) return sameName(d.name, plan.name) || (plan.saved !== undefined && sameName(d.name, plan.saved));
  const wanted = [...new Set((plan.exercises ?? []).map(exerciseKey))]; const did = new Set((d.exercises ?? []).map(exerciseKey));
  return wanted.length === 0 || wanted.filter((x) => did.has(x)).length * 2 >= wanted.length;
}
export const todaysWorkout = (planned: PlannedWorkout | null, done: FinishedWorkout[]): TodaysWorkout =>
  ({ planned, done, met: planned === null ? done.length > 0 : done.some((d) => meets(planned, d)) });
const KIND: Record<SessionKind, string> = { lift: "Lift", run: "Run", ride: "Ride" };
/** The line under Train: the minutes of what met the plan, or what else was done while the plan is still open. */
export function trainNote({ planned, done, met }: TodaysWorkout): string | null {
  if (planned && !met) {
    const also = [...new Set(done.map((d) => d.name ?? KIND[d.kind]))].join(", ");
    return [planned.minutes ? `About ${planned.minutes} min` : "", also && `${also} done`].filter(Boolean).join(". ") || null;
  }
  if (done.length === 0) return null;
  if (done.some((d) => d.minutes === null)) return `${done.length} ${done.length === 1 ? "session" : "sessions"}`;
  const total = done.reduce((sum, d) => sum + (d.minutes ?? 0), 0);
  return total < 1 ? "Under 1 min trained" : `${Math.round(total)} min trained`;
}

/** What is ahead on the plate. An empty place in the plan is not a meal eaten. */
export type MealsAhead = "next" | "done" | "unplanned";
export const mealsAhead = (slots: ResolvedDay["slots"], next: NextMeal | null): MealsAhead =>
  next ? "next" : slots.length > 0 && slots.every((s) => s.eaten) ? "done" : "unplanned";
export const minutesUntil = (time: string, minutes: number) => { const [h, m] = time.split(":").map(Number); return h * 60 + m - minutes; };

const about = (n: number | null) => (n === null ? "" : `, about ${n} min`);
/** A meal this close is eaten now; one further off is only what comes next. */
export const EAT_NOW_MIN = 90;
const LOOK_FIRST = "Check your next meal on Today before you eat it.";

/** One sentence on what comes next. A meal the rules have not cleared is never named, and never told to be eaten. */
export function daySentence(p: {
  workout: TodaysWorkout; meal: NextMeal | null; meals: MealsAhead; minutes: number; after: { name: string; when: string } | null;
}): string {
  const { workout: { planned, done, met }, meal, meals, minutes, after } = p;
  const gap = meal ? minutesUntil(meal.time, minutes) : 0; const at = meal ? clock12(meal.time) : "";
  if (planned && !met) {
    const open = `${planned.name} is ${meals === "done" ? "what's left today" : "on today's plan"}${about(planned.minutes)}.`;
    if (!meal) return meals === "done" ? open : `${open} No other meal is planned yet.`;
    if (meal.mark) return `${open} ${LOOK_FIRST}`;
    if (gap < -LATE_MIN) return `${meal.name} was planned for ${at} and isn't logged. ${planned.name} is still open.`;
    return gap >= (planned.minutes ?? 45) + AROUND_MIN ? `There's time for ${planned.name} before ${meal.name} at ${at}.`
      : gap > 0 ? `Eat first: ${meal.name} at ${at}. Then ${planned.name}.` : `Eat first: ${meal.name}. Then ${planned.name}.`;
  }
  if (done.length > 0) {
    if (!meal) return meals === "done" ? "Training and meals are done. The rest is sleep." : "Training's done. No other meal is planned yet.";
    return meal.mark ? `Training's done. ${LOOK_FIRST}` : gap > EAT_NOW_MIN ? `Training's done. Next up is ${meal.name} at ${at}.` : `Training's done. Now eat: ${meal.name}, planned for ${at}.`;
  }
  if (after) return `Rest day. ${after.name} is next, ${after.when}.`;
  if (!meal) return meals === "done" ? "No session planned today, and every planned meal is logged." : "No session planned today, and no other meal yet.";
  if (meal.mark) return `No session planned today. ${LOOK_FIRST}`;
  return gap < 0 ? `No session planned today. ${meal.name} was planned for ${at}.` : `No session planned today. Next up is ${meal.name} at ${at}.`;
}

export function foodLeft(targets: Macros, consumed: Macros, partial: boolean): { kcal: string; protein: string } {
  const say = (left: number, unit: string) => {
    const n = Math.abs(Math.round(left)).toLocaleString("en-US");
    return left < -0.5 ? `${partial ? "At least " : ""}${n} ${unit} over` : `${partial ? "Up to " : ""}${n} ${unit} left`;
  };
  const protein = targets.protein - consumed.protein;
  return { kcal: say(targets.kcal - consumed.kcal, "kcal"), protein: protein <= 0.5 ? "Protein reached" : say(protein, "g protein") };
}

export const sleepText = (min: number) => { const m = Math.round(min); return `${Math.floor(m / 60)} h ${m % 60} min`; };
type Night = Pick<SleepNight, "date" | "minutes"> & { manual?: Pick<ManualSleep, "minutes" | "end"> | null };
/** Last night is filed under the day it began. A night typed in by hand counts when nothing measured it and it ended today in `tz`:
 * one that began after midnight yesterday is the night before. A measured night carries no end, so that cannot be told for it. */
export function lastNight(nights: readonly Night[], today: string, tz: string): number | null {
  const of = (d: string) => { const n = nights.find((x) => x.date === d);
    return n?.minutes ?? (n?.manual && localDateOf(n.manual.end, tz) === today ? n.manual.minutes : null); };
  return of(shiftCalendarDay(today, -1)) ?? of(today);
}
export function easeOff(p: { workout: TodaysWorkout; sleep: number | null; dynamic: LiquidDynamicResult | null;
  /** The rest-day food offer is on screen and speaks for the food. */ offered?: boolean }): string | null {
  const { workout: { planned, met }, sleep, dynamic } = p;
  if (!planned || met) return null;
  const short = sleep !== null && sleep < SHORT_NIGHT_MIN;
  if (!short && dynamic?.recoveryState !== "recovering") return null;
  const why = short ? "Short night." : "You're still recovering.";
  return `${why} ${planned.kind === "run" ? "Keep the pace easy" : "Leave two reps in reserve on every set"}.${p.offered ? "" : " Your food isn't cut for it."}`;
}

/** Food is on rest-day numbers while a session is planned or done, and nobody chose that. `unadjusted` is a fresh answer that no daily adjustment runs:
 * without it a training day could come on top of food already added for the same session. */
export function restDayFood(p: {
  workout: TodaysWorkout; dayType: DayType; override: DayType | undefined; training: Macros | null; rest: Macros | null; unadjusted: boolean;
}): { from: number; to: number } | null {
  const { workout, dayType, override, training, rest, unadjusted } = p;
  if (!unadjusted || (!workout.planned && workout.done.length === 0) || dayType !== "rest" || override !== undefined || !training || !rest) return null;
  const [from, to] = [Math.round(rest.kcal), Math.round(training.kcal)];
  return from === to ? null : { from, to };
}
/** What the running adjustment did, and what is left with it. The plan's own number stays the one Today shows, so both are said together or
 * not at all: an answer about another target would explain a number that is not on the screen. Added food is claimed only when training added it. */
export function adjustmentNote(dynamic: LiquidDynamicResult | null, targets: Macros, consumed: Macros, partial: boolean): string | null {
  if (dynamic?.status !== "active" || !dynamic.dynamic || !dynamic.baseline) return null;
  if (Math.abs(dynamic.baseline.kcal - targets.kcal) > 1 || Math.abs(dynamic.dynamic.kcal - targets.kcal) < 1) return null;
  const why = dynamic.exercise.addedKcal > 0 && (dynamic.delta?.kcal ?? 0) > 0 ? `${dynamic.summary} ` : "";
  return `${why}With today's adjustment: ${foodLeft(dynamic.dynamic, consumed, partial).kcal}.`;
}

export type LiftLine = { key: string; exercise: string; best: string; change: string | null; up: boolean };
const num = (n: number) => String(Number(n.toFixed(2)));
const doneSets = (s: TrainingSession) => liveSets(s).filter((x) => x.done);
export function liftTotals(s: TrainingSession): { sets: number; volume: string | null } {
  const sum = { kg: 0, lb: 0 }; const sets = doneSets(s);
  for (const x of sets) if (x.load !== null && x.load > 0 && x.reps !== null && x.unit) sum[x.unit] += x.load * x.reps;
  const parts = (["kg", "lb"] as const).filter((u) => sum[u] > 0).map((u) => `${Math.round(sum[u]).toLocaleString("en-US")} ${u}`);
  return { sets: sets.length, volume: parts.length ? parts.join(" + ") : null };
}
type SetGroup = { exercise: string; side: string; sets: TrainingSet[] };
/** Only like is set against like: the same movement, side and unit, and bodyweight apart from a bar. */
function setGroups(s: TrainingSession): Map<string, SetGroup> {
  const out = new Map<string, SetGroup>();
  for (const x of doneSets(s)) {
    if (x.reps === null && x.load === null) continue;
    const plain = x.bodyweight && (x.load === null || x.load === 0);
    const key = [exerciseKey(x.exercise), x.side ?? "", x.bodyweight, plain ? "plain" : x.load === null ? "unknown" : `${x.unit}${x.load < 0 ? " help" : ""}`].join("|");
    const group = out.get(key) ?? { exercise: x.exercise, side: x.side ?? "", sets: [] };
    group.sets.push(x); out.set(key, group);
  }
  return out;
}
const bestSet = (sets: readonly TrainingSet[]) =>
  sets.reduce((best, x) => ((x.load ?? 0) - (best.load ?? 0) || (x.reps ?? -1) - (best.reps ?? -1)) > 0 ? x : best);
function changeFrom(now: TrainingSet, before: TrainingSet): Pick<LiftLine, "change" | "up"> {
  if (!now.bodyweight && now.load === null) return { change: null, up: false };
  const by = (now.load ?? 0) - (before.load ?? 0); const help = (now.load ?? 0) < 0;
  if (by !== 0) return by > 0 ? { change: help ? `${num(by)} ${now.unit} less help` : `Up ${num(by)} ${now.unit}`, up: true } : { change: `Last time ${loadText(before)}`, up: false };
  if (now.reps === null || before.reps === null) return { change: null, up: false };
  const more = now.reps - before.reps;
  return more === 0 ? { change: "Same as last time", up: false }
    : { change: more > 0 ? `Up ${repsText(more)}` : `Last time ${repsText(before.reps)}`, up: more > 0 };
}
/** Each movement's best set against the last lift on this phone that had one like it. Gains come first. */
export function liftLines(s: TrainingSession, sessions: readonly LocalTrainingSession[]): LiftLine[] {
  const earlier = sessions.filter((x) => !isRefusedSession(x)).map((x) => x.session)
    .filter((x) => x.kind === "lift" && x.status === "finished" && x.id !== s.id && Date.parse(x.startedAt) < Date.parse(s.startedAt))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).map(setGroups);
  return [...setGroups(s)].map(([key, { exercise, side, sets }]): LiftLine => {
    const now = bestSet(sets), before = earlier.find((e) => e.has(key))?.get(key);
    return { key, exercise: side ? `${exercise}, ${side}` : exercise, best: `${loadText(now)}${now.reps === null ? "" : ` × ${repsText(now.reps)}`}`,
      ...(before ? changeFrom(now, bestSet(before.sets)) : { change: null, up: false }) };
  }).sort((a, b) => Number(b.up) - Number(a.up));
}
