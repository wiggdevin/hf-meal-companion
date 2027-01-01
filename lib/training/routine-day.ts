// Shared between the calendar and the live lift. Only session-day targets are passed to Train.
import { localDateOf } from "@/lib/health/daily";
import { weekdayIndex } from "@/lib/today/calendar";
import { programDayOn, routineNameForDay } from "@/lib/training/active-program";
import { setsInWeek } from "@/lib/training/imported-guide";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { DayGuide, ExerciseTarget } from "@/lib/training/program-library";
import type { TrainingSession } from "@/lib/training/schema";
import { setPlan, type Recovery, type WorkoutDay, type WorkoutMode } from "@/lib/training/set-plan";
import { exerciseKey } from "@/lib/training/shared";

export type RoutineDay = {
  date: string; start: string; name: string; day: WorkoutDay | undefined;
  mode: WorkoutMode; recovery: Recovery; summary: string; unavailable?: boolean;
};
type Target = { goal: ExerciseTarget; plan: ReturnType<typeof setPlan> };
export type RoutineCue = { date: string; mode: WorkoutMode; summary: string; targets: Target[]; title?: string; savedTitle?: string; week?: number; lowOnly?: boolean };
const agrees = (a: ExerciseTarget, b: ExerciseTarget) =>
  a && b && a.name === b.name && a.sets === b.sets && a.low === b.low && a.high === b.high && a.unit === b.unit;

/** A similarly named session from another program, a swap, or a day moved elsewhere cannot borrow these figures. */
export function routineCue(program: ProgramDoc, today: string, input: RoutineDay, history: Parameters<typeof setPlan>[5] | null): RoutineCue | null {
  if (input.date !== today || !input.start || program.sourceTitle !== "Imported routine" || input.start !== program.schedule.start || program.name !== input.name) return null;
  const { day, mode, recovery } = input;
  const rest: RoutineCue = { date: today, mode: "rest", summary: "Rest today. Your other days stay as planned.", targets: [] };
  if (mode === "rest") return rest;
  const slot = programDayOn(program, today);
  if (!day || day.weekday !== weekdayIndex(today) || day.kind !== "lift" || slot?.kind !== "lift" || slot.weekday !== day.weekday ||
    slot.name !== day.name || program.days.filter((d) => d.name === day.name).length !== 1 || slot.guide.mode !== "lift" || !Array.isArray(slot.guide.targets) ||
    slot.exercises.length !== day.exercises.length || slot.guide.targets.length !== day.exercises.length) return null;
  const originals = slot.guide.targets;
  if (!day.exercises.every((x, i) => slot.exercises[i] === x.name && agrees(originals[i], x))) return null;
  const week = Math.floor((Date.parse(today) - Date.parse(input.start)) / 604800000) + 1;
  const intro = mode === "short" ? "Shorter session. Take your usual rests." : mode === "easy" ? "Light session. No increases." : "";
  const lowOnly = recovery === "ease" || mode !== "usual";
  const summary = [intro, mode !== "usual" && recovery === "normal" ? "" : input.summary,
    !history && !lowOnly && !input.unavailable && "Sync your lifts for weight suggestions."].filter(Boolean).join(" ");
  const targets = day.exercises.map((goal) => {
    const plan = setPlan(goal, week, today, today, recovery, input.unavailable ? [] : history ?? [], mode);
    if ((!history || input.unavailable) && !lowOnly && goal.unit !== "seconds") plan.reason = "Wait for a fresh sync before increasing weight.";
    return { goal, plan };
  });
  return { date: today, mode, summary, targets, week, lowOnly, title: slot.name, savedTitle: routineNameForDay(program.name, slot.name) };
}

export function liveCue(cue: RoutineCue | null, session: TrainingSession, date: string | null, guide: DayGuide | undefined): RoutineCue | null {
  if (!cue || guide?.mode !== "lift" || !guide.targets || session.kind !== "lift") return null;
  if (cue.mode === "rest") return cue;
  const original = guide.targets;
  if (!cue.week || original.length !== cue.targets.length ||
    !cue.targets.every(({ goal }, i) => agrees(original[i], { ...goal, sets: setsInWeek(goal.sets, cue.week!) }))) return null;
  if (cue.date !== date || localDateOf(session.startedAt, session.tz) !== date ||
    (session.details.title !== cue.title && session.details.title !== cue.savedTitle)) return null;
  return cue;
}

export const targetFor = (cue: RoutineCue | null, name: string) => cue?.targets.find((x) => exerciseKey(x.goal.name) === exerciseKey(name));
/** The planned count changes for today only. A rest day has no planned sets, even in a resumed session. */
export function liveGuide(guide: DayGuide | undefined, cue: RoutineCue | null): DayGuide | undefined {
  if (guide?.mode !== "lift" || !guide.targets || !cue) return guide;
  if (cue.mode === "rest") return undefined;
  return { ...guide, targets: guide.targets.map((goal) => {
    const advice = targetFor(cue, goal.name)?.plan;
    return advice ? { ...goal, sets: advice.count, high: cue.lowOnly ? goal.low : goal.high } : goal;
  }) };
}
