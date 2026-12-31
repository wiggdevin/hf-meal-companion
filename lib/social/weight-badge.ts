/**
 * The weight badge that other members can see. It is worked out from a trend, never from one weigh-in, in 5 lb (2.5 kg)
 * steps, and a stretch of fast loss is never credited. Rules: docs/plans/2026-12-11-meal-shopping-assist/05-accolades.md, A1 and A2.
 */
import { SHORT_MIN_SPAN_DAYS, SHORT_MIN_WEIGH_DAYS, SHORT_WINDOW_DAYS, WEIGH_EPISODE_GAP_DAYS } from "@/lib/expenditure";
import { lineAt, median, theilSen, type DayWeight } from "@/lib/expenditure-slope";
import { kgToLb } from "@/lib/health/units";

/** Badges stored under the old name had none of these rules, so they are not shown. */
export const WEIGHT_BADGE_LABEL = "Weight trend";
export const WEIGHT_BADGE_LOOKBACK_DAYS = 365;
/** An older badge is hidden: it is worked out again only when its owner opens Community. */
export const WEIGHT_BADGE_MAX_AGE_DAYS = 14;
const PACE_DAYS = 28, PACE_MIN_SPAN_DAYS = 14, MAX_STALE_DAYS = 14, MIN_BMI = 18.5;
const MAX_LOSS_KG_PER_WEEK = 0.9, MAX_LOSS_SHARE_PER_WEEK = 0.01;
const STEP = { lb: 5, kg: 2.5 } as const;

export type WeightChange = { direction: "down" | "up" | "steady"; amount: number; unit: "lb" | "kg"; sinceDay: number };

/** One weight for each day, since the last time the weigh-ins stopped for more than two weeks: the pace over a gap is not known. */
function lastRun(readings: readonly DayWeight[]): DayWeight[] {
  const byDay = new Map<number, number[]>();
  for (const { day, kg } of readings) if (Number.isFinite(kg) && kg > 0) byDay.set(day, [...(byDay.get(day) ?? []), kg]);
  const days = [...byDay].map(([day, kgs]) => ({ day, kg: median(kgs) })).sort((a, b) => a.day - b.day);
  return days.slice(Math.max(0, days.findLastIndex((d, i) => i > 0 && d.day - days[i - 1].day > WEIGH_EPISODE_GAP_DAYS)));
}
const until = (days: readonly DayWeight[], day: number, length: number) => days.filter((d) => d.day > day - length && d.day <= day);
const spanOf = (days: readonly DayWeight[]) => (days.length ? days[days.length - 1].day - days[0].day : 0);

/** True when the four weeks up to `day` went down faster than 0.9 kg or 1 % of body weight a week. */
function tooFast(days: readonly DayWeight[], day: number): boolean {
  const window = until(days, day, PACE_DAYS + 1), line = spanOf(window) >= PACE_MIN_SPAN_DAYS ? theilSen(window) : null;
  return line !== null
    && -line.slopeKgPerDay * 7 > Math.min(MAX_LOSS_KG_PER_WEEK, lineAt(line, window[0].day) * MAX_LOSS_SHARE_PER_WEEK);
}

/** Null when there is too little to go on, when the loss was too fast, or when the weight is low for the height. */
export function weightChange(
  readings: readonly DayWeight[], { today, heightCm, unit }: { today: number; heightCm: number | null; unit: "lb" | "kg" },
): WeightChange | null {
  const days = lastRun(readings.filter((r) => r.day <= today && r.day > today - WEIGHT_BADGE_LOOKBACK_DAYS));
  // Counting starts again after each stretch of fast loss.
  const startDay = days.findLast((d) => tooFast(days, d.day))?.day ?? -Infinity;
  // One trend point for each weigh-in day that has enough weigh-ins in the two weeks before it.
  const trend = days.flatMap(({ day }) => {
    const window = day >= startDay ? until(days, day, SHORT_WINDOW_DAYS) : [];
    const line = window.length >= SHORT_MIN_WEIGH_DAYS && spanOf(window) >= SHORT_MIN_SPAN_DAYS ? theilSen(window) : null;
    return line ? [{ day, kg: lineAt(line, day) }] : [];
  });
  const first = trend[0], last = trend.at(-1);
  if (!first || !last || last.day - first.day < PACE_DAYS || today - last.day > MAX_STALE_DAYS) return null;
  if (!heightCm || !(heightCm > 0) || last.kg / (heightCm / 100) ** 2 <= MIN_BMI) return null;
  const inUnit = (kg: number) => (unit === "kg" ? kg : kgToLb(kg)), step = STEP[unit];
  const change = inUnit(last.kg - first.kg), amount = Math.floor(Math.abs(change) / step + 1e-6) * step;
  if (!amount) {
    const all = trend.map((p) => p.kg);
    // Steady all the way, and not only at both ends.
    if (Math.abs(change) > step / 2 || inUnit(Math.max(...all) - Math.min(...all)) > step) return null;
  }
  return { direction: !amount ? "steady" : change < 0 ? "down" : "up", amount, unit, sinceDay: first.day };
}
