import type { ProposedTargets } from "@/lib/api-types";
import { estimateExpenditure, fromDayNumber, toDayNumber } from "@/lib/expenditure";
import { buildScenario, replayScenario, START_DATE, toScenarioDay, type Scenario }
  from "@/lib/expenditure.fixtures";

type ScenarioOptions = Parameters<typeof buildScenario>[0];

export const AS_OF = "2026-09-11";
export const daysAgo = (days: number, asOf = AS_OF) => fromDayNumber(toDayNumber(asOf) - days);
export const dayDelta = (runs: ReturnType<typeof replayScenario>, day: number) => {
  const r = runs.find((x) => toScenarioDay(x.date) === day);
  if (!r) throw new Error(`missing replay day ${day}`);
  return r.result;
};
export const flat = (label: string, seed: number, kcal: number, over: Partial<ScenarioOptions> = {}) =>
  buildScenario({ label, seed, noiseKg: 0, noiseKcal: 0, tdee: () => kcal, intake: () => kcal, ...over });
export const sine = (amp: number, period: number, phase = 0) =>
  (d: number) => amp * Math.sin((2 * Math.PI * (d + phase)) / period);
export const proposed = (over: Partial<ProposedTargets> = {}): ProposedTargets => ({
  kcalTrain: 2250, kcalRest: 1800, proteinG: 135, fatG: 85, carbG: 210,
  deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false, ...over,
});
export const activityCtx = (over: Record<string, unknown> = {}) => ({
  version: "activity-1.0.0", asOf: "2026-09-20", timeZone: "America/Denver", currentStepsAvg: 3200,
  currentDays: 6, baselineStepsAvg: 8000, baselineDays: 24, deviationPct: -0.6, band: "lower",
  activeKcal7dAvg: 520, activeKcalDays: 6, residualKcal: -40, smoothing: "corroborated",
  targetAdjustmentKcal: 0, ...over,
});
export const EXP2_NULLS = {
  phase: null, tdeeLowKcal: null, tdeeHighKcal: null, dataWeight: null, seedSource: null,
  proposalEligible: null, reviewFlag: null, fluidCycleDays: null,
};
export function night(scenario: Scenario, day: number, seedKcal = 2130, bmrKcal = 1372) {
  const end = toDayNumber(START_DATE) + day;
  return estimateExpenditure({
    asOf: fromDayNumber(end), seedKcal, bmrKcal,
    weighIns: scenario.weighIns.filter((w) => toDayNumber(w.date) < end),
    intake: scenario.intake.filter((i) => toDayNumber(i.date) < end),
  });
}
export function withEnv<T>(patch: Record<string, string | undefined>, fn: () => T): T {
  const saved = Object.fromEntries(Object.keys(patch).map((k) => [k, process.env[k]]));
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try {
    const out = fn();
    if (out instanceof Promise) return out.finally(restore) as T;
    restore();
    return out;
  } catch (err) { restore(); throw err; }
}
