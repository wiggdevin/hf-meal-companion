// Pure words and figures that join today's training, food and sleep. Reads only: it never sets a target, and short sleep never lowers food.
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { localIsoDate } from "@/lib/settings/date";
import { shiftCalendarDay } from "@/lib/today/calendar";
import type { NextMeal } from "@/lib/today/board";
import { bestOfExercise } from "@/lib/training/insights";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { SessionKind, TrainingSession, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, exerciseKey, liveSets } from "@/lib/training/shared";
import type { DayType, Macros } from "@/lib/types";

/** Under six hours counts as a short night, as in the food engine. */
export const SHORT_NIGHT_MIN = 360;
/** Room to change and cool down around a session, on top of its own length. */
const AROUND_MIN = 15;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type PlannedWorkout = { name: string; kind: "lift" | "run"; minutes: number | null };
export type FinishedWorkout = { id: string; kind: SessionKind; name: string | null; minutes: number; endedAt: string };
export type TodaysWorkout = { planned: PlannedWorkout | null; done: FinishedWorkout[]; met: boolean };

const programDay = (doc: ProgramDoc, date: string): PlannedWorkout | null => {
  if (date < doc.schedule.start || date >= shiftCalendarDay(doc.schedule.start, doc.weeks * 7)) return null;
  const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const day = doc.days.find((d) => d.weekday === weekday);
  return day ? { name: day.name, kind: day.kind, minutes: day.minutes } : null;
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

export function finishedOn(date: string, sessions: readonly LocalTrainingSession[], recent: readonly TrainingSummary[]): FinishedWorkout[] {
  const out = new Map<string, FinishedWorkout>();
  const on = (at: string | null): at is string => at !== null && localIsoDate(new Date(at)) === date;
  for (const { session: s } of sessions) if (s.status === "finished" && on(s.endedAt)) {
    out.set(s.id, { id: s.id, kind: s.kind, name: s.details.title, endedAt: s.endedAt, minutes: Math.round(activeMs(s, new Date(s.endedAt)) / 60_000) });
  }
  const local = new Set(sessions.map((s) => s.session.id));
  for (const r of recent) if (!local.has(r.id) && on(r.endedAt)) {
    out.set(r.id, { id: r.id, kind: r.kind, name: r.title, endedAt: r.endedAt, minutes: Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000) });
  }
  return [...out.values()].sort((a, b) => a.endedAt.localeCompare(b.endedAt));
}
export const todaysWorkout = (planned: PlannedWorkout | null, done: FinishedWorkout[]): TodaysWorkout =>
  ({ planned, done, met: planned === null ? done.length > 0 : done.some((d) => d.kind === planned.kind) });

const about = (n: number | null) => (n === null ? "" : `, about ${n} min`);
/** A meal the rules have not cleared is never called by its name. */
const mealName = (meal: NextMeal) => (meal.mark ? "your next meal" : meal.name);

