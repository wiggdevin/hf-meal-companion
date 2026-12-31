"use client";

import { useState, type ReactNode } from "react";
import PickLine from "@/components/charts/PickLine";
import CardFrame from "@/components/ui/CardFrame";
import { dayLabel } from "@/lib/coach/actions/copy";
import { describePoint, linePoints, pointDate, RANGE_SPAN, type BodyRange } from "@/lib/health/body-range";
import { monthDay } from "@/lib/trends/series";

export function splitFigure(value: string): { figure: string; unit: string | null } {
  const cut = value.lastIndexOf(" ");
  if (cut < 0 || !/\d/.test(value.slice(0, cut))) return { figure: value, unit: null };
  return { figure: value.slice(0, cut), unit: value.slice(cut + 1) };
}

export function Figure({ value, numeral = "text-numeral-md" }: { value: string; numeral?: string }) {
  const { figure, unit } = splitFigure(value);
  return (
    <span className="flex items-baseline gap-1.5">
      <span className={`numeral ${numeral} text-charcoal`}>{figure}</span>
      {unit && <span className="text-caption font-medium text-muted">{unit}</span>}
    </span>
  );
}

/** One value for each day of the range, the newest of them as `value`, and how to write one. `round` is for a week's average. */
export type Metric = {
  eyebrow: string; points: (number | null)[]; stroke: string; value: string; footnote: string;
  format: (v: number | null) => string; say?: (v: number) => string; round?: (v: number) => number;
};

/** A figure with the date it is from, over its line. It is the newest reading until a day, or a week of a 3-month line, is picked on the line. */
export function MetricReading({ metric, dates, range, numeral, width, height, none, aside }: {
  metric: Metric; dates: string[]; range: BodyRange; numeral?: string; width?: number; height?: number; none?: string; aside?: ReactNode;
}) {
  const [date, setDate] = useState<string | null>(null);
  const points = linePoints(dates, metric.points, range, metric.round), at = points.findIndex((p) => p.date === date), picked = at < 0 ? null : points[at];
  const newest = metric.points.findLastIndex((v) => v !== null), blank = newest < 0;
  return <>
    {!(blank && none) && <div>
      <Figure value={picked ? metric.format(picked.value) : metric.value} numeral={numeral} />
      {!blank && <p className="m-0 text-tiny font-normal text-muted">{!picked ? dayLabel(dates[newest]) : `${pointDate(picked)}${picked.value === null ? " · no data" : ""}`}</p>}
    </div>}
    <div className="mt-auto flex flex-col gap-2 pt-1">
      {points.filter((p) => p.value !== null).length > 1 && <PickLine points={points.map((p) => p.value)} said={points.map((p) => describePoint(p, metric.say ?? metric.format))}
        label={metric.eyebrow} span={RANGE_SPAN[range]} ends={[monthDay(points[0].date), monthDay(points[points.length - 1].end)]} stroke={metric.stroke}
        picked={picked && at} onPick={(i) => setDate(i === null ? null : points[i].date)} width={width} height={height} />}
      <div className="flex items-center justify-between gap-3">
        <p className="m-0 text-tiny font-normal text-muted">{blank && none ? none : picked && picked.span > 1 ? `${picked.known} of ${picked.span} days with data` : metric.footnote}</p>
        {aside}
      </div>
    </div>
  </>;
}

export default function HealthMetricCard({ metric, dates, range }: { metric: Metric; dates: string[]; range: BodyRange }) {
  return (
    <CardFrame as="section" size="sm" aria-label={metric.eyebrow} className="jados-metric h-full">
      <p className="m-0 text-caption font-medium text-muted">{metric.eyebrow}</p>
      <MetricReading metric={metric} dates={dates} range={range} />
    </CardFrame>
  );
}
