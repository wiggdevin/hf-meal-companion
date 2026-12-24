/** The training plan as the person's phone holds it, sent with a coach turn: the program and the week are saved there
 * only, so the server cannot read them. The coach's model gets it only as a part of a `get_training` answer. Pure. */
import { z } from "zod";
import { MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/limits";

/** One week back, so that "what did I plan on Monday?" has an answer. Ahead, a plan of four weeks that starts up to four weeks from now. */
export const PLAN_DAYS_BACK = 7, PLAN_DAYS_AHEAD = 56;
/** More than twice the largest plan that Train builds. A damaged one must not cost the turn. */
export const PLAN_MAX_CHARS = 5_000;
const MAX_WORKOUTS = 7;
const name = z.string().min(1).max(MAX_ROUTINE_NAME);
export const trainingPlanSchema = z.object({
  /** The program that runs today, and which of its weeks it is. */
  program: z.object({ name, week: z.number().int().min(1).max(4), weeks: z.number().int().min(1).max(4) }).optional(),
  /** The days that hold a workout. None: no plan on this phone. */
  days: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), workout: name })).max(PLAN_DAYS_BACK + PLAN_DAYS_AHEAD),
  /** What each of those workouts asks for. A week that was planned by name alone has no more than the name. */
  workouts: z.array(z.object({ name, kind: z.enum(["lift", "run"]).nullable(), minutes: z.number().min(1).max(600).nullable(), guide: z.string().min(1).max(80).nullable(),
    exercises: z.array(z.string().min(1).max(MAX_EXERCISE_NAME)).max(MAX_EXERCISES) })).max(MAX_WORKOUTS),
});
export type TrainingPlan = z.infer<typeof trainingPlanSchema>;

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
/** What the coach reads. The model is poor at weekdays, so each date says its own. The date in the prompt can be the day on screen, so the plan says which day is today. */
export function planForCoach({ program, days, workouts }: TrainingPlan, now: string) {
  const today = `${weekday(now)} ${now}`;
  if (days.length === 0) return { today, none: "No workout is planned on this phone in the next 8 weeks. They can plan one on Train." };
  const said = (list: TrainingPlan["days"]) => list.map((d) => `${weekday(d.date)} ${d.date}: ${d.workout}`), ahead = days.filter((d) => d.date >= now);
  return {
    today, ...(program ? { program: `${program.name}, week ${program.week} of ${program.weeks}` } : {}),
    ...(ahead.length ? { planned: said(ahead) } : { over: "The plan has no more days. They can build a new one on Train." }),
    ...(ahead.length < days.length ? { was_planned: said(days.filter((d) => d.date < now)) } : {}),
    workouts: workouts.map((w) => ({ name: w.name, ...(w.kind === null ? {} : { kind: w.kind === "run" ? "Run" : "Lift" }), ...(w.minutes === null ? {} : { minutes: w.minutes }), ...(w.guide === null ? {} : { guide: w.guide }),
      ...(w.exercises.length ? { exercises: w.exercises } : {}) })),
  };
}
