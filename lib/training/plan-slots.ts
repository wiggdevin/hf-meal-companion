// What the program, the runs and rides plan and the week planned by hand ask for on a date, set against what was done. Each session counts once.
// Today loads this, so it stays small: how a day looks on Train is in week-calendar.
import { shiftCalendarDay } from "@/lib/today/calendar";
import { activeProgramProgress, workoutOn, type PlannedWorkout } from "@/lib/training/active-program";
import { enduranceName, type EndurancePlan, type Sport } from "@/lib/training/endurance-plan";
import { sportOf } from "@/lib/training/logged";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import { plannedOn, type Schedule } from "@/lib/training/schedule";
import type { SessionKind } from "@/lib/training/schema";
import { isNamed, meets, type Trained } from "@/lib/training/trained";
import { programDayInWeek } from "@/lib/training/week-plan";

/** One workout of the program, with the session that did it. */
export type PlanSlot = { date: string; week: number; day: ProgramDayDoc; done: Trained | null };
/** One run or ride of its four-week plan, with the session that did it. */
export type RunSlot = { date: string; sport: Sport; name: string; done: Trained | null };
/** Everything that is planned and everything that was done. */
export type Plans = {
  today: string; program: ProgramDoc | null; slots: readonly PlanSlot[]; schedule: Schedule | null; endurance: readonly EndurancePlan[]; runs: readonly RunSlot[]; trained: readonly Trained[];
  /** The first date whose sessions are all known. Null while nothing is. */ knownFrom: string | null;
};
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T12:00:00Z`) / 86_400_000);
export const daysBetween = (a: string, b: string) => dayNumber(b) - dayNumber(a);
const weekNumber = (day: number) => Math.floor((day + 3) / 7); // Day 0 was a Thursday, and a week starts on Monday.

/** What a date asks for: what counts on the date itself, and by which name on another. A run with the name of a lift is not that lift. */
type Ask = { date: string; kind: SessionKind; meets: (s: Trained) => boolean; named: (name: string) => boolean };
/** Days late, in the order they are tried. The same workout of the next week is near too, so more than two days early comes last. */
const IN_WEEK = [1, 2, 3, 4, 5, 6], NEAR = [1, -1, 2, -2, 3, 4, 5, 6, -3];
/** The sessions first, as they are. Of the workout log a known sport comes before "cardio", and the longest first. */
const bestFirst = (a: Trained, b: Trained) => Number(!!a.logged) - Number(!!b.logged) || (a.logged ? Number(a.kind === null) - Number(b.kind === null) || (b.minutes ?? 0) - (a.minutes ?? 0) : 0);
/** The session that did each of them, every one counted once. The one of the date itself comes first, then one made up later in the same week,
 *  then the nearest. One of the workout log was not done for a plan by name: it counts on its own day only, where no session does. */
function claimed(asks: readonly Ask[], trained: readonly Trained[]): (Trained | null)[] {
  const free = new Map([...trained].sort(bestFirst).map((s) => [s, dayNumber(s.date)])), out = asks.map((): Trained | null => null), on = asks.map((x) => dayNumber(x.date));
  const claim = (fits: (s: Trained, day: number, i: number) => boolean) => asks.forEach((_, i) => {
    if (out[i]) return;
    for (const [s, day] of free) if (fits(s, day, i)) { out[i] = s; free.delete(s); return; }
  });
  const byName = (late: number, inWeek: boolean) =>
    claim((s, day, i) => day - on[i] === late && !s.logged && s.name !== null && s.kind === asks[i].kind && (!inWeek || weekNumber(day) === weekNumber(on[i])) && asks[i].named(s.name));
  claim((s, day, i) => !s.logged && day === on[i] && asks[i].meets(s));
  for (const late of IN_WEEK) byName(late, true);
  for (const late of NEAR) byName(late, false);
  claim((s, day, i) => day === on[i] && asks[i].meets(s));
  return out;
}
/** Every workout of a program in order. What was done before it began belongs to another one. The name counts to the letter: the "Steady run" of the
 *  runs plan is not the "Steady Run" of a program. */
export function planSlots(doc: ProgramDoc, trained: readonly Trained[]): PlanSlot[] {
  const slots = Array.from({ length: doc.weeks * 7 }, (_, n) => shiftCalendarDay(doc.schedule.start, n)).flatMap((date) => {
    const day = programDayInWeek(doc, date), plan = workoutOn(doc, null, date);
    return day && plan ? [{ date, day, plan, week: activeProgramProgress(doc, date).week }] : [];
  });
  // A lift of the workout log that says itself that it was another day of the program. A day of mobility asks for no lift at all.
  const other = (plan: PlannedWorkout, s: Trained) => plan.kind === "lift" && !!s.logged && (doc.goal === "mobility" || (s.name !== null && doc.days.some((d) => d.name !== plan.name && isNamed(d, s.name!))));
  const done = claimed(slots.map(({ date, plan }) => ({ date, kind: plan.kind, meets: (s) => meets(plan, s) && !other(plan, s), named: (name) => name === plan.name || name === plan.saved })), trained.filter((s) => s.date >= doc.schedule.start));
  return slots.map(({ date, week, day }, i) => ({ date, week, day, done: done[i] }));
}
/** Every run and ride that is planned. Any run counts on a run day, and on another day only one that carries its name. One of the workout log
 *  that did a workout of the `program` does no second one. */
export function runSlots(plans: readonly EndurancePlan[], trained: readonly Trained[], program: readonly PlanSlot[] = []): RunSlot[] {
  const taken = new Set(program.map((s) => s.done));
  return plans.flatMap(({ start, sport, sessions }) => {
    const slots = sessions.map((s) => ({ date: s.date, sport, name: enduranceName(s, sport) }));
    const done = claimed(slots.map(({ date, name }) => ({ date, kind: sport, meets: () => true, named: (x) => x === name })), trained.filter((s) => (s.kind ?? sport) === sport && s.date >= start && !(s.logged && taken.has(s))));
    done.forEach((s) => taken.add(s));
    return slots.map((s, i) => ({ ...s, done: done[i] }));
  });
}

type Plan = { name: string; kind: SessionKind; minutes: number | null; slot: PlanSlot | null; done: Trained | null };
export function plansOn(c: Plans, date: string): Plan[] {
  const main = workoutOn(c.program, plannedOn(c.schedule, date), date), slot = c.slots.find((s) => s.date === date) ?? null;
  // A week planned by hand is a lift, whatever it is called. What the log has as a lift is not the "Running" or the "Yoga" of that week.
  const fits = main && !slot ? c.trained.filter((s) => s.date === date && meets(main, s) && !(s.logged && sportOf(main.name))).sort(bestFirst) : [];
  return [...(main ? [{ name: main.name, kind: main.kind, minutes: slot?.day.minutes ?? main.minutes, slot,
    done: slot ? slot.done : fits[0] ?? null }] : []),
  ...c.runs.filter((s) => s.date === date).map(({ name, sport, done }) => ({ name, kind: sport, minutes: null, slot: null, done }))];
}
/** What a date asks for, in one line: the first workout that is still open, else one that was done, with the date it was done on. Null where nothing
 *  was planned. */
export function askOf(c: Plans, date: string): { name: string; minutes: number | null; doneOn: string | null } | null {
  const plans = plansOn(c, date), plan = plans.find((p) => !p.done) ?? plans.find((p) => p.done?.date === date) ?? plans[0];
  return plan ? { name: plan.name, minutes: plan.minutes, doneOn: plan.done?.date ?? null } : null;
}
