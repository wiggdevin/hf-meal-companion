// Shared between the calendar and live training. Guidance uses the scheduled date and actual exercise keys.
import type { DailyHealthRow } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { weekdayIndex } from "@/lib/today/calendar";
import { routineNameForDay } from "@/lib/training/active-program";
import { isNamed } from "@/lib/training/trained";
import { repRange } from "@/lib/training/progression";
import { cardioPlan } from "@/lib/training/cardio-plan";
import { planSlots, runSlots, type Plans } from "@/lib/training/plan-slots";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { DayGuide, ExerciseTarget } from "@/lib/training/program-library";
import type { TrainingSession } from "@/lib/training/schema";
import { adjustedSets, setPlan, type Recovery, type WorkoutDay, type WorkoutMode } from "@/lib/training/set-plan";
import { exerciseKey, liveSets } from "@/lib/training/shared";
import { programDayInWeek } from "@/lib/training/week-plan";

export type RoutineDay = {
  date: string; start: string; day: WorkoutDay | undefined; program: ProgramDoc | null;
  mode: WorkoutMode; away?:boolean; breakEnd?: string; recovery: Recovery; summary: string; unavailable?: boolean;
  changes: Map<string, WorkoutDay>; readings: DailyHealthRow[];
};
export type RecoveryLimit = Pick<RoutineDay, "mode" | "recovery">;
type Target = { goal: ExerciseTarget; plan: ReturnType<typeof setPlan> };
export type RoutineCue = {
  date: string; mode: WorkoutMode; summary: string; targets: Target[]; title?: string; saved?: string;
  lowOnly?: boolean; guide?: DayGuide; cardio?: ReturnType<typeof cardioPlan>; minutes?: number;
};

/** Project edited dates without changing the base program, saved routines, or completed sets. */
export function adjustedPlans(original: Plans, read?: RoutineDay | null): Plans {
  const doc = read?.program;
  if (!read?.changes.size || !doc || original.program?.id !== doc.id || original.today !== read.date) return original;
  const slots = planSlots(doc, original.trained).map(slot => {
    const day = read.changes.get(slot.date);
    if (!day || day.kind === "rest" || slot.done) return slot;
    const guide = slot.day.guide;
    if (day.kind === "cardio") return { ...slot, day: { ...slot.day, minutes: day.minutes } };
    return { ...slot, day: { ...slot.day, minutes: day.minutes, exercises: day.exercises.map(e => e.name),
      guide: guide.mode === "lift" ? { ...guide, targets: day.exercises } : guide } };
  });
  return { ...original, program: doc, slots, runs: runSlots(original.endurance, original.trained, slots) };
}

export function routineCue(program: ProgramDoc | null, today: string, input: RoutineDay, history: Parameters<typeof setPlan>[5] | null): RoutineCue | null {
  if (input.date !== today || input.program?.id !== program?.id || (program && input.start !== program.schedule.start)) return null;
  const { day, mode, recovery } = input;
  if (mode === "rest") return { date: today, mode, summary: input.breakEnd ? "Rest through "+input.breakEnd+"." : "Rest today. Your other days stay as planned.", targets: [] };
  if (!day || day.weekday !== weekdayIndex(today) || day.kind === "rest") return null;
  const slot = input.program && programDayInWeek(input.program, today);
  const week = Math.floor((Date.parse(today) - Date.parse(input.start)) / 604800000) + 1;
  if (week < 1 || week > 4) return null;
  const why = mode !== "usual" && recovery === "normal" ? "" : input.summary;
  if (day.kind === "cardio") {
    const cardio = cardioPlan(day.minutes, recovery, mode);
    return { date: today, mode, title: day.name, targets: [], cardio, minutes: cardio.minutes,
      summary: [day.name, cardio.text, why].filter(Boolean).join(" · ") };
  }
  if (!day.exercises.length || (program && slot?.kind !== "lift")) return null;
  const intro = mode === "short" ? "Shorter session. Take your usual rests." : mode === "easy" ? "Light session. No increases." : "";
  const lowOnly = recovery === "ease" || mode !== "usual";
  const summary = [intro, why, !history && !lowOnly && !input.unavailable && "Sync your lifts for weight suggestions."].filter(Boolean).join(" ");
  const targets = day.exercises.map((goal) => {
    const plan = setPlan(goal, week, today, today, recovery, input.unavailable ? [] : history ?? [], mode);
    if ((!history || input.unavailable) && !lowOnly && goal.unit !== "seconds") plan.reason = "Wait for a fresh sync before increasing weight.";
    return { goal, plan };
  });
  const guide = slot?.guide ?? { mode: "lift" as const, sets: 1, reps: "", rpe: "", restSeconds: 120 };
  const saved = program ? routineNameForDay(program.name, day.name) : undefined;
  return { date: today, mode, summary, targets, guide, lowOnly, title: day.name, saved, minutes: day.minutes };
}

export function liveCue(cue: RoutineCue | null, session: TrainingSession, date: string | null): RoutineCue | null {
  if (!cue || session.kind !== "lift") return null;
  if (cue.mode === "rest") return cue;
  if (cue.date !== date || localDateOf(session.startedAt, session.tz) !== date || !cue.targets.length) return null;
  if (!cue.title || !session.details.title || !isNamed({name:cue.title, saved:cue.saved}, session.details.title)) return null;
  // A lift resumed on another device or edited mid-session may have only some of the planned movements.
  const names = new Set(liveSets(session).map(x => exerciseKey(x.exercise)));
  const targets = cue.targets.filter(t => names.has(exerciseKey(t.goal.name)));
  return targets.length ? { ...cue, targets } : null;
}

export const targetFor = (cue: RoutineCue | null, name: string) => cue?.targets.find((x) => exerciseKey(x.goal.name) === exerciseKey(name));
/** Off-plan lifts keep their own movements. Only the day-wide safety limit carries over. */
function limitedGuide(guide: DayGuide | undefined, limit?: RecoveryLimit): DayGuide | undefined {
  if (!guide || !limit || (limit.mode === "usual" && limit.recovery !== "ease")) return guide;
  if (limit.mode === "rest") return;
  const count = (n: number) => adjustedSets(n, limit.mode, limit.recovery);
  if (guide.mode === "distance") return guide;
  if (guide.mode === "interval") return { ...guide, rounds: count(guide.rounds) };
  const reps = repRange(guide)?.low;
  return { ...guide, sets: count(guide.sets), reps: reps ? String(reps) : guide.reps,
    targets: guide.targets?.map(t => ({ ...t, sets: count(t.sets), high: t.low })) };
}
export function liveGuide(guide: DayGuide | undefined, cue: RoutineCue | null, limit?: RecoveryLimit): DayGuide | undefined {
  if (!cue) return limitedGuide(guide, limit);
  if (cue.mode === "rest") return undefined;
  const base = cue.guide ?? guide;
  if (!base || !cue.targets.length) return guide;
  if (base.mode === "distance") return base;
  if (base.mode === "interval") return { ...base, rounds: Math.min(base.rounds, ...cue.targets.map(t => t.plan.count)) };
  return { ...base, targets: cue.targets.map(({goal, plan}) => ({
    ...goal, sets: plan.count, high: cue.lowOnly ? goal.low : goal.high,
  })) };
}
