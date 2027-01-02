// The prescription stays separate from recorded sets. The next load needs complete evidence on two different dates.
import type { WeightUnit } from "@/lib/health/units";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { setsInWeek } from "@/lib/training/imported-guide";
import type { ExerciseTarget } from "@/lib/training/program-library";
import { LOAD_STEP, MAX_EFFORT } from "@/lib/training/progression";
import type { LiftedExercise } from "@/lib/training/schema";
import { exerciseKey, MAX_LOAD } from "@/lib/training/shared";
import type { Trained } from "@/lib/training/trained";

export type WorkoutMode = "usual" | "easy" | "short" | "rest";
export const dayMode = (mode: WorkoutMode, date: string, today: string): WorkoutMode => date === today ? mode : "usual";
export type Recovery = "hold" | "ease" | "normal" | "unknown";
/** Derived on a single date only, never saved as the original prescription. */
export type WorkoutTarget = ExerciseTarget & { weekly?: boolean; holdLoad?: boolean; bodyweightOnly?: boolean; progressionHigh?:number };
export type WorkoutDay = { weekday: number; name: string; kind: "lift" | "cardio" | "rest"; minutes: number; exercises: WorkoutTarget[]; note: string };
type Session = Pick<Trained, "kind" | "date" | "lifts">;
type Plan = { count: number; reps: number[]; load: string | null; unit?: WeightUnit | null; value?:number|null; reason: string };

/** Unmatched sides, warm-ups mixed with work sets, or changing weights make a straight-set comparison unsafe. */
function performance(sets: LiftedExercise["sets"], goal: WorkoutTarget) {
  const head = sets[0];
  if (!head || (goal.bodyweightOnly && !head.bodyweight) || sets.some((s) => s.bodyweight !== head.bodyweight || s.load !== head.load || s.unit !== head.unit ||
    s.reps === null || s.reps < goal.low || (s.rpe !== null && s.rpe > MAX_EFFORT))) return null;
  const both = sets.filter((s) => !s.side), left = sets.filter((s) => s.side === "left"), right = sets.filter((s) => s.side === "right");
  if ((both.length && (left.length || goal.unit==="per side")) || left.length !== right.length) return null;
  // Train asks for effort only after both sides. Each pair needs one recorded effort and neither may be too hard.
  if (both.some((s) => s.rpe === null) || left.some((s, i) => s.rpe === null && right[i].rpe === null)) return null;
  const reps = both.length ? both.map((s) => s.reps!) : left.map((s, i) => Math.min(s.reps!, right[i].reps!));
  const top = reps.length === goal.sets && reps.every((r) => r >= (goal.progressionHigh ?? goal.high));
  if (head.bodyweight && !head.load) return { reps, top, load: null, unit: null, label: "Bodyweight" };
  if (!head.unit || head.load === null || head.load <= 0 || head.load > MAX_LOAD || head.bodyweight) return null;
  return { reps, top, load: head.load, unit: head.unit, label: `${head.load} ${head.unit}` };
}

/** Same volume limit for a scheduled exercise and a different lift chosen on a reduced day. */
export function adjustedSets(full: number, mode: WorkoutMode, recovery: Recovery) {
  if (mode === "rest") return 0;
  const ease = recovery === "ease" || mode === "easy";
  return Math.max(1, Math.min(full - Number(ease), mode === "short" ? Math.ceil(full / 2) : full));
}

/** Only today's targets can use today's signal. Future weeks retain the printed range until that day arrives. */
export function setPlan(goal: WorkoutTarget, week: number, date: string, today: string, recovery: Recovery, sessions: readonly Session[], mode: WorkoutMode = "usual"): Plan {
  const current = date === today, choice = dayMode(mode, date, today), easing = current && (recovery === "ease" || choice === "easy");
  if (choice === "rest") return { count: 0, load: null, reps: [], reason: "Rest today. Leave this session for another day." };
  const full = goal.weekly ? goal.sets : setsInWeek(goal.sets, week);
  const count = adjustedSets(full, choice, current ? recovery : "unknown");
  const base = (reason: string): Plan => ({ count, load: null, reps: [], reason });
  if (!current) return base("");
  if (easing || choice === "short") return {
    count, load: null, reps: Array(count).fill(goal.low),
    reason: easing ? "Keep it easy or rest. Use the low end if comfortable." : "Short session. Keep the weight comfortable and take your usual rests.",
  };
  if (goal.unit === "seconds") return base("Time each hold. Stop before form slips.");
  if (goal.holdLoad) return base("Use the edited target and keep the load comfortable.");
  const key = exerciseKey(goal.name), since = shiftCalendarDay(today, -28);
  const matches = sessions.filter((s) => s.kind === "lift" && s.date >= since && s.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((s) => {
      const moved = s.lifts?.find((x) => exerciseKey(x.exercise) === key);
      return moved || s.lifts === null ? [{ date: s.date, stats: moved && performance(moved.sets, goal) }] : [];
    });
  const [one, two] = matches, last = one?.stats;
  if (!one) return base("No recent sets. Start light and record the weight, reps and effort.");
  if (one.date === today) return base("A lift is already logged today. Check Train before repeating.");
  if (!last || last.reps.length !== count) return base("No comparable full set record. Start light and log each set with effort.");
  const hold = (reason: string): Plan => ({ count, load: last.label, unit: last.unit, value:last.load, reps: last.reps.map((n) => Math.min(n, goal.high)), reason });
  if (recovery !== "normal" || week === 1) return hold("Stay at or below your last comfortable effort.");
  const prev = two?.stats;
  // The two successes must each be the only entry for that exercise on their date.
  // A third row on the second date could be a failed session or a duplicate sync.
  if (last.top && prev?.top && one.date !== two.date && two.date !== matches[2]?.date && last.load === prev.load && last.unit === prev.unit && last.unit) {
    const step = LOAD_STEP[last.unit], next = Math.round((last.load + step) * 100) / 100;
    // Skip a standard plate jump if it would add over 10% or exceed the logger's ceiling.
    if (step <= last.load * 0.1 && next <= MAX_LOAD) return {
      count, load: `${next} ${last.unit}`, unit: last.unit, value:next, reps: Array(count).fill(goal.low),
      reason: `Top reps twice at ${last.label}. Try one small increase only if comfortable.`,
    };
    return hold("Repeat the load. A standard increase would be too big.");
  }
  const next = hold(last.load === null ? "Keep the movement controlled. Stop with two reps left." : "Repeat the load until you reach the top twice with two reps left.");
  const at = next.reps.findIndex((r) => r < goal.high);
  if (at >= 0) {
    next.reps[at]++;
    next.reason = "Try one extra rep on one set. Stop with two reps left.";
  }
  return next;
}
