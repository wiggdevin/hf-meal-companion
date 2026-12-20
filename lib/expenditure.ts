/** Pure advisory expenditure engine (`exp-3.1.0`): static seed → adaptive Theil–Sen estimate. */
import type { ActivityContextV1 } from "@/lib/activity/summary";
import { lineAt, median, theilSen, type DayWeight } from "@/lib/expenditure-slope";
import { CYCLE_MIN_SPAN_DAYS, CYCLE_WINDOW_DAYS, cycleAwareSlope } from "@/lib/expenditure-cycle";
export const ENGINE_VERSION = "exp-3.1.0";
export const KCAL_PER_KG = 7700, ROUND_KCAL = 10, MIN_ENERGY_COVERAGE = 0.95, MIN_QUALIFIED_KCAL = 1000;
export const SHORT_WINDOW_DAYS = 14, LONG_WINDOW_DAYS = 28, SHORT_MIN_QUALIFIED = 10, SHORT_MIN_WEIGH_DAYS = 6, SHORT_MIN_SPAN_DAYS = 11;
export const LONG_MIN_QUALIFIED = 14, LONG_MIN_WEIGH_DAYS = 12, LONG_MIN_SPAN_DAYS = 24, LONG_MIN_PER_WEEK_BLOCK = 2, MAX_STALE_DAYS = 2;
export const FADE_START_DAYS = 14, FADE_LENGTH_DAYS = 28, PROPOSAL_MIN_QUALIFIED_28 = 21, PROPOSAL_MIN_CALENDAR_DAYS = 28;
export const AGREEMENT_MIN_KCAL = 150, AGREEMENT_PCT = 0.08, CLEAN_HISTORY_DAYS = 7, MAX_HALF_WIDTH_KCAL = 200, MAX_HALF_WIDTH_PCT = 0.1;
export const FAR_FROM_SEED_PCT = 0.35, FLAG_RELEASE_DAYS = 14, BMR_LOW = 0.9, BMR_HIGH = 2.2;
export const MIN_HALF_WIDTH_KCAL = 150, SEED_HALF_WIDTH_PCT = 0.15, RANGE_HISTORY_DAYS = 14, HELD_LOOKBACK_DAYS = 28;
export const CYCLE_PERSIST_NIGHTS: readonly number[] = [14, 28], CYCLE_PERIOD_TOLERANCE_DAYS = 3;
export const POST_STEP_DAYS = 28, WEIGH_EPISODE_GAP_DAYS = 14, CYCLE_MIN_QUALIFIED = 28, PRE_CYCLE_MAX_WEIGHT = 0.5;
export type WeighIn = { date: string; kg: number };
export type IntakeDay = { date: string; kcal: number; energyCoverage: number; userMarkedComplete?: boolean };
export type ExpenditureStatus = "burn_in" | "held" | "estimating" | "blocked";
export type ExpenditurePhase = "starting" | "provisional" | "adaptive";
export type ReviewFlag = "far_from_seed" | "bmr_bounds";
export type ExpenditureInput = {
  asOf: string; weighIns: WeighIn[]; intake: IntakeDay[]; seedKcal: number; bmrKcal: number;
  marksStartedOn?: string | null; activityContext?: ActivityContextV1;
};
export type ExpenditureResult = {
  status: ExpenditureStatus; phase: ExpenditurePhase; tdeeKcal: number | null; tdeeLowKcal: number | null; tdeeHighKcal: number | null;
  dataWeight: number; proposalEligible: boolean; reviewFlag: ReviewFlag | null; fluidCycleDays: number | null;
  observedShortKcal: number | null; observedLongKcal: number | null; weightTrendKg: number | null; intakeAvgKcal: number | null;
  intakeCompleteness: number; weighInCompleteness: number; qualifiedDays: number; weighInCount: number; confidence: number;
  reason: string | null; engineVersion: string; learningDaysRemaining: number; activityContext?: ActivityContextV1;
};
export type Observation = {
  valid: boolean; kcal: number | null; intakeAvgKcal: number | null; trendKg: number | null; qualified: number; weighDays: number;
  reason: string | null; cycleDays?: number | null; seasonalAt?: (day: number) => number; stepDay?: number | null;
};
type Series = { qualifiedKcal: Map<number, number>; weightKg: Map<number, number>; longCache: Map<number, Observation> };
const MS_PER_DAY = 86_400_000;
const clampToBmr = (value: number, bmrKcal: number) => Math.min(BMR_HIGH * bmrKcal, Math.max(BMR_LOW * bmrKcal, value));
const band = (center: number, halfWidth: number) => ({ tdeeLowKcal: roundKcal(center - halfWidth), tdeeHighKcal: roundKcal(center + halfWidth) });
export const toDayNumber = (date: string): number => {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
};
export const fromDayNumber = (dayNumber: number): string => {
  const d = new Date(dayNumber * MS_PER_DAY);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
};
export function isQualifiedDay(day: IntakeDay, asOf: string, marksStartedOn: string | null = null): boolean {
  if (!Number.isFinite(day.kcal) || !Number.isFinite(day.energyCoverage)) return false;
  if (day.kcal < MIN_QUALIFIED_KCAL || toDayNumber(day.date) >= toDayNumber(asOf)) return false;
  if (day.userMarkedComplete === true) return true;
  return (marksStartedOn === null || toDayNumber(day.date) < toDayNumber(marksStartedOn)) && day.energyCoverage >= MIN_ENERGY_COVERAGE;
}
export const clause = (text: string | null | undefined): string => text ? text.charAt(0).toLowerCase() + text.slice(1) : "";
export const roundKcal = (value: number): number => Math.round(value / ROUND_KCAL) * ROUND_KCAL;
export const startingRange = (seedKcal: number): { tdeeLowKcal: number; tdeeHighKcal: number } =>
  band(seedKcal, Math.max(MIN_HALF_WIDTH_KCAL, SEED_HALF_WIDTH_PCT * seedKcal));
