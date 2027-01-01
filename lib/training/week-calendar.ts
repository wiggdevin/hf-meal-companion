// The training of any date on one calendar: what the program, the runs and rides plan and the week planned by hand ask for, set against what
// was done. Pure, and what it returns is plain data, so the same day can be drawn on Train and in the chat.
import { shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { programOver } from "@/lib/training/active-program";
import type { TodaysWorkout } from "@/lib/training/day-brief";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText, kindText } from "@/lib/training/figures";
import { guideForExercise } from "@/lib/training/imported-guide";
import { planSlots, plansOn, runSlots, type Plans, type PlanSlot } from "@/lib/training/plan-slots";
import type { DayGuide } from "@/lib/training/program-library";
import { LOAD_STEP, progressionHint, repRange } from "@/lib/training/progression";
import type { LiftedExercise, SessionKind } from "@/lib/training/schema";
import { countSets, exerciseKey } from "@/lib/training/shared";
import type { Trained } from "@/lib/training/trained";
import { dayStep } from "@/lib/training/week-plan";

/** Unknown: it was planned, and the account's list does not reach back that far or could not be read. */
export type DayState = "done" | "now" | "planned" | "rest" | "missed" | "unknown";
export type Calendar = Plans & { distanceUnit: DistanceUnit };
export type Move = { exercise: string; load: number | null; unit: "kg" | "lb" | null };
export type DayCard = {
  date: string; state: DayState; kind: SessionKind | null; title: string;
  /** What stands for it on the calendar: a letter or two, a number, or "run" and "ride". */ mark: string | null; /** Whole minutes, planned or trained. */ minutes: number | null;
  /** What it asks for, or how far it went. */ line: string | null; note: string | null; moves: Move[]; sets: number | null;
  /** Null too where only the workout log has it: there is nothing to open. */ sessionId: string | null;
};

/** A past date without a session is a miss only where every session of that date is known. */
const missedOr = (c: Pick<Calendar, "knownFrom">, date: string) => c.knownFrom !== null && date >= c.knownFrom ? "missed" as const : "unknown" as const;
export const slotState = (c: Pick<Calendar, "today" | "knownFrom">, s: PlanSlot): Exclude<DayState, "rest"> =>
  s.done ? "done" : s.date < c.today ? missedOr(c, s.date) : s.date === c.today ? "now" : "planned";
/** The dates of the program and of the runs plan that one more session would count for. */
export function countsFor(c: Calendar, one: Pick<Trained, "kind" | "name" | "date">): string[] {
  const now: Trained = { id: "", startedAt: "", endedAt: "", minutes: null, distanceM: null, lifts: null, ...one }, all = [...c.trained, now];
  return [...(c.program ? planSlots(c.program, all) : []), ...runSlots(c.endurance, all)].filter((x) => x.done === now).map((x) => x.date);
}
/** Whether what a day still asks for would count for that day when it is done today. */
export const countsToday = (c: Calendar, { date, title, kind }: Pick<DayCard, "date" | "title" | "kind">): boolean =>
  kind !== null && countsFor(c, { kind, name: title, date: c.today }).includes(date);
/** What training there is on a date, for the food around it: the first workout that is still open, and what was done. One that was done on another
 *  day is not asked for again. */
export function workoutOf(c: Calendar, date: string): TodaysWorkout {
  const plans = plansOn(c, date), open = plans.find((p) => !p.done), done = c.trained.filter((s) => s.date === date), plan = open ?? plans.find((p) => p.done?.date === date);
  return { planned: plan ? { name: plan.name, kind: plan.kind, minutes: plan.minutes } : null, done, met: plan ? !open : done.length > 0 };
}
/** A lift started from a saved routine is called "Program · Day": the day says enough. */
const nameOf = (s: Trained) => s.name?.split(" · ").at(-1) ?? (s.kind ? kindText(s.kind) : "Cardio");
const short = (date: string) => `${WEEKDAYS[weekdayIndex(date)].slice(0, 3)} ${Number(date.slice(8))}`;
const LETTER = /\s([A-Z])$/;
/** "Full Body C" is C, and UA where "Lower A" is an A too. A day of the program without a letter is its number, a run or a ride its picture. */
function markOf(c: Pick<Calendar, "program">, name: string, kind: SessionKind | null): string | null {
  if (kind !== "lift") return kind;
  const letter = LETTER.exec(name)?.[1], days = c.program?.days ?? [], at = days.findIndex((d) => d.name === name);
  if (letter) return days.some((d) => d.name !== name && LETTER.exec(d.name)?.[1] === letter) ? name.charAt(0) + letter : letter;
  return at < 0 ? null : String(at + 1);
}
export const askText = (g: DayGuide): string => g.mode === "lift" ? g.targets && !g.targetUnit ? "Targets by exercise" : `${g.sets} × ${g.reps.replace("-", "–")}`
  : g.holdOnly ? `${g.rounds} × ${g.workSeconds} s holds` : g.workSeconds >= 600 ? "Easy enough to talk" : `${g.rounds} rounds, ${g.workSeconds} s on, ${g.restSeconds} s off`;

