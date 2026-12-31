"use client";
/** Sleep, steps, water or training by day, or by week above 14 days. A day with nothing recorded is an empty column, never a zero. */
import { useState } from "react";
import type { TrendColumn } from "@/components/charts/TrendBars";
import TrendColumns, { axisLabels, fullDate, rangeText, spanDays, weeksOf, type Picked } from "@/components/coach/blocks/trend-columns";
import { BODY_DAILY_MAX, BODY_LABEL, bodyAmount, bodyDaysOf, bodySummary, type BodyChart, type BodyDay } from "@/lib/coach/blocks/hydrate-body-chart";
import type { ChartBlockV1 } from "@/lib/coach/ui-blocks";
import { isoShift, monthDay, weekdayShort } from "@/lib/trends/series";

const METRIC = { sleep_trend: "sleep", steps_trend: "activity", water_trend: "water", training_trend: "activity" } as const;
const HEADING: Record<BodyChart, string> = { sleep_trend: "Sleep", steps_trend: "Steps", water_trend: "Water", training_trend: "Time trained" };
const NOTHING: Record<BodyChart, string> = { sleep_trend: "no sleep recorded", steps_trend: "no steps recorded", water_trend: "no water logged", training_trend: "no workout" };
const sum = (days: readonly BodyDay[], key: "value" | "count") => days.reduce((all, d) => all + d[key], 0);

export function bodyColumns(block: ChartBlockV1, chart: BodyChart): { cols: TrendColumn[]; weekly: boolean } {
  const days = bodyDaysOf(block), start = block.start ?? days[0].date, end = block.end ?? days[days.length - 1].date, span = spanDays(start, end);
  const training = chart === "training_trend", amount = (value: number) => bodyAmount(chart, value, block.unit);
  const workouts = (of: readonly BodyDay[]) => { const n = sum(of, "count"); return n > 0 ? ` in ${n} ${n === 1 ? "workout" : "workouts"}` : ""; };
  if (span <= BODY_DAILY_MAX) {
    const dates = Array.from({ length: span }, (_, i) => isoShift(start, i)), labels = axisLabels(dates, span <= 7), held = new Map(days.map((d) => [d.date, d]));
    return { weekly: false, cols: dates.map((date, i) => {
      const day = held.get(date), when = `${weekdayShort(date)} ${monthDay(date)}`;
      return { label: labels[i], rowLabel: fullDate(date), value: day?.value ?? null, target: null, partial: day?.partial === true,
        describe: day ? `${when} · ${amount(day.value)}${day.partial ? " so far" : ""}${training ? workouts([day]) : ""}` : `${when} · ${NOTHING[chart]}` };
    }) };
  }
  const spans = weeksOf({ start, end }), labels = axisLabels(spans.map((s) => s.start), false), per = chart === "sleep_trend" ? "night" : "day";
  return { weekly: true, cols: spans.map((s, i) => {
    const all = days.filter((d) => d.date >= s.start && d.date <= s.end), over = all.filter((d) => !d.partial), of = over.length ? over : all;
    const value = !of.length ? null : training ? sum(of, "value") : sum(of, "value") / of.length, when = `Week ${rangeText(s.start, s.end)}`;
    return { label: labels[i], rowLabel: rangeText(s.start, s.end), value, target: null, partial: of.some((d) => d.partial),
      describe: value === null ? `${when} · ${NOTHING[chart]}` : training ? `${when} · ${amount(value)}${workouts(of)}`
        : !over.length ? `${when} · ${amount(value)} so far today`
        : `${when} · ${amount(value)} a ${per} · ${all.length} of ${spanDays(s.start, s.end)} ${per}s recorded${over.length < all.length ? ", today not counted" : ""}` };
  }) };
}

export default function BodyTrendBlock({ block, chart }: { block: ChartBlockV1; chart: BodyChart }) {
  const [selected, setSelected] = useState<Picked>(null), days = bodyDaysOf(block);
  if (!days.length) return null;
  const { cols, weekly } = bodyColumns(block, chart), said = bodySummary(chart, days, block.unit);
  return <figure className="shell m-0" aria-label={`${block.caption}; ${said}`}>
    <div className="surface card-sm card-ivory flex flex-col gap-2">
      <TrendColumns selected={selected} setSelected={setSelected} cols={cols} weekly={weekly} said={said} metric={METRIC[chart]} summary={`${BODY_LABEL[chart]} by ${weekly ? "week" : "day"}: ${said}.`}
        caption={block.caption} valueHeading={HEADING[chart]} open="The dashed bar is today, and today is not over yet." />
      <figcaption className="text-tiny font-normal text-muted">{block.caption}</figcaption>
    </div>
  </figure>;
}
