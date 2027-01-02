// Double progression: when every set of last time reached the top of the rep range, offer the next load. Bodyweight sets go up in reps first.
// Each side is judged by its own sets, and the weaker one decides. Advice only.
import type { WeightUnit } from "@/lib/health/units";
import type { DayGuide } from "@/lib/training/program-library";
import type { PriorPerformance, TrainingSet } from "@/lib/training/schema";
import { MAX_LOAD, sideCounts } from "@/lib/training/shared";

export const LOAD_STEP: Record<WeightUnit, number> = { lb: 5, kg: 2.5 };
/** Above this effort (fewer than two reps left) last time was hard enough to repeat before adding load. */
export const MAX_EFFORT = 8;
export type ProgressionHint = {
  /** Null is bodyweight alone, below 0 is help. */ load: number | null; unit: WeightUnit | null; reps: number; topReps: number; bodyweight?: true;
  /** Missing is a step up in load, `reps` one more rep with the same load, `harder` a harder movement or a first added weight. */ why?: "reps" | "harder";
  /** The side that decided, where the two had different loads. */ side?: "left" | "right";
};

/** Whether the plan's sets are there. A set for each side is one set, so one side alone makes none. */
export function plannedSetsDone(done: readonly Pick<TrainingSet, "side">[], planned: number): boolean {
  const { both, left, right } = sideCounts(done); return both + Math.min(left, right) >= planned;
}

export function repRange(guide: DayGuide | undefined): { low: number; high: number } | null {
  if (guide?.mode !== "lift" || guide.targetUnit === "seconds") return null;
  const [low, high = low] = (guide.reps.match(/\d+/g) ?? []).map(Number);
  return low === undefined || low <= 0 || high < low ? null : { low, high };
}

type PriorSet = PriorPerformance["sets"][number];
const loadOf = (s: PriorSet) => (s.bodyweight ? s.load ?? 0 : s.load);
/** The sets of one side in one figure: the load they share and the fewest reps. Null where they share none, or something is unknown. */
function oneFigure(sets: readonly PriorSet[]): { load: number; unit: WeightUnit | null; bodyweight: boolean; reps: number } | null {
  if (sets.length === 0) return null;
  const { bodyweight } = sets[0], load = loadOf(sets[0]), unit = load === 0 ? null : sets[0].unit;
  if (load === null || (!bodyweight && load <= 0) || (load !== 0 && unit === null)) return null;
  return sets.every((s) => s.bodyweight === bodyweight && loadOf(s) === load && (unit === null || s.unit === unit) && s.reps !== null)
    ? { load, unit, bodyweight, reps: Math.min(...sets.map((s) => s.reps!)) } : null;
}

/** What to try next, or null whenever the record does not clearly support it. A set with both sides together counts for each of them.
 *  `step` is how much one more weight adds. */
export function progressionHint(prior: PriorPerformance, guide: DayGuide | undefined, step = LOAD_STEP): ProgressionHint | null {
  const range = repRange(guide);
  if (guide?.mode !== "lift" || !range || prior.sets.some((s) => s.rpe !== null && s.rpe > MAX_EFFORT)) return null;
  // Imported targets require a second session and recovery data, which the one-session view lacks.
  if (guide.targets || !plannedSetsDone(prior.sets, guide.sets)) return null;
  const left = oneFigure(prior.sets.filter((s) => s.side !== "right")), right = oneFigure(prior.sets.filter((s) => s.side !== "left"));
  if (!left || !right || left.bodyweight !== right.bodyweight || (left.unit && right.unit && left.unit !== right.unit)) return null;
  const reps = Math.min(left.reps, right.reps);
  const { load, unit, bodyweight } = (left.load - right.load || left.reps - right.reps) <= 0 ? left : right;
  const hint = { load: load || null, unit, topReps: range.high, ...(bodyweight ? { bodyweight } : {}),
    ...(left.load === right.load ? {} : { side: left.load < right.load ? "left" as const : "right" as const }) };
  if (reps < range.high) return bodyweight ? { ...hint, reps: reps + 1, why: "reps" } : null;
  if (unit === null) return { ...hint, reps: range.low, why: "harder" };
  const next = load < 0 ? Math.min(0, load + step[unit]) : load + step[unit];
  return next > MAX_LOAD ? null : { ...hint, load: next || null, reps: range.low };
}