/** True once the current weigh-in run (broken by > WEIGH_EPISODE_GAP_DAYS) spans CYCLE_MIN_SPAN_DAYS. */
export function cycleCheckable(series: Series, endDay: number): boolean {
  const days = [...series.weightKg.keys()].filter((day) => day < endDay).sort((a, b) => a - b);
  if (!days.length) return false;
  let start = days[0];
  for (let i = 1; i < days.length; i += 1) if (days[i] - days[i - 1] > WEIGH_EPISODE_GAP_DAYS) start = days[i];
  return endDay - 1 - start >= CYCLE_MIN_SPAN_DAYS;
}
const weightOn = (series: Series, endDay: number, lifetime: number) =>
  cycleCheckable(series, endDay) ? dataWeightFor(lifetime) : Math.min(dataWeightFor(lifetime), PRE_CYCLE_MAX_WEIGHT);
export function observeLong(series: Series, endDay: number): Observation {
  const cached = series.longCache.get(endDay);
  if (cached) return cached;
  const result = observeLongUncached(series, endDay);
  series.longCache.set(endDay, result);
  return result;
}
function observeLongUncached(series: Series, endDay: number): Observation {
  const plain = observe(series, endDay, LONG_WINDOW_DAYS);
  if (!plain.valid) return plain;
  const points: DayWeight[] = [], kcal: number[] = [];
  for (let day = endDay - CYCLE_WINDOW_DAYS; day < endDay; day += 1) {
    const kg = series.weightKg.get(day); if (kg !== undefined) points.push({ day, kg });
    const intake = series.qualifiedKcal.get(day); if (intake !== undefined) kcal.push(intake);
  }
  if (kcal.length < CYCLE_MIN_QUALIFIED || !points.length || endDay - points[points.length - 1].day > MAX_STALE_DAYS) return plain;
  const fit = cycleAwareSlope(points, endDay - 1);
  if (!fit || fit.periodDays === null) return plain;
  const intakeAvgKcal = kcal.reduce((s, v) => s + v, 0) / kcal.length;
  return {
    valid: true, intakeAvgKcal, qualified: plain.qualified, weighDays: plain.weighDays,
    kcal: intakeAvgKcal - fit.slopeKgPerDay * KCAL_PER_KG, trendKg: fit.trendKg, reason: null,
    cycleDays: fit.periodDays, seasonalAt: fit.seasonalAt, stepDay: fit.stepDay,
  };
}
function seriesOf(input: ExpenditureInput): Series {
  const marks = input.marksStartedOn ?? null, asOfDay = toDayNumber(input.asOf);
  const qualifiedKcal = new Map<number, number>(), readings = new Map<number, number[]>();
  for (const day of input.intake) if (isQualifiedDay(day, input.asOf, marks)) qualifiedKcal.set(toDayNumber(day.date), day.kcal);
  for (const w of input.weighIns) {
    if (!Number.isFinite(w.kg) || w.kg <= 0) continue;
    const day = toDayNumber(w.date);
    if (day < asOfDay) readings.set(day, [...(readings.get(day) ?? []), w.kg]);
  }
  const weightKg = new Map<number, number>();
  for (const [day, values] of readings) weightKg.set(day, median(values));
  return { qualifiedKcal, weightKg, longCache: new Map() };
}
export function observe(series: Series, endDay: number, windowDays: number, seasonalAt?: (day: number) => number): Observation {
  const start = endDay - windowDays, kcal: number[] = [], points: DayWeight[] = [];
  for (let day = start; day < endDay; day += 1) {
    const intake = series.qualifiedKcal.get(day); if (intake !== undefined) kcal.push(intake);
    const kg = series.weightKg.get(day); if (kg !== undefined) points.push({ day, kg: kg - (seasonalAt ? seasonalAt(day) : 0) });
  }
  const long = windowDays === LONG_WINDOW_DAYS;
  const [minQualified, minWeigh, minSpan] = long
    ? [LONG_MIN_QUALIFIED, LONG_MIN_WEIGH_DAYS, LONG_MIN_SPAN_DAYS]
    : [SHORT_MIN_QUALIFIED, SHORT_MIN_WEIGH_DAYS, SHORT_MIN_SPAN_DAYS];
  const intakeAvgKcal = kcal.length ? kcal.reduce((s, v) => s + v, 0) / kcal.length : null;
  const empty = { valid: false, kcal: null, trendKg: null, intakeAvgKcal, qualified: kcal.length, weighDays: points.length };
  if (kcal.length < minQualified) return { ...empty, reason: `${kcal.length} of ${minQualified} counted days in the last ${windowDays}` };
  if (points.length < minWeigh) return { ...empty, reason: `${points.length} of ${minWeigh} weigh-in days in the last ${windowDays}` };
  const span = points[points.length - 1].day - points[0].day;
  if (span < minSpan) return { ...empty, reason: `Weigh-ins cover ${span} of ${minSpan} days` };
  if (endDay - points[points.length - 1].day > MAX_STALE_DAYS) return { ...empty, reason: "No weigh-in in the last 2 days" };
  if (long) {
    for (let block = 0; block < 4; block += 1) {
      const from = start + block * 7;
      if (points.filter((p) => p.day >= from && p.day < from + 7).length < LONG_MIN_PER_WEEK_BLOCK) {
        return { ...empty, reason: "Weigh-ins are bunched — at least 2 a week are needed" };
      }
    }
  }
  const line = theilSen(points);
  if (!line) return { ...empty, reason: "Weight trend not defined" };
  return {
    valid: true, intakeAvgKcal, qualified: kcal.length, weighDays: points.length,
    kcal: (intakeAvgKcal as number) - line.slopeKgPerDay * KCAL_PER_KG, trendKg: lineAt(line, endDay - 1), reason: null,
  };
}
const withinAgreement = (a: Observation, long: Observation) =>
  Math.abs((a.kcal as number) - (long.kcal as number)) <= Math.max(AGREEMENT_MIN_KCAL, AGREEMENT_PCT * (long.kcal as number));
