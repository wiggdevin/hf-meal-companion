// Double progression: when every set of last time reached the top of the rep range, offer the next load. Advice only.
import type { WeightUnit } from "@/lib/health/units";
import type { DayGuide } from "@/lib/training/program-library";
import type { PriorPerformance } from "@/lib/training/schema";
import { MAX_LOAD } from "@/lib/training/shared";

export const LOAD_STEP: Record<WeightUnit, number> = { lb: 5, kg: 2.5 };
/** Above this effort (fewer than two reps left) last time was hard enough to repeat before adding load. */
const MAX_EFFORT = 8;
export type ProgressionHint = { load: number; unit: WeightUnit; reps: number; topReps: number };

export function repRange(guide: DayGuide | undefined): { low: number; high: number } | null {
  if (guide?.mode !== "lift") return null;
  const [low, high = low] = (guide.reps.match(/\d+/g) ?? []).map(Number);
  return low === undefined || low <= 0 || high < low ? null : { low, high };
}

/** The next load to offer, or null whenever the record does not clearly support one. */
export function progressionHint(prior: PriorPerformance, guide: DayGuide | undefined): ProgressionHint | null {
  const range = repRange(guide);
  if (guide?.mode !== "lift" || !range || prior.sets.length < guide.sets) return null;
  const { load, unit } = prior.sets[0];
  if (load === null || load <= 0 || unit === null) return null;
  const earned = prior.sets.every((s) => !s.bodyweight && s.load === load && s.unit === unit
    && s.reps !== null && s.reps >= range.high && (s.rpe === null || s.rpe <= MAX_EFFORT));
  const next = load + LOAD_STEP[unit];
  return earned && next <= MAX_LOAD ? { load: next, unit, reps: range.low, topReps: range.high } : null;
}
