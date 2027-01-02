"use client";
/** Reads the training plan of this phone, for the coach turn about to be sent. */
import { PLAN_DAYS_AHEAD, PLAN_DAYS_BACK, PLAN_MAX_CHARS, trainingPlanSchema, type TrainingPlan } from "@/lib/coach/training-plan";
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { activeProgramProgress, programDayOn, programOver, readActiveProgram, workoutOn } from "@/lib/training/active-program";
import { enduranceName, readEndurancePlan } from "@/lib/training/endurance-plan";
import { guideSummary } from "@/lib/training/guide-text";
import { parseSchedule, plannedOn, SCHEDULE_KEY, SCHEDULE_WEEKS } from "@/lib/training/schedule";

/** The same days that Train and Today show. A plan that does not fit the wire is left out: the coach then knows that it cannot see one. */
export function readTrainingPlan(account: AccountHandle, today: string): TrainingPlan | undefined {
  if (!isCurrent(account) || isAccountClosing()) return undefined;
  try {
    const program = readActiveProgram(account), schedule = parseSchedule(readAccountItem(account, SCHEDULE_KEY));
    const dates = Array.from({ length: PLAN_DAYS_BACK + PLAN_DAYS_AHEAD }, (_, i) => shiftCalendarDay(today, i - PLAN_DAYS_BACK));
    const planned = dates.flatMap((date) => { const workout = workoutOn(program, plannedOn(schedule, date), date); return workout ? [{ date, workout }] : []; });
    const everyWeek = (w: { name: string; exercises?: readonly string[] }) => (w.exercises ? program?.days.find((d) => d.name === w.name)?.exercises : undefined);
    const ownList = (w: { name: string; exercises?: readonly string[] }) => (JSON.stringify(w.exercises) === JSON.stringify(everyWeek(w)) ? {} : { exercises: [...w.exercises!] });
    // A week that was planned by name says no kind: it can be anything the person calls it.
    const each = new Map(planned.map(({ date, workout: w }) => {
      const day = program && !programOver(program, date) ? programDayOn(program, date) : null;
      return [w.name, { name: w.name, kind: day && w.kind, minutes: w.minutes, guide: day && guideSummary(day.guide), exercises: [...(everyWeek(w) ?? w.exercises ?? [])] }];
    }));
    const spans = [...(program ? [{ from: program.schedule.start, weeks: program.weeks }] : []), ...(schedule ? [{ from: schedule.start, weeks: SCHEDULE_WEEKS }] : [])];
    const covers = spans.length ? { from: spans.map((s) => s.from).sort()[0], to: spans.map((s) => shiftCalendarDay(s.from, s.weeks * 7 - 1)).sort().at(-1)! } : null;
    const runs = program && today >= program.schedule.start && !programOver(program, today);
    const beside = (["run", "ride"] as const).flatMap((sport) => {
      const own = readEndurancePlan(account, sport), sessions = own?.sessions.filter((s) => dates.includes(s.date)) ?? [];
      return own && sessions.length ? [{ sport, start: own.start, pace: own.paceSecondsPerKm, days: sessions.map((s) => ({ date: s.date, workout: enduranceName({ kind: s.kind, easier: false }, sport), ...(s.easier ? { easier: true } : {}) })) }] : [];
    });
    // Equipment that the coach does not know yet is left out, and does not cost it the plan.
    const plan = trainingPlanSchema.safeParse({ ...(runs ? { program: { name: program.name, week: activeProgramProgress(program, today).week, weeks: program.weeks } } : {}), ...(covers ? { covers } : {}), ...(program && !programOver(program, today) ? { equipment: trainingPlanSchema.shape.equipment.safeParse(program.equipment).data } : {}), days: planned.map((p) => ({ date: p.date, workout: p.workout.name, ...(p.date >= today ? ownList(p.workout) : {}) })), workouts: [...each.values()], ...(beside.length ? { runs: beside } : {}) }).data;
    return plan && JSON.stringify(plan).length <= PLAN_MAX_CHARS ? plan : undefined;
  } catch { return undefined; }
}