/** Rest is a word for a day the program covers. Anywhere else there is no plan to rest from. */
const emptyTitle = (c: Calendar, date: string) => c.program && date >= c.program.schedule.start && !programOver(c.program, date) ? "Rest"
  : date >= c.today ? "Nothing planned" : missedOr(c, date) === "missed" ? "Nothing recorded" : "Not known";
export function dayCard(c: Calendar, date: string): DayCard {
  const plans = plansOn(c, date), here = c.trained.filter((s) => s.date === date), open = plans.filter((p) => !p.done), past = date < c.today;
  const elsewhere = plans.find((p) => p.done && p.done.date !== date)?.done ?? null;
  // Something done on a past day is what that day was. Until the day is over, what is still open comes first.
  if (open.length > 0 && !(past && here.length > 0)) {
    const [{ name, kind, minutes, slot }, ...also] = open;
    const state = !past ? (date === c.today ? "now" : "planned") : missedOr(c, date);
    return { date, state, kind, title: name, mark: markOf(c, name, kind), minutes, sets: null, sessionId: null,
      line: slot && [askText(slot.day.guide), ...(slot.day.kind === "lift" ? [dayStep(c.program!, c.program!.days.find((d) => d.name === slot.day.name)!, slot.week)] : [])].join(". "),
      note: [also.length > 0 && `Also planned: ${also.map((p) => p.name).join(", ")}`, here.length > 0 && `${here.map(nameOf).join(", ")} done`].filter(Boolean).join(". ") || null,
      moves: slot && kind === "lift" ? slot.day.exercises.map((exercise) => ({ exercise, ...figure(liftPath(c, slot.day.name, exercise).find((x) => x.date === date)) })) : [] };
  }
  const did = here.find((s) => plans[0]?.done === s) ?? here[0] ?? elsewhere;
  if (!did) return { date, state: "rest", kind: null, title: emptyTitle(c, date), mark: null, minutes: null, line: null, note: null, moves: [], sets: null, sessionId: null };
  const others = here.filter((s) => s !== did).map(nameOf), plan = plans.find((p) => p.done === did), title = plan?.name ?? nameOf(did), kind = plan?.kind ?? did.kind;
  return { date, state: "done", kind, title, mark: markOf(c, title, kind), minutes: did.minutes === null ? null : Math.round(did.minutes), sessionId: did.logged ? null : did.id,
    line: did.distanceM === null ? null : distanceText(did.distanceM, c.distanceUnit), sets: did.lifts && did.kind === "lift" ? countSets(did.lifts) : null,
    note: [did.date !== date && `Done on ${short(did.date)}`, did.logged, did.logged && kind === "lift" && "The exercises were not recorded", others.length > 0 && `Also ${others.join(", ")}`,
      open.length > 0 && `${open.map((p) => p.name).join(", ")} was planned`].filter(Boolean).join(". ") || null,
    moves: (did.lifts ?? []).map((x) => ({ exercise: x.exercise, ...figure(lifted(x)) })) };
}
export const weekCards = (c: Calendar, monday: string): DayCard[] => Array.from({ length: 7 }, (_, n) => dayCard(c, shiftCalendarDay(monday, n)));
/** The next date after this one that asks for something still open. */
export function nextCard(c: Calendar, date: string): DayCard | null {
  for (let n = 1; n <= 28; n++) { const day = dayCard(c, shiftCalendarDay(date, n)); if (day.state === "planned" || day.state === "now") return day; }
  return null;
}

/** One exercise in one week of the program: what was lifted, or what is expected. A null load is not known, or there is none. */
export type WeekLift = { week: number; date: string; state: Exclude<DayState, "rest">; /** All of it, and only the reps or seconds. */ ask: string; plan: string;
  /** For sets that are counted: how many, and the most reps asked for. */ goal: { sets: number; reps: number } | null; /** What it adds to the week before. */ step: string | null; load: number | null; unit: "kg" | "lb" | null; reps: number[];
  /** What was done, in a few words. Null where nothing was, or where nobody knows. */ did: string | null };
