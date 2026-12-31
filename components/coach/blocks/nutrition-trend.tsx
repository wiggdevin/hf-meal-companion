"use client";
import { useState } from "react";
import { MACRO_CLASS, METRIC_CLASS, type TrendColumn } from "@/components/charts/TrendBars";
import TrendColumns, { axisLabels, fullDate, rangeText, spanDays, weeksOf, type Picked } from "@/components/coach/blocks/trend-columns";
import Chip from "@/components/ui/Chip";
import { DAILY_COLUMN_MAX } from "@/lib/coach/blocks/hydrate-chart";
import type { ChartBlockV1 } from "@/lib/coach/ui-blocks";
import { monthDay, weekdayShort } from "@/lib/trends/series";
type Key = "kcal" | "protein" | "carbs" | "fat";
type Macro = Exclude<Key, "kcal">;
const MACROS: Macro[] = ["protein", "carbs", "fat"];
const LABEL: Record<Key, string> = { kcal: "Consumed", protein: "Protein", carbs: "Carbs", fat: "Fat" };
const TARGET: Record<Key, string> = { kcal: "Target", protein: "Protein target", carbs: "Carbs target", fat: "Fat target" };
const NAME: Record<Key, string> = { kcal: "calories", protein: "protein", carbs: "carbs", fat: "fat" };
const mean = (vals: number[]) => vals.reduce((s, v) => s + v, 0) / vals.length;
const seriesOf = (block: ChartBlockV1, label: string) => block.series.find((r) => r.label === label)?.points ?? [];
export type TrendDay = { date: string; value: number | null; target: number | null; partial: boolean };
export function amount(value: number, key: Key, partial: boolean): string {
  const shown = (partial ? Math.floor(value) : Math.round(value)).toLocaleString("en-US");
  return key === "kcal" ? `${shown} kcal` : `${shown} g`;
}
export function trendDays(block: ChartBlockV1, key: Key): TrendDay[] {
  const targets = new Map(seriesOf(block, TARGET[key]).map((p) => [p.x, p.y]));
  return [...seriesOf(block, LABEL[key])].sort((a, b) => a.x.localeCompare(b.x)).map((p) => ({
    date: p.x, value: p.y, target: p.y === null ? null : targets.get(p.x) ?? null, partial: p.partial === true,
  }));
}
export const windowOf = (block: ChartBlockV1, days: TrendDay[]) =>
  ({ start: block.start ?? days[0]?.date ?? "", end: block.end ?? days.at(-1)?.date ?? "" });
