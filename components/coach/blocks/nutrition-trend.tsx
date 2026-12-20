"use client";
import { useState } from "react";
import TrendBars, { MACRO_CLASS, METRIC_CLASS, type TrendColumn } from "@/components/charts/TrendBars";
import Chip from "@/components/ui/Chip";
import { DAILY_COLUMN_MAX } from "@/lib/coach/blocks/hydrate-chart";
import type { ChartBlockV1 } from "@/lib/coach/ui-blocks";
import { isoShift, monthDay, weekdayShort } from "@/lib/trends/series";
type Key = "kcal" | "protein" | "carbs" | "fat";
type Macro = Exclude<Key, "kcal">;
const MACROS: Macro[] = ["protein", "carbs", "fat"];
const LABEL: Record<Key, string> = { kcal: "Consumed", protein: "Protein", carbs: "Carbs", fat: "Fat" };
const TARGET: Record<Key, string> = { kcal: "Target", protein: "Protein target", carbs: "Carbs target", fat: "Fat target" };
const NAME: Record<Key, string> = { kcal: "calories", protein: "protein", carbs: "carbs", fat: "fat" };
const mean = (vals: number[]) => vals.reduce((s, v) => s + v, 0) / vals.length;
const spanDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const fullDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US",
  { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const rangeText = (s: string, e: string) => s === e ? `${monthDay(e)}, ${e.slice(0, 4)}`
  : `${monthDay(s)}${s.slice(0, 4) === e.slice(0, 4) ? "" : `, ${s.slice(0, 4)}`} – ${monthDay(e)}, ${e.slice(0, 4)}`;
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
function axisLabels(dates: string[], weekdays: boolean): string[] {
  const step = dates.length > 7 ? 2 : 1; let lastMonth = "";
  return dates.map((d, i) => {
    if ((dates.length - 1 - i) % step !== 0) return "";
    if (weekdays) return weekdayShort(d);
    const m = d.slice(0, 7), label = m !== lastMonth ? monthDay(d) : String(Number(d.slice(8, 10)));
    lastMonth = m; return label;
  });
}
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
  const count = Math.ceil(spanDays(range.start, range.end) / 7);
  const spans = Array.from({ length: count }, (_, i) => {
    const end = isoShift(range.end, -7 * (count - 1 - i)); return { start: i === 0 ? range.start : isoShift(end, -6), end };
  });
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
  const [selected, setSelected] = useState<number | null>(null), days = trendDays(block, key);
  const chips = !isKcal && <div role="group" aria-label="Macro" className="pill-in flex gap-1 rounded-3xl p-1">
    {MACROS.map((m) => <Chip key={m} selected={m === key} onClick={() => { setKey(m); setSelected(null); }}>{LABEL[m]}</Chip>)}
  </div>;
  if (!days.length) return <>{chips}<p className="m-0 text-caption text-muted">No logged days for {NAME[key]} yet.</p></>;
  const { cols, weekly } = trendColumns(days, key, windowOf(block, days));
  const period = weekly ? "Week" : "Day", last = days[days.length - 1], unitLabel = isKcal ? "Calories" : LABEL[key];
  const pLower = period.toLowerCase(), max = cols.length - 1;
  const move = (by: number) => setSelected((c) => {
    const next = c === null ? (by < 0 ? max : 0) : c + by;
    return Math.min(max, Math.max(0, next));
  });
  const step = "tap min-h-11 min-w-11 rounded-full text-caption text-charcoal disabled:opacity-40";
  const summary = `${unitLabel} by ${weekly ? "week (daily average)" : "logged day"}: `
    + `${describe(`last logged day ${monthDay(last.date)}`, last.value, last.target, last.partial, key)}.`;
  return <>
    {chips}
    <div className="flex items-center gap-1">
      <div role="group" aria-label={`Choose a ${pLower}`} className="flex shrink-0 gap-1">
        <button type="button" className={step} aria-label={`Previous ${pLower}`}
          disabled={selected === 0} onClick={() => move(-1)}>‹</button>
        <button type="button" className={step} aria-label={`Next ${pLower}`}
          disabled={selected === max} onClick={() => move(1)}>›</button>
      </div>
      <p className="m-0 min-w-0 flex-1 text-caption text-charcoal" aria-live="polite">
        {selected !== null && cols[selected] ? cols[selected].describe : averageText(days, key)}</p>
    </div>
    <TrendBars key={key} cols={cols} metric={isKcal ? "kcal" : "protein"} edged selected={selected}
      tone={isKcal ? METRIC_CLASS.kcal : MACRO_CLASS[key as Macro]} onSelect={(i) => setSelected((c) => (c === i ? null : i))}
      summary={summary} caption={`${unitLabel}: ${block.caption}`} periodHeading={period}
      valueHeading={isKcal ? "Calories (kcal)" : `${LABEL[key]} (g)`} />
    {cols.some((c) => c.value !== null && c.partial) && <p className="m-0 text-tiny text-muted">
      Dashed bars are at least that much: part of what was eaten is only partly measured, or the day is still going.</p>}
  </>;
}
export default function NutritionTrendBlock({ block }: { block: ChartBlockV1 }) {
  return <figure className="shell m-0" aria-label={lastDayLabel(block)}>
    <div className="surface card-sm card-ivory flex flex-col gap-2">
      <Trend block={block} /><figcaption className="text-tiny font-normal text-muted">{block.caption}</figcaption>
    </div>
  </figure>;
}
