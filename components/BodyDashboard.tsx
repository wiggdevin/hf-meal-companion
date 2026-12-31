"use client";

import { useId, useRef, useState } from "react";
import WeighInField from "@/components/coach/attachments/WeighInField";
import Sparkline from "@/components/Sparkline";
import HealthMetricCard, { Figure } from "@/components/HealthMetricCard";
import { Button, EmptyState } from "@/components/ui";
import ProfileReadAlert from "@/components/ProfileReadAlert";
import TdeeLines from "@/components/TdeeLines";
import WeightTrend from "@/components/WeightTrend";
import { sleepText } from "@/components/BodyTodayCard";
import { formatWeight, kgToLb as kilogramsToPounds, lbToKg, type WeightUnit } from "@/lib/health/units";
import { loadStore } from "@/lib/store";
import type { DailyHealthResponse, DailyHealthRow } from "@/lib/health/contract";
import { PROFILE_UNAVAILABLE, type ProfileState } from "@/lib/tdee";
import type { ExpenditureResponse } from "@/lib/api-types";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import { lastSeen } from "@/lib/health/last-seen";
import type { EstimateStatus } from "@/lib/health/body-page";
import Notice from "@/components/ui/Notice";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import LiquidBody from "@/components/body/LiquidBody";
import { springScrollTo } from "@/lib/dom/spring-scroll";

export { lastSeen };
export const kgToLb = (kg: number): number => kilogramsToPounds(kg);
export const daysWithData = (points: (number | null)[]): number => points.filter((p) => p !== null).length;
export const formatMetric = (v: number | null, unit: string): string => v === null ? "—" : `${(Math.round(v * 10) / 10).toLocaleString("en-US")} ${unit}`;

const SERIES = { weight: "var(--color-gauge-calories)", sleep: "var(--color-clay)", steps: "var(--color-gauge-water)", energy: "var(--color-gauge-carbs)" };
const NEUTRAL = "var(--color-text-secondary)", MUTED = "text-tiny font-normal text-muted";
const BANDS: Record<ActivityContextV1["band"], string> = { lower: "Lower than usual", usual: "Near usual", higher: "Higher than usual", insufficient: "Keep syncing" };

export type MetricCardSpec = { key: string; eyebrow: string; value: string; points: (number | null)[]; stroke: string; footnote: string };
export type MovementPattern = { label: string; currentCoverage: string; baselineCoverage: string };
export type ProfileFailureProps = { profileFailed: true; onRetryProfile: () => void } | { profileFailed?: false; onRetryProfile?: never };
export type BodyDashboardProps = {
  response: DailyHealthResponse; chart: DailyHealthRow[]; fetchedAt: string | null; offline: boolean;
  onOpenSources: () => void; estimate?: ExpenditureResponse | null; estimateStatus?: EstimateStatus;
  onRetryEstimate?: () => void; profile?: ProfileState;
} & ProfileFailureProps;

