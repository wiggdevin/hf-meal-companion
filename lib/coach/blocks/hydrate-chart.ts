import { clampTrendDays } from "@/lib/coach/chart-grammar";
import { LB_PER_KG } from "@/lib/health/units";
import type { ChartBlockV1 } from "@/lib/coach/ui-blocks";
import type { Macros } from "@/lib/types";

export const MACRO_TREND_KEYS = ["protein", "carbs", "fat"] as const;
export type MacroTrendKey = typeof MACRO_TREND_KEYS[number];
export type ChartArgs = { chart: "weight_trend" | "macros_today" | "kcal_week" | "macros_trend"; days?: number; focus?: MacroTrendKey };
export type ChartIntake = { value: number | null; partial: boolean };
export type NutritionChartRow = { date: string; kcal: ChartIntake; protein: ChartIntake; carbs: ChartIntake; fat: ChartIntake; target: Macros | null };
export type WeightChartRow = { localDate: string; bodyMassKg: number };
export type ChartHydrationInput = {
  id: string; weightUnit?: "lb" | "kg"; weightRows?: readonly WeightChartRow[];
  day?: { consumed: Macros; targets: Macros; partial?: boolean };
  nutritionRows?: readonly NutritionChartRow[]; range?: { start: string; end: string };
};

export const KCAL_WEEK_DEFAULT_DAYS = 7;
export const MACROS_TREND_DEFAULT_DAYS = 14;
export const DAILY_COLUMN_MAX = 14;
export { TREND_MAX_DAYS, TREND_MIN_DAYS } from "@/lib/coach/chart-grammar";
export const trendDays = (days: number | undefined, fallback: number): number => clampTrendDays(days, fallback);

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const MACRO_LABEL = { protein: "Protein", carbs: "Carbs", fat: "Fat" } as const;
const shiftIso = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const macroPoints = (m: Macros) =>
  (["protein", "carbs", "fat", "kcal"] as const).map((x) => ({ x, y: round1(m[x]) }));

export function trendByWeek(block: Pick<ChartBlockV1, "chart" | "series">): boolean {
  if (block.chart !== "kcal_week" && block.chart !== "macros_trend") return false;
  return new Set(block.series.flatMap((s) => s.points.map((p) => p.x))).size > DAILY_COLUMN_MAX;
}

export function rangeLabel(start: string, end: string): string {
  const fmt = (date: string, year: boolean) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US",
    { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  return start === end ? fmt(end, true) : `${fmt(start, start.slice(0, 4) !== end.slice(0, 4))} – ${fmt(end, true)}`;
}

function intakeSeries(rows: readonly NutritionChartRow[], key: "kcal" | MacroTrendKey, label: string, targetLabel: string) {
  return [
    { label, points: rows.map((row) => ({
      x: row.date,
      // Keep full precision on floor points so rounding never overstates intake.
      y: row[key].value === null ? null : row[key].partial ? row[key].value : round2(row[key].value!),
      ...(row[key].partial ? { partial: true as const } : {}),
    })) },
    { label: targetLabel, points: rows.flatMap((row) => row.target && row[key].value !== null ? [{ x: row.date, y: round2(row.target[key]) }] : []) },
  ];
}

export function hydrateChart(args: ChartArgs, input: ChartHydrationInput): ChartBlockV1 | null {
  if (args.chart === "weight_trend") {
    const days = args.days ?? 30;
    const unit = input.weightUnit ?? "lb";
    const points = (input.weightRows ?? []).filter((r) => Number.isFinite(r.bodyMassKg))
      .sort((a, b) => a.localDate.localeCompare(b.localDate))
      .map((r) => ({ x: r.localDate, y: round1(unit === "lb" ? r.bodyMassKg * LB_PER_KG : r.bodyMassKg) }));
    if (!points.length) return null;
    return { kind: "chart", v: 1, id: input.id, chart: "weight_trend", days, series: [{ label: "Weight", points }], unit, caption: `Weight over the last ${days} days` };
  }
  if (args.chart === "macros_today") {
    if (!input.day) return null;
    return {
      kind: "chart", v: 1, id: input.id, chart: "macros_today",
      series: [{ label: "Consumed", points: macroPoints(input.day.consumed) }, { label: "Target", points: macroPoints(input.day.targets) }],
      unit: "g / kcal", caption: "Today's macros and calories", ...(input.day.partial ? { partial: true } : {}),
    };
  }
  const focus = MACRO_TREND_KEYS.find((k) => k === args.focus);
  const rows = input.nutritionRows ?? [];
  const last = rows.map((r) => r.date).sort().at(-1);
  const windowed = args.chart === "macros_trend" || args.days !== undefined;
  const fallback = args.chart === "macros_trend" ? MACROS_TREND_DEFAULT_DAYS : KCAL_WEEK_DEFAULT_DAYS;
  const range = input.range ?? (last && windowed ? { start: shiftIso(last, -(trendDays(args.days, fallback) - 1)), end: last } : undefined);
  const logged = rows.filter((r) => !range || (r.date >= range.start && r.date <= range.end)).sort((a, b) => a.date.localeCompare(b.date));
  if (!logged.length) return null;
  const start = range?.start ?? logged[0].date;
  const end = range?.end ?? logged[logged.length - 1].date;
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  const partial = logged.some((r) => (args.chart === "kcal_week" ? [r.kcal] : [r.protein, r.carbs, r.fat]).some((i) => i.partial));
  const series = args.chart === "kcal_week"
    ? intakeSeries(logged, "kcal", "Consumed", "Target")
    : MACRO_TREND_KEYS.flatMap((k) => intakeSeries(logged, k, MACRO_LABEL[k], `${MACRO_LABEL[k]} target`));
  return {
    kind: "chart", v: 1, id: input.id, chart: args.chart, days, start, end, series,
    unit: args.chart === "kcal_week" ? "kcal" : "g",
    caption: `${args.chart === "kcal_week" ? "Calories" : "Protein, carbs and fat"}, ${rangeLabel(start, end)} (${logged.length} logged ${logged.length === 1 ? "day" : "days"})`,
    ...(args.chart === "macros_trend" && focus ? { focus } : {}),
    ...(partial ? { partial: true } : {}),
  };
}