/** One sentence on what comes next, in the order that serves both the session and the food. */
export function daySentence(p: { workout: TodaysWorkout; meal: NextMeal | null; minutes: number; after: { name: string; when: string } | null }): string {
  const { workout: { planned, done, met }, meal, minutes, after } = p;
  if (planned && !met) {
    if (!meal) return `${planned.name} is what's left today${about(planned.minutes)}.`;
    const [h, m] = meal.time.split(":").map(Number);
    const gap = h * 60 + m - minutes;
    return gap >= (planned.minutes ?? 45) + AROUND_MIN
      ? `There's time for ${planned.name} before ${mealName(meal)} at ${clock12(meal.time)}.`
      : gap > 0 ? `Eat first: ${mealName(meal)} at ${clock12(meal.time)}. Then ${planned.name}.`
        : `Eat first: ${mealName(meal)}. Then ${planned.name}.`;
  }
  if (done.length > 0) {
    return meal ? `Training's done. Now eat: ${mealName(meal)}, planned for ${clock12(meal.time)}.` : "Training and meals are done. The rest is sleep.";
  }
  if (after) return `Rest day. ${after.name} is next, ${after.when}.`;
  return meal ? `No session planned today. Next up is ${mealName(meal)} at ${clock12(meal.time)}.` : "No session planned today, and no meals left.";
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
/** Last night is filed under the day it began. */
export function lastNight(nights: readonly { date: string; minutes: number | null }[], today: string): number | null {
  const of = (d: string) => nights.find((n) => n.date === d)?.minutes ?? null;
  return of(shiftCalendarDay(today, -1)) ?? of(today);
}
export function easeOff(p: { workout: TodaysWorkout; sleep: number | null; dynamic: LiquidDynamicResult | null }): string | null {
  const { workout: { planned, met }, sleep, dynamic } = p;
  if (!planned || met) return null;
  const short = sleep !== null && sleep < SHORT_NIGHT_MIN;
  if (!short && dynamic?.recoveryState !== "recovering") return null;
  const why = short ? "Short night." : "You're still recovering.";
  return `${why} ${planned.kind === "run" ? "Keep the pace easy" : "Leave two reps in reserve on every set"}. Your food isn't cut for it.`;
}

/** Food is on rest-day numbers while a session is planned or done, and nobody chose that. */
export function restDayFood(p: {
  workout: TodaysWorkout; dayType: DayType; override: DayType | undefined; training: Macros | null; rest: Macros | null; dynamic: LiquidDynamicResult | null;
}): { from: number; to: number } | null {
  const { workout, dayType, override, training, rest, dynamic } = p;
  if ((!workout.planned && workout.done.length === 0) || dayType !== "rest" || override !== undefined || !training || !rest) return null;
  const [from, to] = [Math.round(rest.kcal), Math.round(training.kcal)];
  return from === to || dynamic?.status === "active" ? null : { from, to };
}
/** Only what the engine really added: nothing is claimed while daily adjustments are off. */
export const foodMoved = (dynamic: LiquidDynamicResult | null): string | null =>
  dynamic?.status === "active" && dynamic.exercise.addedKcal > 0 && (dynamic.delta?.kcal ?? 0) > 0 ? dynamic.summary : null;

export type LiftLine = { exercise: string; best: string; change: string | null; up: boolean };
const num = (n: number) => String(Number(n.toFixed(2)));
const doneSets = (s: TrainingSession) => liveSets(s).filter((x) => x.done);
export function liftTotals(s: TrainingSession): { sets: number; volume: string | null } {
  const sum = { kg: 0, lb: 0 }; const sets = doneSets(s);
  for (const x of sets) if (x.load !== null && x.load > 0 && x.reps !== null && x.unit) sum[x.unit] += x.load * x.reps;
  const parts = (["kg", "lb"] as const).filter((u) => sum[u] > 0).map((u) => `${Math.round(sum[u]).toLocaleString("en-US")} ${u}`);
  return { sets: sets.length, volume: parts.length ? parts.join(" + ") : null };
}
/** Each movement's best set against the last lift on this phone that had it. Gains come first. */
export function liftLines(s: TrainingSession, sessions: readonly LocalTrainingSession[], max = 3): LiftLine[] {
  const earlier = sessions.map((x) => x.session)
    .filter((x) => x.kind === "lift" && x.status === "finished" && x.id !== s.id && Date.parse(x.startedAt) < Date.parse(s.startedAt))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const names = new Map(doneSets(s).map((x) => [exerciseKey(x.exercise), x.exercise]));
  const best = (of: TrainingSession, key: string) => {
    const sets = doneSets(of).filter((x) => exerciseKey(x.exercise) === key);
    // One arm against two, or a plain set against a bodyweight one, is no comparison.
    return sets.length ? { ...bestOfExercise(sets), how: [...new Set(sets.map((x) => `${x.side}|${x.bodyweight}`))].sort().join() } : null;
  };
  const lines = [...names].map(([key, exercise]): LiftLine | null => {
    const now = best(s, key); if (!now || (now.reps === null && now.load === null)) return null;
    const reps = now.reps === null ? "" : `${now.reps} ${now.reps === 1 ? "rep" : "reps"}`;
    const load = now.load === null || now.load <= 0 ? "" : `${num(now.load)} ${now.unit}`;
    const text = [load, reps].filter(Boolean).join(" × "); if (!text) return null;
    let before: ReturnType<typeof best> = null;
    for (const e of earlier) if ((before = best(e, key))) break;
    const line = { exercise, best: text, change: null, up: false };
    if (!before || before.how !== now.how) return line;
    if (now.load !== null && before.load !== null) {
      if (now.unit !== before.unit) return line;
      const by = Number((now.load - before.load).toFixed(2));
      if (by !== 0) return { ...line, change: by > 0 ? `Up ${num(by)} ${now.unit}` : `Last time ${num(before.load)} ${before.unit}`, up: by > 0 };
    } else if (now.load !== before.load) return line;
    if (now.reps === null || before.reps === null) return line;
    const by = now.reps - before.reps;
    return { ...line, change: by > 0 ? `Up ${by} ${by === 1 ? "rep" : "reps"}` : by === 0 ? "Same as last time" : `Last time ${before.reps} reps`, up: by > 0 };
  });
  return lines.filter((l): l is LiftLine => l !== null).sort((a, b) => Number(b.up) - Number(a.up)).slice(0, max);
}