const latest = <T,>(pts: (T | null)[]) => { for (let i = pts.length - 1; i >= 0; i -= 1) if (pts[i] !== null) return pts[i]; return null; };
const weekChange = (pts: (number | null)[], unit: string) => {
  const seen = pts.filter((p): p is number => p !== null); if (seen.length < 2) return null;
  const diff = Math.round((seen[seen.length - 1] - seen[0]) * 10) / 10;
  return diff === 0 ? "No change this week" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} ${unit} this week`;
};

export function bodyMetricSeries(days: readonly DailyHealthRow[], weightUnit: WeightUnit = "lb"): MetricCardSpec[] {
  const s = (eyebrow: string, points: (number | null)[], stroke: string, unit: string, fmt?: (v: number | null) => string): MetricCardSpec =>
    ({ key: eyebrow, eyebrow, points, stroke, value: fmt ? fmt(latest(points)) : formatMetric(latest(points), unit), footnote: `${daysWithData(points)} of ${days.length} days with data` });
  return [
    s("Weight", days.map((d) => d.body_mass_kg === null ? null : Math.round((weightUnit === "lb" ? kgToLb(d.body_mass_kg) : d.body_mass_kg) * 10) / 10),
      SERIES.weight, weightUnit, (v) => v === null ? "—" : formatWeight(weightUnit === "lb" ? lbToKg(v) : v, weightUnit)),
    s("Sleep", days.map((d) => d.sleep_minutes), SERIES.sleep, "min", (v) => (v === null ? "—" : sleepText(v))),
    s("Steps", days.map((d) => d.steps), SERIES.steps, "steps"),
    s("Device active energy estimate", days.map((d) => d.active_kcal), SERIES.energy, "kcal"),
    s("Resting heart rate", days.map((d) => d.resting_heart_rate ?? null), NEUTRAL, "bpm"),
    s("HRV", days.map((d) => d.hrv_sdnn ?? null), NEUTRAL, "ms"),
    s("Readiness", days.map((d) => d.readiness_score ?? null), NEUTRAL, "score"),
  ];
}

export const movementPattern = (ctx?: ActivityContextV1): MovementPattern => ({
  label: ctx ? BANDS[ctx.band] : BANDS.insufficient,
  currentCoverage: `${ctx?.currentDays ?? 0} of 7 recent days`, baselineCoverage: `${ctx?.baselineDays ?? 0} of 28 usual-range days`,
});

/** The entry opens under its button, which can be at the end of the screen. The middle of the screen is still above a phone's keyboard.
 * Not `scrollIntoView`: the field takes the focus in the same moment, and a browser then drops a smooth scroll. */
const upToMiddle = (el: HTMLElement | null) => {
  const box = el?.getBoundingClientRect(), below = box ? box.top + box.height / 2 - window.innerHeight / 2 : 0;
  return below > 0 ? springScrollTo(window.scrollY + below, window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) : undefined;
};

export default function BodyDashboard({
  response, chart, fetchedAt, offline, onOpenSources, estimate = null, estimateStatus,
  onRetryEstimate, profile = PROFILE_UNAVAILABLE, profileFailed, onRetryProfile,
}: BodyDashboardProps) {
  const weightUnit = loadStore().settings.weightUnit ?? "lb";
  const series = bodyMetricSeries(chart, weightUnit), [weight, ...others] = series;
  const empty = series.every((s) => !daysWithData(s.points)), weighed = daysWithData(weight.points) > 0;
  const change = weekChange(weight.points, weightUnit);
  const [weighing, setWeighing] = useState(false), [draft, setDraft] = useState({ unit: weightUnit, text: "" });
  const logButton = useRef<HTMLButtonElement>(null), weighId = useId();
  const closeWeighIn = () => { setWeighing(false); logButton.current?.focus({ preventScroll: true }); };
  const logWeight = <Button ref={logButton} variant={empty ? "primary" : "secondary"} aria-expanded={weighing} aria-controls={weighId}
    onClick={() => setWeighing((open) => !open)}>Log weight</Button>;
  const status = estimateStatus ?? (estimate ? "ready" : "loading"), pattern = movementPattern(estimate?.activityContext);

  return (
    <div className="flex flex-col gap-4">
      {profileFailed && <ProfileReadAlert onRetry={onRetryProfile} pad />}
      {offline && fetchedAt && <p className={`px-1 ${MUTED}`}>Offline — last synced {lastSeen(fetchedAt)}.</p>}
      {/* The entry keeps its place when the first weight turns the empty state into cards: its Undo is still open then. */}
      <div onKeyDown={(e) => { if (e.key === "Escape" && weighing) { e.preventDefault(); closeWeighIn(); } }}>
        {empty ? (
          <EmptyState title="No health data yet" body="Connect a source, or log a weight, and the last seven days appear here."
            action={<div className="flex flex-wrap justify-center gap-2">{logWeight}<Button onClick={onOpenSources}>Connect health sources</Button></div>} />
        ) : <CardFrame as="section" tone="ink" size="lg" aria-label="Weight">
          <div className="flex items-center justify-between gap-3">
            <p className="eyebrow m-0 text-muted">Weight</p>
            {change && <span className="rounded-full border border-hairline px-3 py-1 text-caption font-medium text-charcoal">{change}</span>}
          </div>
          {weighed && <Figure value={weight.value} numeral="text-numeral-xl" />}
          {daysWithData(weight.points) > 1 && <Sparkline points={weight.points} stroke={weight.stroke} width={300} height={56} label="Weight, last seven days" className="h-auto w-full" />}
          <div className="flex items-center justify-between gap-3">
            <p className="m-0 text-tiny font-normal text-muted">{weighed ? weight.footnote : "No weight in the last seven days."}</p>
            {logWeight}
          </div>
        </CardFrame>}
        <DisclosurePanel id={weighId} open={weighing} keepMounted={false} spring="snappy" className="pt-3">
          <div ref={upToMiddle}><WeighInField unit={weightUnit} value={draft.unit === weightUnit ? draft.text : ""}
            onValueChange={(text) => setDraft({ unit: weightUnit, text })} onClose={closeWeighIn} /></div>
        </DisclosurePanel>
      </div>
      {!empty && <>
        <h2 className="m-0 px-1 pt-2 font-display text-heading-sm font-semibold text-charcoal">This week</h2>
        <div className="grid grid-cols-2 gap-3 [&>.shell]:h-full [&>.shell>.surface]:h-full">
          {others.map((c) => (
            <HealthMetricCard key={c.key} eyebrow={c.eyebrow} value={c.value} points={c.points} stroke={c.stroke} footnote={c.footnote} />
          ))}
        </div>
      </>}
      {estimate && <WeightTrend status={estimate.status} weighInCount={estimate.weighInCount} phase={estimate.phase} trendKg={estimate.weightTrendSeriesKg ?? []} unit={weightUnit} />}
      {estimate && <CardFrame as="section" size="sm" title="Movement pattern" meta={pattern.label}><p className={`m-0 ${MUTED}`}>{pattern.currentCoverage} · {pattern.baselineCoverage}</p></CardFrame>}
      <LiquidBody />
      <CardFrame as="section" size="md" title="What you burn">
        {estimate === null ? (status === "error"
          ? <Notice tone="error" title="Couldn't load your burn estimate" action={onRetryEstimate ? { label: "Try again", onClick: onRetryEstimate } : undefined} />
          : <p role="status" className={`m-0 ${MUTED}`}>Loading your burn estimate…</p>)
          : <TdeeLines estimate={estimate} profile={profile} days={response.days} />}
      </CardFrame>
      <CardFrame as="section" size="md" title="Sources">
        {!response.sources.length && <p className={`m-0 ${MUTED}`}>No source yet. Connect your phone in Settings.</p>}
        {response.sources.map((src) => <div key={src.id} className="flex items-center justify-between gap-3">
          <span className="text-caption font-normal text-graphite">{src.device_label ?? src.kind}</span>
          <span className={MUTED}>{src.revoked ? "revoked" : `last received ${lastSeen(src.last_received_at)}`}</span>
        </div>)}
        <Button className="self-start" onClick={onOpenSources}>Manage sources</Button>
      </CardFrame>
    </div>
  );
}
