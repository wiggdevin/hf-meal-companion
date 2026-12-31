/**
 * The weight badge that other members can see. It is worked out from a trend, never from one weigh-in, in 5 lb (2.5 kg)
 * steps, and a stretch of fast loss is never credited. Rules: docs/plans/2026-12-11-meal-shopping-assist/05-accolades.md, A1 and A2.
 */
import { SHORT_MIN_SPAN_DAYS, SHORT_MIN_WEIGH_DAYS, SHORT_WINDOW_DAYS } from "@/lib/expenditure";
import { lineAt, median, theilSen, type DayWeight } from "@/lib/expenditure-slope";
import { kgToLb } from "@/lib/health/units";

/** Badges stored under the old name had none of these rules, so they are not shown. */
export const WEIGHT_BADGE_LABEL = "Weight trend";
export const WEIGHT_BADGE_LOOKBACK_DAYS = 365;
/** An older badge is hidden: it is worked out again only when its owner opens Community. */
export const WEIGHT_BADGE_MAX_AGE_DAYS = 30;
const PACE_DAYS = 28, MAX_STALE_DAYS = 14, MAX_LOSS_KG_PER_WEEK = 0.9, MAX_LOSS_SHARE_PER_WEEK = 0.01, MIN_BMI = 18.5;
const STEP = { lb: 5, kg: 2.5 } as const;

export type WeightChange = { direction: "down" | "up" | "steady"; amount: number; unit: "lb" | "kg"; sinceDay: number };

/** One point for each weigh-in day that has enough weigh-ins in the two weeks before it. */
function trendOf(readings: readonly DayWeight[]): DayWeight[] {
  const byDay = new Map<number, number[]>();
  for (const { day, kg } of readings) if (Number.isFinite(kg) && kg > 0) byDay.set(day, [...(byDay.get(day) ?? []), kg]);
  const days = [...byDay].map(([day, kgs]) => ({ day, kg: median(kgs) })).sort((a, b) => a.day - b.day);
  return days.flatMap(({ day }) => {
    const window = days.filter((d) => d.day > day - SHORT_WINDOW_DAYS && d.day <= day);
    const line = window.length >= SHORT_MIN_WEIGH_DAYS && day - window[0].day >= SHORT_MIN_SPAN_DAYS ? theilSen(window) : null;
    return line ? [{ day, kg: lineAt(line, day) }] : [];
  });
}

const tooFast = (from: DayWeight, to: DayWeight): boolean =>
  (from.kg - to.kg) / ((to.day - from.day) / 7) > Math.min(MAX_LOSS_KG_PER_WEEK, from.kg * MAX_LOSS_SHARE_PER_WEEK);

/** Null when there is too little to go on, when the loss was too fast, or when the weight is low for the height. */
export function weightChange(
  readings: readonly DayWeight[], { today, heightCm, unit }: { today: number; heightCm: number | null; unit: "lb" | "kg" },
): WeightChange | null {
  const trend = trendOf(readings.filter((r) => r.day <= today && r.day > today - WEIGHT_BADGE_LOOKBACK_DAYS));
  const last = trend.at(-1);
  if (!last || today - last.day > MAX_STALE_DAYS || !heightCm || !(heightCm > 0)) return null;
  if (last.kg / (heightCm / 100) ** 2 <= MIN_BMI) return null;
  // Counting starts again after each four weeks of fast loss.
  let first = trend[0];
  for (const to of trend) {
    const from = trend.findLast((p) => p.day <= to.day - PACE_DAYS);
    if (from && tooFast(from, to)) first = to;
  }
  if (last.day - first.day < PACE_DAYS) return null;
  const inUnit = (kg: number) => (unit === "kg" ? kg : kgToLb(kg));
  const change = inUnit(last.kg) - inUnit(first.kg), step = STEP[unit];
  const amount = Math.floor(Math.abs(change) / step + 1e-6) * step;
  if (!amount && Math.abs(change) > step / 2) return null;
  return { direction: !amount ? "steady" : change < 0 ? "down" : "up", amount, unit, sinceDay: first.day };
}
