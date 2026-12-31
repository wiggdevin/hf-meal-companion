/** The training plan as the person's phone holds it, sent with a coach turn: the program and the week are saved there
 * only, so the server cannot read them. The coach's model gets it only as a part of a `get_training` answer. Pure. */
import { z } from "zod";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { MovablePlan } from "@/lib/training/moves";

/** One week back, so that "what did I plan on Monday?" has an answer. Ahead, a plan of four weeks that starts up to four weeks from now. */
export const PLAN_DAYS_BACK = 7, PLAN_DAYS_AHEAD = 56;
/** More than twice the largest plan that Train builds, with its runs and rides. A damaged one must not cost the turn. */
export const PLAN_MAX_CHARS = 9_500;
const MAX_WORKOUTS = 7;
/** The free days that the coach is told by date, for a workout that moves. */
const DAYS_OFF_AHEAD = 14;
/** The runs plan and the rides plan of Train last four weeks. */
const RUN_WEEKS = 4;
const name = z.string().min(1).max(MAX_ROUTINE_NAME), date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), exercises = z.array(z.string().min(1).max(MAX_EXERCISE_NAME)).max(MAX_EXERCISES);
export const trainingPlanSchema = z.object({
  /** The program that runs today, and which of its weeks it is. */
  program: z.object({ name, week: z.number().int().min(1).max(4), weeks: z.number().int().min(1).max(4) }).optional(),
  equipment: z.enum(["dumbbells", "bodyweight"]).optional(),
  /** The first and the last day that a workout can stand on. */
  covers: z.object({ from: date, to: date }).optional(),
  /** The days that hold a workout, with its exercises where they are others on that day alone. None: no plan on this phone. */
  days: z.array(z.object({ date, workout: name, exercises: exercises.optional() })).max(PLAN_DAYS_BACK + PLAN_DAYS_AHEAD),
  /** What each of those workouts asks for. A week that was planned by name alone has no more than the name. */
  workouts: z.array(z.object({ name, kind: z.enum(["lift", "run"]).nullable(), minutes: z.number().min(1).max(600).nullable(), guide: z.string().min(1).max(80).nullable(),
    exercises })).max(MAX_WORKOUTS),
  /** The four weeks of runs and of rides, which stand beside the program. `pace`: seconds per km, for the steady runs. */
  runs: z.array(z.object({ sport: z.enum(["run", "ride"]), start: date, pace: z.number().int().min(1).max(3599).nullable(),
    days: z.array(z.object({ date, workout: name, easier: z.literal(true).optional() })).min(1).max(RUN_WEEKS * 7) })).max(2).optional(),
});
export type TrainingPlan = z.infer<typeof trainingPlanSchema>;

/** The actions that change this plan. It lives on one phone, so only that phone can take them back. */
export const changesPlan = (a: { kind: string }): boolean => a.kind === "move_workout" || a.kind === "change_exercises" || a.kind === "change_runs";

/** The plans that a workout can move in, each on its own: the program or the week by name, then the runs and the rides. */
export function movableIn({ covers, days, runs = [] }: TrainingPlan): MovablePlan[] {
  const held = (list: readonly { date: string; workout: string }[], start: string, end: string): MovablePlan => { const on = new Map(list.map((d) => [d.date, d.workout])); return { moves: [], start, end, planned: (d) => on.get(d) ?? null }; };
  return [held(days, covers?.from ?? "0000", covers ? shiftCalendarDay(covers.to, 1) : "9999"), ...runs.map((r) => held(r.days, r.start, shiftCalendarDay(r.start, RUN_WEEKS * 7)))];
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
const day = (date: string) => `${weekday(date)} ${date}`;
/** One plan of runs or rides, in the words of Train. */
function runsForCoach({ sport, start, pace, days }: NonNullable<TrainingPlan["runs"]>[number], now: string) {
  const said = (list: typeof days) => list.map((d) => `${day(d.date)}: ${d.workout}${d.easier ? " (easier)" : ""}`), ahead = days.filter((d) => d.date >= now), end = shiftCalendarDay(start, RUN_WEEKS * 7 - 1);
  const week = Array.from({ length: RUN_WEEKS }, (_, n) => shiftCalendarDay(start, n * 7)).filter((d) => d <= now).length;
  return {
    plan: `${RUN_WEEKS} weeks, ${day(start)} to ${day(end)}${week > 0 && now <= end ? `, now week ${week}` : ""}`,
    ...(ahead.length ? { planned: said(ahead) } : { over: "This plan has no more days. You can make a new one." }),
    ...(ahead.length < days.length ? { was_planned: said(days.filter((d) => d.date < now)) } : {}),
    effort: `Easy and easier: no pace goal. Long: the longest ${sport} of the week, no pace goal. Steady: ${pace === null ? "an effort they can hold" : `${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, "0")} per km, the pace they entered`}.`,
  };
}
/** What the coach reads. The model is poor at weekdays, so each date says its own. The date in the prompt can be the day on screen, so the plan says which day is today. */
export function planForCoach({ program, equipment, covers, days, workouts, runs = [] }: TrainingPlan, now: string) {
  const today = day(now), beside = Object.fromEntries(runs.map((r) => [r.sport === "run" ? "running" : "cycling", runsForCoach(r, now)]));
  if (days.length === 0) return { today, ...beside, none: `No ${runs.length ? "other " : ""}workout is planned on this phone in the next 8 weeks. They can plan one on Train, and you can make four weeks of runs or of rides.` };
  const said = (list: TrainingPlan["days"]) => list.map((d) => `${day(d.date)}: ${d.workout}${d.exercises ? ` (this day only: ${d.exercises.join(", ")})` : ""}`), ahead = days.filter((d) => d.date >= now);
  const taken = new Set([...days, ...runs.flatMap((r) => r.days)].map((d) => d.date)), off = Array.from({ length: DAYS_OFF_AHEAD }, (_, i) => shiftCalendarDay(now, i)).filter((d) => covers && d >= covers.from && d <= covers.to && !taken.has(d));
  return {
    today, ...(program ? { program: `${program.name}, week ${program.week} of ${program.weeks}` } : {}), ...(equipment ? { equipment } : {}),
    ...(ahead.length ? { planned: said(ahead) } : { over: "The plan has no more days. They can build a new one on Train." }),
    ...(ahead.length && off.length ? { days_off: off.map(day) } : {}),
    ...(ahead.length < days.length ? { was_planned: said(days.filter((d) => d.date < now)) } : {}),
    workouts: workouts.map((w) => ({ name: w.name, ...(w.kind === null ? {} : { kind: w.kind === "run" ? "Run" : "Lift" }), ...(w.minutes === null ? {} : { minutes: w.minutes }), ...(w.guide === null ? {} : { guide: w.guide }),
      ...(w.exercises.length ? { exercises: w.exercises } : {}) })),
    ...beside,
  };
}
