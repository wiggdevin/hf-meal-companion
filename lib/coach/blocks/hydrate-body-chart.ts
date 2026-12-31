/** The coach's charts of sleep, steps, water and training: the block, and the words that go with it. Pure. */
import { clampTrendDays } from "@/lib/coach/chart-grammar";
import { rangeLabel } from "@/lib/coach/blocks/range-label";
import type { ChartBlockV1 } from "@/lib/coach/ui-blocks";
import { unitWord, type WaterUnit } from "@/lib/water-units";

export const BODY_CHARTS = ["sleep_trend", "steps_trend", "water_trend", "training_trend"] as const;
export type BodyChart = (typeof BODY_CHARTS)[number];
export const isBodyChart = (chart: string): chart is BodyChart => (BODY_CHARTS as readonly string[]).includes(chart);
/** One recorded day: minutes, steps or water. `count` is how many workouts, `partial` a day that is still being counted. */
export type BodyPoint = { date: string; value: number; count?: number; partial?: true };

export const BODY_LABEL: Record<BodyChart, string> = { sleep_trend: "Sleep", steps_trend: "Steps", water_trend: "Water", training_trend: "Training" };
const NONE: Record<BodyChart, string> = {
  sleep_trend: "No sleep was recorded in these days.", steps_trend: "No steps were recorded in these days.",
  water_trend: "No water was logged in these days.", training_trend: "No workout was recorded in these days.",
};
export const noBodyDays = (chart: BodyChart) => NONE[chart];
/** Up to here every day has its own bar, above it a bar is a week. */
export const BODY_DAILY_MAX = 14;
/** Training counts whole weeks: a first week cut to two days would look like a week with little training. */
export function bodyChartSpan(chart: BodyChart, days: number | undefined): number {
  const span = clampTrendDays(days, chart === "training_trend" ? 28 : BODY_DAILY_MAX);
  return chart === "training_trend" && span > BODY_DAILY_MAX ? Math.floor(span / 7) * 7 : span;
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
export const hoursText = (minutes: number) => { const all = Math.round(minutes), h = Math.floor(all / 60); return h ? `${h} h ${all % 60} min` : `${all} min`; };
export function bodyAmount(chart: BodyChart, value: number, unit: string): string {
  if (chart === "sleep_trend" || chart === "training_trend") return hoursText(value);
  if (chart === "steps_trend") return plural(Math.round(value), "step");
  const shown = unit === "cups" ? Math.round(value * 10) / 10 : Math.round(value);
  return `${shown.toLocaleString("en-US")} ${unitWord(unit as WaterUnit, shown)}`;
}

export function hydrateBodyChart(chart: BodyChart, input: { id: string; range: { start: string; end: string }; points: readonly BodyPoint[]; waterUnit?: WaterUnit }): ChartBlockV1 | null {
  const { start, end } = input.range;
  const points = input.points.filter((p) => Number.isFinite(p.value) && p.date >= start && p.date <= end).sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) return null;
  const workouts = points.reduce((sum, p) => sum + (p.count ?? 0), 0);
  const held = chart === "training_trend" ? plural(workouts, "workout") : plural(points.length, chart === "sleep_trend" ? "night" : "day");
  return {
    kind: "chart", v: 1, id: input.id, chart, start, end,
    days: Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1,
    series: [
      { label: BODY_LABEL[chart], points: points.map((p) => ({ x: p.date, y: p.value, ...(p.partial ? { partial: true as const } : {}) })) },
      ...(chart === "training_trend" ? [{ label: "Workouts", points: points.map((p) => ({ x: p.date, y: p.count ?? 0 })) }] : []),
    ],
    unit: chart === "steps_trend" ? "steps" : chart === "water_trend" ? input.waterUnit ?? "oz" : "min",
    caption: `${BODY_LABEL[chart]}, ${rangeLabel(start, end)} (${held})`,
    ...(points.some((p) => p.partial) ? { partial: true } : {}),
  };
}

export type BodyDay = { date: string; value: number; count: number; partial: boolean };
export function bodyDaysOf(block: ChartBlockV1): BodyDay[] {
  const counts = new Map(block.series.find((s) => s.label === "Workouts")?.points.map((p) => [p.x, p.y ?? 0]));
  return (block.series[0]?.points ?? []).flatMap((p) => p.y === null ? [] : [{ date: p.x, value: p.y, count: counts.get(p.x) ?? 0, partial: p.partial === true }]);
}
/** What these days hold in one line: all of the training, or the average of the days that are over. */
export function bodySummary(chart: BodyChart, days: readonly BodyDay[], unit: string): string {
  if (!days.length) return noBodyDays(chart);
  const total = (of: readonly BodyDay[]) => of.reduce((sum, d) => sum + d.value, 0);
  if (chart === "training_trend") return `${plural(days.reduce((sum, d) => sum + d.count, 0), "workout")}, ${hoursText(total(days))} in all`;
  const over = days.filter((d) => !d.partial);
  if (!over.length) return `${bodyAmount(chart, total(days), unit)} so far today`;
  const per = chart === "sleep_trend" ? "night" : "day";
  return `Average ${bodyAmount(chart, total(over) / over.length, unit)} a ${per} over ${plural(over.length, per)}`;
}
export const bodyByWeek = (block: Pick<ChartBlockV1, "days">) => (block.days ?? 0) > BODY_DAILY_MAX;
/** The reply that goes with the card when no model writes one. */
export function bodyChartReply(chart: BodyChart, byWeek: boolean): string {
  const what = { sleep_trend: "Here is your sleep", steps_trend: "Here are your steps", water_trend: "Here is your water", training_trend: "Here is your training" }[chart];
  const each = chart === "sleep_trend" ? "night" : "day";
  return `${what} by ${byWeek ? chart === "training_trend" ? "week" : `week (average a ${each})` : each}.`;
}
