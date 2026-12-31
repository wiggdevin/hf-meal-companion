"use client";

import { MetricReading } from "@/components/HealthMetricCard";
import { shouldMountWeightTrend } from "@/lib/estimator-client";
import type { ExpenditureResponse } from "@/lib/api-types";
import { RANGE_SPAN, rangeDates, type BodyRange } from "@/lib/health/body-range";
import { LB_PER_KG, type WeightUnit } from "@/lib/health/units";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { loadStore } from "@/lib/store";

export const WEIGHT_LB_PER_KG = LB_PER_KG;
export const toWeightUnit = (points: (number | null)[], unit: WeightUnit): (number | null)[] =>
  points.map((kg) => (kg === null ? null : Math.round((unit === "lb" ? kg * WEIGHT_LB_PER_KG : kg) * 10) / 10));
export const toPounds = (points: (number | null)[]) => toWeightUnit(points, "lb");

/** `trendKg` has one value for each day up to `endsOn`; the card shows the days of the range up to `to`. */
export default function WeightTrend({ status, weighInCount, trendKg, endsOn, to = endsOn, range = "week", unit, phase = null }: {
  status: ExpenditureResponse["status"]; weighInCount: number; trendKg: (number | null)[]; endsOn: string; to?: string; range?: BodyRange;
  unit?: WeightUnit; phase?: ExpenditureResponse["phase"];
}) {
  if (!shouldMountWeightTrend(status, weighInCount, phase)) return null;
  const phased = phase === "provisional" || phase === "adaptive";
  if (phased && trendKg.filter((p) => p !== null).length < 2) return null;
  const displayUnit = unit ?? loadStore().settings.weightUnit ?? "lb";
  const unitName = displayUnit === "lb" ? "pounds" : "kilograms", dates = rangeDates(to, range);
  const kgOn = new Map(trendKg.map((kg, i) => [addDays(endsOn, i + 1 - trendKg.length), kg]));
  const points = toWeightUnit(dates.map((d) => kgOn.get(d) ?? null), displayUnit), format = (v: number | null) => v === null ? "—" : `${v} ${displayUnit}`;
  return (
    <section className="shell"><div className="surface flex flex-col gap-3 p-4">
      <h2 className="m-0 font-display text-heading-sm font-semibold leading-heading-sm tracking-heading-sm text-charcoal">Weight trend</h2>
      <MetricReading dates={dates} range={range} width={300} height={56} none={`No trend in the ${RANGE_SPAN[range]}.`} metric={{ eyebrow: `Weight trend in ${unitName}`, points, format,
        stroke: "var(--color-gauge-calories)", value: format(points.findLast((p) => p !== null) ?? null), round: (v) => Math.round(v * 10) / 10,
        footnote: `${phased ? "The line through your weigh-ins" : "A 20-day average"}, in ${unitName}. Day-to-day water is smoothed out.` }} />
    </div></section>
  );
}