function describe(when: string, value: number | null, target: number | null, partial: boolean, key: Key, tail = "") {
  if (value === null) return `${when} · ${NAME[key]} not measured${tail}`;
  return `${when} · ${partial ? "at least " : ""}${amount(value, key, partial)}${key === "kcal" ? "" : ` ${NAME[key]}`}`
    + `${target === null ? "" : ` · target ${amount(target, key, false)}`}${tail}`;
}
export function trendColumns(days: TrendDay[], key: Key, range: { start: string; end: string }): { cols: TrendColumn[]; weekly: boolean } {
  if (days.length <= DAILY_COLUMN_MAX) {
    const labels = axisLabels(days.map((d) => d.date), spanDays(days[0].date, days[days.length - 1].date) <= 7);
    return { weekly: false, cols: days.map((d, i) => ({
      label: labels[i], rowLabel: fullDate(d.date), value: d.value, target: d.target, partial: d.partial,
      describe: describe(`${weekdayShort(d.date)} ${monthDay(d.date)}`, d.value, d.target, d.partial, key),
    })) };
  }
  const spans = weeksOf(range);
  const labels = axisLabels(spans.map((s) => s.start), false);
  return { weekly: true, cols: spans.map((s, i) => {
    const inSpan = days.filter((d) => d.date >= s.start && d.date <= s.end);
    const measured = inSpan.filter((d) => d.value !== null);
    const value = measured.length ? mean(measured.map((d) => d.value!)) : null;
    const target = measured.length && measured.every((d) => d.target !== null) ? mean(measured.map((d) => d.target!)) : null;
    const when = `Week ${rangeText(s.start, s.end)}`;
    const partial = measured.some((d) => d.partial);
    const tail = ` a day · ${measured.length} measured of ${inSpan.length} logged · ${spanDays(s.start, s.end)} of 7 days`;
    return {
      label: labels[i], rowLabel: rangeText(s.start, s.end), value, target, partial,
      describe: !inSpan.length ? `${when} · nothing logged` : describe(when, value, target, partial, key, value === null ? "" : tail),
    };
  }) };
}
export function averageText(days: TrendDay[], key: Key): string {
  const measured = days.filter((d) => d.value !== null);
  if (!measured.length) return `No measured ${NAME[key]} in these days.`;
  const whole = measured.filter((d) => !d.partial), sample = whole.length ? whole : measured;
  const avg = mean(sample.map((d) => d.value!)), what = key === "kcal" ? "" : ` ${NAME[key]}`;
  const daysText = `${sample.length} ${sample.length === 1 ? "day" : "days"}`;
  return whole.length ? `Average ${amount(avg, key, false)}${what} a day over ${daysText} fully measured`
    : `At least ${amount(avg, key, true)}${what} a day over ${daysText} logged`;
}
export function lastDayLabel(block: ChartBlockV1): string {
  const keys: Key[] = block.chart === "kcal_week" ? ["kcal"] : MACROS;
  const last = trendDays(block, keys[0]).at(-1);
  if (!last) return `${block.caption}; last value unavailable`;
  const parts = keys.map((k) => {
    const day = trendDays(block, k).find((r) => r.date === last.date);
    if (!day || day.value === null) return `${NAME[k]} not measured`;
    return `${day.partial ? "at least " : ""}${amount(day.value, k, day.partial)}${k === "kcal" ? "" : ` ${k}`}`;
  });
  return `${block.caption}; last logged day ${monthDay(last.date)}: ${parts.join(", ")}`;
}
function Trend({ block }: { block: ChartBlockV1 }) {
  const isKcal = block.chart === "kcal_week";
  const [key, setKey] = useState<Key>(isKcal ? "kcal" : block.focus ?? "protein");
  const [selected, setSelected] = useState<Picked>(null), days = trendDays(block, key);
  const chips = !isKcal && <div role="group" aria-label="Macro" className="pill-in flex gap-1 rounded-3xl p-1">
    {MACROS.map((m) => <Chip key={m} selected={m === key} onClick={() => { setKey(m); setSelected(null); }}>{LABEL[m]}</Chip>)}
  </div>;
  if (!days.length) return <>{chips}<p className="m-0 text-caption text-muted">No logged days for {NAME[key]} yet.</p></>;
  const { cols, weekly } = trendColumns(days, key, windowOf(block, days));
  const last = days[days.length - 1], unitLabel = isKcal ? "Calories" : LABEL[key];
  const summary = `${unitLabel} by ${weekly ? "week (daily average)" : "logged day"}: `
    + `${describe(`last logged day ${monthDay(last.date)}`, last.value, last.target, last.partial, key)}.`;
  return <>
    {chips}
    <TrendColumns barsKey={key} selected={selected} setSelected={setSelected} cols={cols} weekly={weekly} said={averageText(days, key)} metric={isKcal ? "kcal" : "protein"}
      tone={isKcal ? METRIC_CLASS.kcal : MACRO_CLASS[key as Macro]} summary={summary} caption={`${unitLabel}: ${block.caption}`}
      valueHeading={isKcal ? "Calories (kcal)" : `${LABEL[key]} (g)`}
      open="Dashed bars are at least that much: part of what was eaten is only partly measured, or the day is still going." />
  </>;
}
export default function NutritionTrendBlock({ block }: { block: ChartBlockV1 }) {
  return <figure className="shell m-0" aria-label={lastDayLabel(block)}>
    <div className="surface card-sm card-ivory flex flex-col gap-2">
      <Trend block={block} /><figcaption className="text-tiny font-normal text-muted">{block.caption}</figcaption>
    </div>
  </figure>;
}
