import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { median, theilSen } from "@/lib/expenditure-slope";
import { addIsoDays } from "@/lib/server/account-day";
import { weighInsKg } from "@/lib/server/health-daily";
import { readIntakeWindow, type ChartIntakeDay } from "@/lib/server/intake-window";
import { MACRO_KEYS, type MacroKey } from "@/lib/trends/series";

/**
 * The advanced report: the last four whole weeks of an account's own log beside the four before. Plain
 * arithmetic on what was logged: no model call, no advice, and it changes nothing.
 *
 * Only a day whose amount is fully known counts; a day with something unmeasured is left out, never read as 0.
 * Each average says how many days it rests on, and is null below the minimum for its span.
 */
export const REPORT_DAYS = 28;
const DAY_MS = 86_400_000;
const MIN_DAYS = { period: 7, week: 3, weekday: 2 } as const;
/** A day is near its calorie target within this share of it. */
const NEAR = 0.1;
/** Kilocalories. Takes up decimal rounding, so that exactly 10 % is always near. */
const ROUNDING = 1e-6;
const MIN_WEIGH_INS = 4;
const MIN_WEIGHT_SPAN_DAYS = 14;

export type ReportPeriod = { start: string; end: string };
/** `target` is the average target of the same days, or null when one of them had none. */
export type ReportAverage = { average: number | null; target: number | null; days: number };
export type AdvancedReport = {
  version: 1;
  /** Both dates included. Ends the day before the account's today, which is still open. */
  period: ReportPeriod;
  previousPeriod: ReportPeriod;
  /** Days of the period with anything logged, whether or not its amounts are known. */
  loggedDays: number;
  /** kcal for `kcal`, grams for the others. */
  macros: Record<MacroKey, { current: ReportAverage; previous: ReportAverage }>;
  /** Of `days` days with known calories and a target, `near` were within 10 % of it, `above` over and `below` under that. */
  calorieTarget: { days: number; near: number; above: number; below: number };
  /** Four weeks of seven days, oldest first. */
  weeks: (ReportPeriod & { kcal: ReportAverage; protein: ReportAverage })[];
  /** Always seven, Sunday (0) first. */
  weekdays: { weekday: number; kcal: ReportAverage; protein: ReportAverage }[];
  /** The straight-line trend of the period; `weighIns` counts days with one. Null when they are too few or too close together. */
  weight: { kgPerWeek: number; weighIns: number } | null;
};

const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const within = (p: ReportPeriod) => (row: { date: string }): boolean => p.start <= row.date && row.date <= p.end;
const mean = (values: readonly number[]): number => Math.round(values.reduce((a, b) => a + b, 0) / values.length);
/** The amount of a day when all of it is known. */
const known = (day: ChartIntakeDay, key: MacroKey): number | null => (day[key].partial ? null : day[key].value);

function averageOf(days: readonly ChartIntakeDay[], key: MacroKey, minimum: number): ReportAverage {
  const counted = days.flatMap((day) => {
    const value = known(day, key);
    return value === null ? [] : [{ value, target: day.target?.[key] ?? null }];
  });
  if (counted.length < minimum) return { average: null, target: null, days: counted.length };
  const targets = counted.flatMap(({ target }) => (target === null ? [] : [target]));
  return {
    average: mean(counted.map(({ value }) => value)),
    target: targets.length === counted.length ? mean(targets) : null,
    days: counted.length,
  };
}

function againstTarget(days: readonly ChartIntakeDay[]): AdvancedReport["calorieTarget"] {
  const out = { days: 0, near: 0, above: 0, below: 0 };
  for (const day of days) {
    const [kcal, target] = [known(day, "kcal"), day.target?.kcal ?? 0];
    if (kcal === null || target <= 0) continue;
    out.days += 1;
    out[Math.abs(kcal - target) <= target * NEAR + ROUNDING ? "near" : kcal > target ? "above" : "below"] += 1;
  }
  return out;
}

/** One weight for each day, the median of its readings, so the order of the rows never matters. */
function weightTrend(weighIns: readonly { date: string; kg: number }[]): AdvancedReport["weight"] {
  const byDay = new Map<number, number[]>();
  for (const { date, kg } of weighIns) {
    if (!Number.isFinite(kg) || kg <= 0) continue;
    const day = dayNumber(date);
    byDay.set(day, [...(byDay.get(day) ?? []), kg]);
  }
  const line = theilSen([...byDay].map(([day, readings]) => ({ day, kg: median(readings) })));
  if (!line || line.points < MIN_WEIGH_INS || line.spanDays < MIN_WEIGHT_SPAN_DAYS) return null;
  return { kgPerWeek: Math.round(line.slopeKgPerDay * 7 * 100) / 100, weighIns: line.points };
}

/** Pure: `today` is the account's own day; rows outside the two periods are ignored. */
export function buildAdvancedReport(
  today: string, intake: readonly ChartIntakeDay[], weighIns: readonly { date: string; kg: number }[],
): AdvancedReport {
  const span = (start: string, days: number): ReportPeriod => ({ start, end: addIsoDays(start, days - 1) });
  const period = span(addIsoDays(today, -REPORT_DAYS), REPORT_DAYS);
  const previousPeriod = span(addIsoDays(period.start, -REPORT_DAYS), REPORT_DAYS);
  const [current, previous] = [intake.filter(within(period)), intake.filter(within(previousPeriod))];
  const pair = (days: readonly ChartIntakeDay[], minimum: number) =>
    ({ kcal: averageOf(days, "kcal", minimum), protein: averageOf(days, "protein", minimum) });
  return {
    version: 1, period, previousPeriod, loggedDays: current.length,
    macros: Object.fromEntries(MACRO_KEYS.map((key) => [key, {
      current: averageOf(current, key, MIN_DAYS.period), previous: averageOf(previous, key, MIN_DAYS.period),
    }])) as AdvancedReport["macros"],
    calorieTarget: againstTarget(current),
    weeks: [0, 7, 14, 21].map((offset) => {
      const week = span(addIsoDays(period.start, offset), 7);
      return { ...week, ...pair(current.filter(within(week)), MIN_DAYS.week) };
    }),
    weekdays: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday, ...pair(current.filter((day) => new Date(`${day.date}T00:00:00Z`).getUTCDay() === weekday), MIN_DAYS.weekday),
    })),
    weight: weightTrend(weighIns.filter(within(period))),
  };
}

/** `client` is the account's own session client, so row security limits every read to that account. */
export async function advancedReport(
  client: SupabaseClient, userId: string, today: string, signal?: AbortSignal,
): Promise<AdvancedReport> {
  const yesterday = addIsoDays(today, -1);
  const [intake, weighIns] = await Promise.all([
    readIntakeWindow(client, userId, { from: addIsoDays(today, -2 * REPORT_DAYS), to: yesterday }, { today, signal }),
    weighInsKg(client, userId, addIsoDays(today, -REPORT_DAYS), yesterday),
  ]);
  return buildAdvancedReport(today, intake, weighIns);
}