const figure = (x: { load: number | null; unit: "kg" | "lb" | null } | null | undefined) => ({ load: x?.load ?? null, unit: x?.load == null ? null : x.unit });
/** Both sides count once, so a set for each side is one set. */
const oneSide = ({ sets }: LiftedExercise) => { const one = sets.filter((s) => s.side !== "right"); return one.length > 0 ? one : sets; };
const inKg = (s: LiftedExercise["sets"][number]) => (s.load ?? 0) * (s.unit === "lb" ? 0.45359237 : 1);
/** The heaviest load, and the reps of the sets that count. Where there are more than planned, those before the planned ones that are lighter were the warm-up. */
function lifted(x: LiftedExercise, planned = 0): Pick<WeekLift, "load" | "unit" | "reps" | "did"> {
  let sets = oneSide(x); const top = sets.reduce((best, s) => (inKg(s) > inKg(best) ? s : best)), load = top.load !== null && top.load > 0 ? top.load : null;
  while (sets.length > planned && inKg(sets[0]) < inKg(sets.at(-planned)!)) sets = sets.slice(1);
  sets = sets.filter((s) => s.reps !== null);
  const units = new Set(sets.map((s) => s.unit)).size > 1, at = (s: (typeof sets)[number]) => [s.load ?? 0, units && s.unit].filter((v) => v !== false && v !== null).join(" ");
  const each = sets.map((s, i) => (i > 0 && at(s) === at(sets[i - 1]) ? `, ${s.reps}` : `${i > 0 ? " · " : ""}${at(s)} × ${s.reps}`)).join("");
  return { load, unit: load === null ? null : top.unit, reps: sets.map((s) => s.reps!), did: sets.length === 0 ? "Done" : new Set(sets.map(at)).size > 1 ? each : sets.map((s) => s.reps).join(", ") };
}
/** The way of one exercise through the program. The next weight is the one the live session will offer; a later week is one step up where the
 *  program goes heavier. Without a weight on record nothing is expected. */
export function liftPath(c: Pick<Calendar, "program" | "slots" | "trained" | "today" | "knownFrom">, dayName: string, exercise: string): WeekLift[] {
  const key = exerciseKey(exercise), inSession = (s: Trained | null) => s?.lifts?.find((x) => exerciseKey(x.exercise) === key);
  const last = c.trained.filter((s) => s.kind === "lift" && inSession(s)).at(-1), prior = last && inSession(last);
  let next = prior ? figure(lifted(prior)) : figure(null), first = true;
  const same = c.slots.filter((s) => s.day.name === dayName), path = same.map((slot): WeekLift => {
    const { date, week, day, done } = slot, was = inSession(done);
    const guide = guideForExercise(day.guide, exercise) ?? day.guide;
    const individual = guide.mode === "lift" && guide.targets;
    const base = { week, date, ask: askText(guide), state: slotState(c, slot), step: null, ...(guide.mode === "lift" ? { plan: guide.reps, goal: individual && (!guide.targetUnit || guide.targetUnit === "seconds") ? null : { sets: guide.sets, reps: repRange(guide)?.high ?? 1 } }
      : { plan: `${guide.workSeconds} s`, goal: null }) };
    if (done || date < c.today) return { ...base, ...(was ? lifted(was, base.goal?.sets) : { load: null, unit: null, reps: [], did: done?.lifts ? "Skipped" : null }) };
    if (individual) return { ...base, ...figure(null), reps: [], did: null };
    if (first) {
      const hint = prior && last && progressionHint({ sessionId: last.id, startedAt: last.startedAt, sets: prior.sets }, guide);
      if (hint?.load && hint.load > 0) next = figure(hint); first = false;
    } else if (week === 3 && guide.mode === "lift" && c.program?.equipment !== "bodyweight" && next.load !== null && next.unit !== null) next = { load: next.load + LOAD_STEP[next.unit], unit: next.unit };
    return { ...base, ...next, reps: [], did: null };
  });
  return path.map((x, i) => ({ ...x, step: i === 0 ? null : stepText(x, path[i - 1], same[i].day.guide, same[i - 1].day.guide) }));
}
/** What a week adds to the one before it: weight where both are known, else reps, sets or seconds. */
function stepText(now: WeekLift, before: WeekLift, g: DayGuide, was: DayGuide): string | null {
  if (now.load !== null && before.load !== null && now.unit === before.unit && now.load !== before.load) {
    const by = Number((now.load - before.load).toFixed(2)); return `${by > 0 ? "+" : "−"}${Math.abs(by)} ${now.unit}`;
  }
  if (now.goal && before.goal) {
    const reps = now.goal.reps - before.goal.reps, sets = now.goal.sets - before.goal.sets;
    return sets > 0 ? `+${sets} ${sets === 1 ? "set" : "sets"}` : reps > 0 ? `+${reps} ${reps === 1 ? "rep" : "reps"}` : null;
  }
  if (g.mode !== "interval" || was.mode !== "interval") return null;
  const [rounds, work] = [g.rounds - was.rounds, g.workSeconds - was.workSeconds];
  return rounds > 0 ? `+${rounds} round` : work > 0 ? `+${work} s` : null;
}
