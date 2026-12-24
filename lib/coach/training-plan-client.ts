"use client";
/** Reads the training plan of this phone, for the coach turn about to be sent. */
import { PLAN_DAYS_AHEAD, PLAN_DAYS_BACK, trainingPlanSchema, type TrainingPlan } from "@/lib/coach/training-plan";
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { readActiveProgram, workoutOn } from "@/lib/training/active-program";
import { parseSchedule, plannedOn, SCHEDULE_KEY } from "@/lib/training/schedule";

/** The same days that Train and Today show. A plan that does not fit the wire is left out: the coach then knows that it cannot see one. */
export function readTrainingPlan(account: AccountHandle, today: string): TrainingPlan | undefined {
  if (!isCurrent(account) || isAccountClosing()) return undefined;
  try {
    const program = readActiveProgram(account), schedule = parseSchedule(readAccountItem(account, SCHEDULE_KEY));
    const dates = Array.from({ length: PLAN_DAYS_BACK + PLAN_DAYS_AHEAD }, (_, i) => shiftCalendarDay(today, i - PLAN_DAYS_BACK));
    const planned = dates.flatMap((date) => { const workout = workoutOn(program, plannedOn(schedule, date), date); return workout ? [{ date, workout }] : []; });
    const each = new Map(planned.map(({ workout: w }) => [w.name, { name: w.name, kind: w.kind, minutes: w.minutes, exercises: [...(w.exercises ?? [])] }]));
    return trainingPlanSchema.safeParse({ days: planned.map((p) => ({ date: p.date, workout: p.workout.name })), workouts: [...each.values()] }).data;
  } catch { return undefined; }
}