function agrees(series: Series, endDay: number, short: Observation, long: Observation): boolean {
  if (long.valid && long.seasonalAt) {
    short = observe(series, endDay, SHORT_WINDOW_DAYS, long.seasonalAt);
    const recent = observe(series, endDay, LONG_WINDOW_DAYS, long.seasonalAt);
    if (!recent.valid || !withinAgreement(recent, long)) return false;
  }
  return short.valid && long.valid && withinAgreement(short, long);
}
function lifetimeQualifiedBefore(series: Series, endDay: number): number {
  let count = 0;
  for (const day of series.qualifiedKcal.keys()) if (day < endDay) count += 1;
  return count;
}
export const dataWeightFor = (lifetimeQualified: number): number =>
  Math.min(1, Math.max(0, (lifetimeQualified - FADE_START_DAYS) / FADE_LENGTH_DAYS));
function pointOn(series: Series, endDay: number, seed: number): number | null {
  const lifetime = lifetimeQualifiedBefore(series, endDay);
  if (lifetime < FADE_START_DAYS) return null;
  const long = observeLong(series, endDay);
  const short = long.valid ? null : observe(series, endDay, SHORT_WINDOW_DAYS);
  const observed = long.valid ? long.kcal : short?.valid ? short.kcal : null;
  return observed === null ? null : seed + weightOn(series, endDay, lifetime) * (observed - seed);
}
function everObserved(series: Series, endDay: number, seed: number): boolean {
  const nights = new Set<number>();
  for (const day of series.weightKg.keys()) for (let k = 1; k <= MAX_STALE_DAYS; k += 1) if (day + k < endDay) nights.add(day + k);
  return [...nights].sort((a, b) => b - a).some((night) => pointOn(series, night, seed) !== null);
}
function farFromSeedFlag(series: Series, endDay: number, seed: number): boolean {
  const long = observeLong(series, endDay);
  if (!long.valid || Math.abs((long.kcal as number) - seed) <= FAR_FROM_SEED_PCT * seed) return false;
  for (let k = 0; k < FLAG_RELEASE_DAYS; k += 1) {
    const day = endDay - k;
    if (!agrees(series, day, observe(series, day, SHORT_WINDOW_DAYS), observeLong(series, day))) return true;
  }
  return false;
}
export function estimateExpenditure(input: ExpenditureInput): ExpenditureResult {
  const { asOf, seedKcal: seed, bmrKcal } = input;
  const today = toDayNumber(asOf), series = seriesOf(input);
  const lifetime = lifetimeQualifiedBefore(series, today), dataWeight = weightOn(series, today, lifetime);
  const short = observe(series, today, SHORT_WINDOW_DAYS), long = observeLong(series, today);
  const firstQualified = Math.min(...series.qualifiedKcal.keys());
  const base = {
    dataWeight, confidence: dataWeight,
    observedShortKcal: short.valid ? Math.round(short.kcal as number) : null,
    observedLongKcal: long.valid ? Math.round(long.kcal as number) : null,
    fluidCycleDays: long.valid ? long.cycleDays ?? null : null,
    intakeAvgKcal: (long.valid ? long : short).intakeAvgKcal,
    intakeCompleteness: Math.min(short.qualified / SHORT_WINDOW_DAYS, 1),
    weighInCompleteness: Math.min(short.weighDays / SHORT_WINDOW_DAYS, 1),
    qualifiedDays: long.qualified, weighInCount: long.weighDays, engineVersion: ENGINE_VERSION,
    learningDaysRemaining: Math.max(0, FADE_START_DAYS - lifetime, PROPOSAL_MIN_QUALIFIED_28 - long.qualified, LONG_MIN_WEIGH_DAYS - long.weighDays),
    activityContext: input.activityContext ? { ...input.activityContext, residualKcal: null, smoothing: "base" as const, targetAdjustmentKcal: 0 as const } : undefined,
  };
  const idle = (
    status: ExpenditureStatus, phase: ExpenditurePhase, tdeeKcal: number | null,
    range: { tdeeLowKcal: number; tdeeHighKcal: number }, reason: string,
  ): ExpenditureResult => ({ ...base, ...range, status, phase, tdeeKcal, proposalEligible: false, reviewFlag: null, weightTrendKg: null, reason });
  if (lifetime < FADE_START_DAYS) {
    return idle("burn_in", "starting", null, startingRange(seed), `Starting estimate — learning from your days, ${lifetime} of ${FADE_START_DAYS} counted`);
  }
  const observation = long.valid ? long : short.valid ? short : null;
  if (!observation) {
    const why = clause(short.reason ?? long.reason);
    for (let k = 1; k <= HELD_LOOKBACK_DAYS; k += 1) {
      const previous = pointOn(series, today - k, seed);
      if (previous === null) continue;
      const shown = clampToBmr(previous, bmrKcal);
      return idle("held", "provisional", roundKcal(shown),
        band(shown, Math.max(MIN_HALF_WIDTH_KCAL, SEED_HALF_WIDTH_PCT * seed * (1 - dataWeight))), `Holding the last estimate — ${why}`);
    }
    return everObserved(series, today, seed)
      ? idle("held", "provisional", roundKcal(seed), startingRange(seed), `Holding the starting estimate — ${why}`)
      : idle("burn_in", "starting", null, startingRange(seed), `Starting estimate — ${why}`);
  }
  const raw = seed + dataWeight * ((observation.kcal as number) - seed);
  const clamped = clampToBmr(raw, bmrKcal);
  const reviewFlag: ReviewFlag | null = clamped !== raw ? "bmr_bounds" : farFromSeedFlag(series, today, seed) ? "far_from_seed" : null;
  let halfWidth = Math.max(MIN_HALF_WIDTH_KCAL, (1 - dataWeight) * SEED_HALF_WIDTH_PCT * seed);
  const bandShort = long.valid && long.seasonalAt ? observe(series, today, SHORT_WINDOW_DAYS, long.seasonalAt) : short;
  if (bandShort.valid && long.valid) halfWidth = Math.max(halfWidth, Math.abs((bandShort.kcal as number) - (long.kcal as number)));
  if (long.valid) for (let k = 1; k <= RANGE_HISTORY_DAYS; k += 1) {
    const earlier = observeLong(series, today - k);
    if (earlier.valid) halfWidth = Math.max(halfWidth, Math.abs((long.kcal as number) - (earlier.kcal as number)));
  }
  const phase: ExpenditurePhase = long.valid ? "adaptive" : "provisional";
  const ineligible = proposalBlocker({ series, today, short, long, firstQualified, halfWidth, tdee: clamped, reviewFlag });
  const reason = reviewFlag === "bmr_bounds" ? "Outside the usual range for your body — check that every counted day is complete"
    : reviewFlag === "far_from_seed" ? "Your logged intake and weight don't fit together — check that every counted day is complete"
    : phase === "provisional" ? `Learning — ${clause(long.reason)}` : ineligible;
  return {
    ...base, status: long.valid ? "estimating" : "burn_in", phase, tdeeKcal: roundKcal(clamped), ...band(clamped, halfWidth),
    proposalEligible: ineligible === null, reviewFlag, weightTrendKg: observation.trendKg, reason,
  };
}
function proposalBlocker(args: {
  series: Series; today: number; short: Observation; long: Observation; firstQualified: number;
  halfWidth: number; tdee: number; reviewFlag: ReviewFlag | null;
}): string | null {
  const { series, today, short, long } = args;
  if (!long.valid) return long.reason;
  if (args.reviewFlag) return "Paused for review";
  if (!cycleCheckable(series, today)) return "Needs about six weeks of weigh-ins before suggesting a change";
  if (long.cycleDays) for (const back of CYCLE_PERSIST_NIGHTS) {
    const earlier = observeLong(series, today - back).cycleDays;
    if (!earlier || Math.abs(earlier - long.cycleDays) > CYCLE_PERIOD_TOLERANCE_DAYS) return "Checking whether your weight follows a regular cycle";
  }
  if (long.stepDay != null && today - long.stepDay < POST_STEP_DAYS) return "Your weight jumped recently — waiting for the new trend";
  if (long.qualified < PROPOSAL_MIN_QUALIFIED_28) return `${long.qualified} of ${PROPOSAL_MIN_QUALIFIED_28} counted days in the last 28`;
  if (today - args.firstQualified < PROPOSAL_MIN_CALENDAR_DAYS) return "Needs four weeks of history before suggesting a change";
  if (!agrees(series, today, short, long)) return "Your last two weeks and last four weeks disagree";
  for (let k = 1; k <= CLEAN_HISTORY_DAYS; k += 1) {
    if (!observeLong(series, today - k).valid && !observe(series, today - k, SHORT_WINDOW_DAYS).valid) return "Data was thin in the last week";
  }
  return args.halfWidth > Math.max(MAX_HALF_WIDTH_KCAL, MAX_HALF_WIDTH_PCT * args.tdee) ? "The estimate is still moving" : null;
}
/** Stamps a weekly-job ceiling block onto an existing estimate while preserving measurements. */
export const blockedFrom = (result: ExpenditureResult, reason: string): ExpenditureResult =>
  ({ ...result, status: "blocked", proposalEligible: false, reason });
