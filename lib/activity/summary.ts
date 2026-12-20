// Pure 7-day vs 28-day step and active-energy context summary (zero automatic calorie adjustment).
import type { DailyHealthRow } from "@/lib/health/contract";

export const ACTIVITY_CONTEXT_VERSION = "activity-1.0.0" as const;
export const [ACTIVITY_CURRENT_DAYS, ACTIVITY_BASELINE_DAYS, ACTIVITY_CURRENT_MIN_DAYS, ACTIVITY_BASELINE_MIN_DAYS] = [7, 28, 5, 14];
export const [ACTIVITY_DEVIATION_THRESHOLD_PCT, ACTIVITY_MIN_ABSOLUTE_DELTA_STEPS, ACTIVE_ENERGY_MIN_DAYS] = [0.25, 1_500, 3];
export const [APPLE_SYNC_STALE_HOURS, ACTIVITY_TARGET_KCAL_COEFFICIENT, ACTIVITY_TARGET_KCAL_CAP] = [36, 0, 0];

type ActivityBand = "insufficient" | "usual" | "lower" | "higher";
export type ActivityContextV1 = {
  version: typeof ACTIVITY_CONTEXT_VERSION; asOf: string; timeZone: string;
  currentStepsAvg: number | null; currentDays: number; baselineStepsAvg: number | null; baselineDays: number;
  deviationPct: number | null; band: ActivityBand; activeKcal7dAvg: number | null; activeKcalDays: number;
  residualKcal: number | null; smoothing: "base" | "corroborated"; targetAdjustmentKcal: 0;
};

const DAY_MS = 86_400_000;
const dayNumber = (date: string) => { const [y, m, d] = date.slice(0, 10).split("-").map(Number); return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS); };
const average = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((s, v) => s + v, 0) / xs.length);
const valuesInWindow = (rows: DailyHealthRow[], asOfDay: number, minAge: number, maxAge: number, select: (row: DailyHealthRow) => number | null) =>
  rows.flatMap((row) => { const age = asOfDay - dayNumber(row.local_date); const v = select(row); return age >= minAge && age <= maxAge && v !== null ? [v] : []; });
const activityBand = (current: number, baseline: number): ActivityBand => {
  const [dev, delta] = [(current - baseline) / baseline, current - baseline];
  return dev < -ACTIVITY_DEVIATION_THRESHOLD_PCT && delta <= -ACTIVITY_MIN_ABSOLUTE_DELTA_STEPS ? "lower"
    : dev > ACTIVITY_DEVIATION_THRESHOLD_PCT && delta >= ACTIVITY_MIN_ABSOLUTE_DELTA_STEPS ? "higher" : "usual";
};

export function summarizeActivity(rows: DailyHealthRow[], asOf: string, timeZone: string): ActivityContextV1 {
  const asOfDay = dayNumber(asOf);
  const currentSteps = valuesInWindow(rows, asOfDay, 1, ACTIVITY_CURRENT_DAYS, (r) => r.steps);
  const baselineSteps = valuesInWindow(rows, asOfDay, ACTIVITY_CURRENT_DAYS + 1, ACTIVITY_CURRENT_DAYS + ACTIVITY_BASELINE_DAYS, (r) => r.steps);
  const activeKcal = valuesInWindow(rows, asOfDay, 1, ACTIVITY_CURRENT_DAYS, (r) => r.active_kcal);
  const [currentStepsAvg, baselineStepsAvg] = [average(currentSteps), average(baselineSteps)];
  const hasCoverage = currentSteps.length >= ACTIVITY_CURRENT_MIN_DAYS && baselineSteps.length >= ACTIVITY_BASELINE_MIN_DAYS && baselineStepsAvg !== null && baselineStepsAvg !== 0;
  return {
    version: ACTIVITY_CONTEXT_VERSION, asOf, timeZone, currentStepsAvg, currentDays: currentSteps.length,
    baselineStepsAvg, baselineDays: baselineSteps.length,
    deviationPct: hasCoverage && currentStepsAvg !== null ? (currentStepsAvg - baselineStepsAvg) / baselineStepsAvg : null,
    band: hasCoverage && currentStepsAvg !== null ? activityBand(currentStepsAvg, baselineStepsAvg) : "insufficient",
    activeKcal7dAvg: activeKcal.length >= ACTIVE_ENERGY_MIN_DAYS ? average(activeKcal) : null,
    activeKcalDays: activeKcal.length, residualKcal: null, smoothing: "base", targetAdjustmentKcal: 0,
  };
}
