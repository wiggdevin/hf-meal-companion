/** Deterministic synthetic series for expenditure backtests (test scenarios only). */
import {
  estimateExpenditure, fromDayNumber, KCAL_PER_KG, toDayNumber,
  type ExpenditureResult, type IntakeDay, type WeighIn,
} from "@/lib/expenditure";
import { summarizeActivity } from "@/lib/activity/summary";
import type { DailyHealthRow } from "@/lib/health/contract";
export const PRIOR_KCAL = 2130;
export const BMR_KCAL = 1372;
export const LCG_A = 1_664_525;
export const LCG_C = 1_013_904_223;
export const LCG_M = 2 ** 32;
export const START_DATE = "2026-06-01";
export const SCENARIO_DAYS = 120;
export const BASE_KG = 57.6;
export const BASE_TDEE = 2130;
export const NOISE_KG = 0.25;
export const NOISE_KCAL = 120;
export const toScenarioDay = (date: string): number => toDayNumber(date) - toDayNumber(START_DATE);
export function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, LCG_A) + LCG_C) >>> 0;
    return state / LCG_M;
  };
}
export type Scenario = {
  label: string; asOf: string; weighIns: WeighIn[]; intake: IntakeDay[]; activityRows?: DailyHealthRow[];
};
export type ScenarioArgs = {
  label: string; seed: number; days?: number;
  tdee: (d: number) => number; intake: (d: number) => number;
  artefactKg?: (d: number) => number; noiseKg?: number; noiseKcal?: number;
  logged?: (d: number) => boolean; loggedIntake?: (d: number, eatenKcal: number) => number;
  energyCoverage?: (d: number) => number; userMarkedComplete?: (d: number) => boolean;
  weighed?: (d: number) => boolean; steps?: (d: number) => number | null; activeKcal?: (d: number) => number | null;
};
export type ReplayRun = { date: string; result: ExpenditureResult };
const emptyHealthRow = (local_date: string, steps: number | null, active_kcal: number | null = null): DailyHealthRow => ({
  local_date, steps, active_kcal, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {},
});
export function buildScenario(args: ScenarioArgs): Scenario {
  const days = args.days ?? SCENARIO_DAYS;
  const noise = lcg(args.seed);
  const logged = args.logged ?? (() => true);
  const weighed = args.weighed ?? (() => true);
  const artefact = args.artefactKg ?? (() => 0);
  const noiseKg = args.noiseKg ?? NOISE_KG;
  const noiseKcal = args.noiseKcal ?? NOISE_KCAL;
  const weighIns: WeighIn[] = [];
  const intake: IntakeDay[] = [];
  const activityRows: DailyHealthRow[] = [];
  let trueKg = BASE_KG;
  const start = toDayNumber(START_DATE);
  for (let d = 0; d < days; d += 1) {
    const date = fromDayNumber(start + d);
    const eaten = args.intake(d);
    const recorded = logged(d)
      ? { date, kcal: Math.round(eaten + (noise() - 0.5) * 2 * noiseKcal), energyCoverage: 1 }
      : { date, kcal: Math.round(eaten * 0.35), energyCoverage: 0.5 };
    intake.push({
      ...recorded,
      ...(args.loggedIntake ? { kcal: Math.round(args.loggedIntake(d, eaten)) } : {}),
      ...(args.energyCoverage ? { energyCoverage: args.energyCoverage(d) } : {}),
      ...(args.userMarkedComplete ? { userMarkedComplete: args.userMarkedComplete(d) } : {}),
    });
    if (weighed(d)) {
      const reading = trueKg + artefact(d) + (noise() - 0.5) * 2 * noiseKg;
      weighIns.push({ date, kg: Math.round(reading * 1000) / 1000 });
    }
    if (args.steps || args.activeKcal) activityRows.push(emptyHealthRow(date, args.steps?.(d) ?? null, args.activeKcal?.(d) ?? null));
    trueKg += (eaten - args.tdee(d)) / KCAL_PER_KG;
  }
  return { label: args.label, asOf: fromDayNumber(start + days), weighIns, intake, ...(activityRows.length ? { activityRows } : {}) };
}
export const steadyState = () => buildScenario({ label: "steady state", seed: 1001, tdee: () => BASE_TDEE, intake: () => BASE_TDEE });
export const waterSwing = () => {
  const swing = [0.5, 1.5, 0.5];
  return buildScenario({
    label: "1.5 kg water swing over 3 days", seed: 1002, noiseKg: 0,
    tdee: () => BASE_TDEE, intake: () => BASE_TDEE,
    artefactKg: (d) => (d >= 70 && d < 73 ? swing[d - 70] : 0),
  });
};
export const waterSwingControl = () => buildScenario({
  label: "1.5 kg water swing over 3 days — matched control", seed: 1002, noiseKg: 0,
  tdee: () => BASE_TDEE, intake: () => BASE_TDEE,
});
export const cycleSwing = () => buildScenario({
  label: "±0.8 kg on a 28-day cycle", seed: 1003, noiseKg: 0,
  tdee: () => BASE_TDEE, intake: () => BASE_TDEE,
  artefactKg: (d) => 0.8 * Math.sin((2 * Math.PI * d) / 28),
});
export const trainingStep = () => buildScenario({
  label: "+250 kcal/day step", seed: 1004, tdee: (d) => BASE_TDEE + (d >= 60 ? 250 : 0), intake: () => BASE_TDEE,
});
export const rampUp = () => buildScenario({
  label: "+15 kcal/day/week ramp", seed: 1005, tdee: (d) => BASE_TDEE + (d >= 60 ? ((d - 60) * 15) / 7 : 0), intake: () => BASE_TDEE,
});
export const underLogging = () => buildScenario({
  label: "under-logging: 3 qualified days a week", seed: 1006, tdee: () => BASE_TDEE, intake: () => BASE_TDEE,
  logged: (d) => d < 80 || d % 7 < 3,
});
export const SCENARIOS: readonly Scenario[] = [
  steadyState(), waterSwing(), cycleSwing(), trainingStep(), rampUp(), underLogging(),
];
export function intakeErrorScenarios() {
  const common = { seed: 3000, noiseKg: 0, noiseKcal: 0, tdee: () => BASE_TDEE, intake: () => BASE_TDEE };
  const random = lcg(3003);
  const incomplete = (day: number) => day % 5 === 4;
  return {
    control: buildScenario({ ...common, label: "intake-error matched control" }),
    constantBias: buildScenario({ ...common, label: "constant −15 % logged intake", loggedIntake: (_, e) => e * 0.85 }),
    methodSwitch: buildScenario({ ...common, label: "−15 % logging bias from day 45", loggedIntake: (d, e) => (d >= 45 ? e * 0.85 : e) }),
    randomError: buildScenario({ ...common, label: "seeded uniform ±120 kcal log error", loggedIntake: (_, e) => e + (random() - 0.5) * 240 }),
    omittedFat: buildScenario({ ...common, label: "120 kcal/day cooking fat omitted", loggedIntake: (_, e) => e - 120 }),
    falseComplete: buildScenario({
      ...common, label: "20 % falsely complete; 600 kcal omitted",
      loggedIntake: (d, e) => e - (incomplete(d) ? 600 : 0),
      energyCoverage: (d) => (incomplete(d) ? 0.5 : 1), userMarkedComplete: () => true,
    }),
    incompleteControl: buildScenario({
      ...common, label: "same 20 % incomplete; marked honestly",
      loggedIntake: (d, e) => e - (incomplete(d) ? 600 : 0),
      energyCoverage: (d) => (incomplete(d) ? 0.5 : 1), userMarkedComplete: (d) => !incomplete(d),
    }),
  };
}
export function replayScenario(
  scenario: Scenario,
  opts: { seedKcal?: number; bmrKcal?: number; from?: number; marksStartedOn?: string | null } = {},
): ReplayRun[] {
  const seedKcal = opts.seedKcal ?? PRIOR_KCAL;
  const bmrKcal = opts.bmrKcal ?? BMR_KCAL;
  const runs: ReplayRun[] = [];
  const end = toDayNumber(scenario.asOf);
  for (let day = toDayNumber(START_DATE) + (opts.from ?? 1); day <= end; day += 1) {
    const asOf = fromDayNumber(day);
    runs.push({
      date: asOf,
      result: estimateExpenditure({
        asOf, seedKcal, bmrKcal, marksStartedOn: opts.marksStartedOn ?? null,
        weighIns: scenario.weighIns.filter((w) => toDayNumber(w.date) < day),
        intake: scenario.intake.filter((i) => toDayNumber(i.date) < day),
        activityContext: scenario.activityRows ? summarizeActivity(scenario.activityRows, asOf, "UTC") : undefined,
      }),
    });
  }
  return runs;
}
