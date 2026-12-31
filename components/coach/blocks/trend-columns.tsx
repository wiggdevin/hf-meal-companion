"use client";
/** The bars of a coach chart: one column a day, or a week, with buttons that step through them and one line that says what is picked. */
import type { Dispatch, SetStateAction } from "react";
import TrendBars, { type TrendColumn } from "@/components/charts/TrendBars";
import { isoShift, monthDay, weekdayShort, type TrendMetric } from "@/lib/trends/series";

export const spanDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
export const fullDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US",
  { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const rangeText = (s: string, e: string) => s === e ? `${monthDay(e)}, ${e.slice(0, 4)}`
  : `${monthDay(s)}${s.slice(0, 4) === e.slice(0, 4) ? "" : `, ${s.slice(0, 4)}`} – ${monthDay(e)}, ${e.slice(0, 4)}`;
export function axisLabels(dates: string[], weekdays: boolean): string[] {
  const step = dates.length > 7 ? 2 : 1; let lastMonth = "";
  return dates.map((d, i) => {
    if ((dates.length - 1 - i) % step !== 0) return "";
    if (weekdays) return weekdayShort(d);
    const m = d.slice(0, 7), label = m !== lastMonth ? monthDay(d) : String(Number(d.slice(8, 10)));
    lastMonth = m; return label;
  });
}
/** Weeks counted back from the last day, so only the first can be shorter. */
export function weeksOf(range: { start: string; end: string }): { start: string; end: string }[] {
  const count = Math.ceil(spanDays(range.start, range.end) / 7);
  return Array.from({ length: count }, (_, i) => {
    const end = isoShift(range.end, -7 * (count - 1 - i)); return { start: i === 0 ? range.start : isoShift(end, -6), end };
  });
}
export type Picked = number | null;
/** The pick belongs to the card, so the line that is read aloud stays the same element when the card shows another macro. */
export default function TrendColumns({ cols, weekly, said, open, selected, setSelected, barsKey, ...chart }: {
  selected: Picked; setSelected: Dispatch<SetStateAction<Picked>>; barsKey?: string; cols: TrendColumn[]; weekly: boolean; said: string; open: string; metric: TrendMetric; tone?: string; summary: string; caption: string; valueHeading: string;
}) {
  const period = weekly ? "Week" : "Day", pLower = period.toLowerCase(), max = cols.length - 1;
  const move = (by: number) => setSelected((c) => {
    const next = c === null ? (by < 0 ? max : 0) : c + by;
    return Math.min(max, Math.max(0, next));
  });
  const step = "tap min-h-11 min-w-11 rounded-full text-caption text-charcoal disabled:opacity-40";
  return <>
    <div className="flex items-center gap-1">
      <div role="group" aria-label={`Choose a ${pLower}`} className="flex shrink-0 gap-1">
        <button type="button" className={step} aria-label={`Previous ${pLower}`}
          disabled={selected === 0} onClick={() => move(-1)}>‹</button>
        <button type="button" className={step} aria-label={`Next ${pLower}`}
          disabled={selected === max} onClick={() => move(1)}>›</button>
      </div>
      <p className="m-0 min-w-0 flex-1 text-caption text-charcoal" aria-live="polite">
        {selected !== null && cols[selected] ? cols[selected].describe : said}</p>
    </div>
    <TrendBars key={barsKey} {...chart} cols={cols} edged selected={selected} periodHeading={period} onSelect={(i) => setSelected((c) => (c === i ? null : i))} />
    {cols.some((c) => c.value !== null && c.partial) && <p className="m-0 text-tiny text-muted">{open}</p>}
  </>;
}
