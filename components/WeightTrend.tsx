"use client";

import Sparkline from "@/components/Sparkline";
import { shouldMountWeightTrend } from "@/lib/estimator-client";
import type { ExpenditureResponse } from "@/lib/api-types";
import { LB_PER_KG, type WeightUnit } from "@/lib/health/units";
import { loadStore } from "@/lib/store";

export const WEIGHT_LB_PER_KG = LB_PER_KG;
export const toWeightUnit = (points: (number | null)[], unit: WeightUnit): (number | null)[] =>
  points.map((kg) => (kg === null ? null : Math.round((unit === "lb" ? kg * WEIGHT_LB_PER_KG : kg) * 10) / 10));
export const toPounds = (points: (number | null)[]) => toWeightUnit(points, "lb");

export default function WeightTrend({ status, weighInCount, trendKg, unit, phase = null }: {
  status: ExpenditureResponse["status"]; weighInCount: number; trendKg: (number | null)[];
  unit?: WeightUnit; phase?: ExpenditureResponse["phase"];
}) {
  if (!shouldMountWeightTrend(status, weighInCount, phase)) return null;
  const phased = phase === "provisional" || phase === "adaptive";
  if (phased && trendKg.filter((p) => p !== null).length < 2) return null;
  const displayUnit = unit ?? loadStore().settings.weightUnit ?? "lb";
  const unitName = displayUnit === "lb" ? "pounds" : "kilograms";
  return (
    <section className="shell"><div className="surface flex flex-col gap-3 p-4">
      <h2 className="m-0 font-display text-heading-sm font-semibold leading-heading-sm tracking-heading-sm text-charcoal">Weight trend</h2>
      <Sparkline points={toWeightUnit(trendKg, displayUnit)} label={`Weight trend in ${unitName}`} stroke="var(--color-gauge-calories)" />
      <p className="text-tiny font-normal text-muted">
        {phased ? `The line through your weigh-ins, in ${unitName}.` : `A 20-day average, in ${unitName}.`} Day-to-day water is smoothed out.
      </p>
    </div></section>
  );
}
