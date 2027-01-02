"use client";

import { useId, useRef, useState } from "react";
import dynamic from "next/dynamic";
import WeighInField from "@/components/coach/attachments/WeighInField";
import HealthMetricCard, { MetricReading, type Metric } from "@/components/HealthMetricCard";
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
import { RANGE_SPAN, useBodyRange, type BodyRange } from "@/lib/health/body-range";
import { monthDay } from "@/lib/trends/series";
import Notice from "@/components/ui/Notice";
import Segmented, { tabId } from "@/components/ui/Segmented";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import LiquidBody from "@/components/body/LiquidBody";
import { hoursText } from "@/components/body/SleepRecoveryCard";
import { springScrollTo } from "@/lib/dom/spring-scroll";

const Signals = dynamic(() => import("@/components/health-week/Signals"));
export { lastSeen };
export const kgToLb = (kg: number): number => kilogramsToPounds(kg);
export const daysWithData = (points: (number | null)[]): number => points.filter((p) => p !== null).length;
export const formatMetric = (v: number | null, unit: string): string => v === null ? "—" : `${(Math.round(v * 10) / 10).toLocaleString("en-US")} ${unit}`;

const SERIES = { weight: "var(--color-gauge-calories)", sleep: "var(--color-clay)", steps: "var(--color-gauge-water)", energy: "var(--color-gauge-carbs)" };
const NEUTRAL = "var(--color-text-secondary)", MUTED = "text-tiny font-normal text-muted";
const RANGES: { value: BodyRange; label: string }[] = [{ value: "week", label: "1 week" }, { value: "month", label: "4 weeks" }, { value: "quarter", label: "3 months" }];
const RANGE_TITLE: Record<BodyRange, string> = { week: "This week", month: "Last 4 weeks", quarter: "Last 3 months" };
const BANDS: Record<ActivityContextV1["band"], string> = { lower: "Lower than usual", usual: "Near usual", higher: "Higher than usual", insufficient: "Keep syncing" };

export type MetricCardSpec = Metric & { key: string };
export type MovementPattern = { label: string; currentCoverage: string; baselineCoverage: string };
export type ProfileFailureProps = { profileFailed: true; onRetryProfile: () => void } | { profileFailed?: false; onRetryProfile?: never };
export type BodyDashboardProps = {
  response: DailyHealthResponse; chart: DailyHealthRow[]; fetchedAt: string | null; offline: boolean;
  onOpenSources: () => void; estimate?: ExpenditureResponse | null; estimateStatus?: EstimateStatus;
  onRetryEstimate?: () => void; profile?: ProfileState;
} & ProfileFailureProps;

const latest = <T,>(pts: (T | null)[]) => { for (let i = pts.length - 1; i >= 0; i -= 1) if (pts[i] !== null) return pts[i]; return null; };
const round1 = (n: number) => Math.round(n * 10) / 10;
/** From the first weigh-in of the range to the newest, also where the line shows weekly averages. In a longer range the first can be recent, so its date is said. */
const changeText = ({ points }: Metric, dates: string[], range: BodyRange, unit: string) => {
  const first = points.findIndex((p) => p !== null), last = points.findLastIndex((p) => p !== null); if (first === last) return null;
  const diff = round1(points[last]! - points[first]!), when = range === "week" ? "this week" : `since ${monthDay(dates[first])}`;
  return diff === 0 ? `No change ${when}` : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} ${unit} ${when}`;
};

export function bodyMetricSeries(days: readonly DailyHealthRow[], weightUnit: WeightUnit = "lb"): MetricCardSpec[] {
  const s = (eyebrow: string, points: (number | null)[], stroke: string, unit: string, format = (v: number | null) => formatMetric(v, unit), more: Partial<Metric> = {}): MetricCardSpec =>
    ({ key: eyebrow, eyebrow, points, stroke, format, value: format(latest(points)), footnote: `${daysWithData(points)} of ${days.length} days with data`, ...more });
  return [
    s("Weight", days.map((d) => d.body_mass_kg === null ? null : Math.round((weightUnit === "lb" ? kgToLb(d.body_mass_kg) : d.body_mass_kg) * 10) / 10),
      SERIES.weight, weightUnit, (v) => v === null ? "—" : formatWeight(weightUnit === "lb" ? lbToKg(v) : v, weightUnit), { round: round1 }),
    s("Sleep", days.map((d) => d.morning?.minutes ?? d.sleep_minutes), SERIES.sleep, "min", (v) => (v === null ? "—" : sleepText(v)), { say: hoursText }),
    s("Steps", days.map((d) => d.steps), SERIES.steps, "steps"),
    s("Device active energy estimate", days.map((d) => d.active_kcal), SERIES.energy, "kcal"),
    s("Resting heart rate", days.map((d) => d.morning ? d.morning.rhr : d.resting_heart_rate ?? null), NEUTRAL, "bpm"),
    s("HRV", days.map((d) => d.morning ? d.morning.hrv : d.hrv_sdnn ?? null), NEUTRAL, "ms"),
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
  const { range, shown, to, status: reading, days, choose, retry } = useBodyRange(chart), dates = days.map((d) => d.local_date);
  const series = bodyMetricSeries(days, weightUnit), [weight, ...others] = series;
  const empty = series.every((s) => !daysWithData(s.points)), change = changeText(weight, dates, shown, weightUnit);
  // With a source, or with anything in the days before, an empty week is not the whole story.
  const hasRecovery = !offline && response.days.some(d => d.morning?.minutes != null || d.morning?.hrv != null ||
    d.morning?.rhr != null || d.readiness_score != null || Object.keys(d.detail ?? {}).length > 0);
  const ranged = !empty || range !== "week" || response.sources.length > 0 || bodyMetricSeries(response.days).some((s) => daysWithData(s.points) > 0);
  const panelId = useId(), noticeId = useId();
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
      {hasRecovery && <CardFrame as="section" size="md"><Signals days={response.days} today={to} /></CardFrame>}
      {ranged && <div className="flex flex-col gap-2">
        <Segmented label="Range" panel={panelId} value={range} onChange={choose} options={RANGES} />
        <p role="status" className={`m-0 px-1 ${MUTED}`}>{reading === "loading" ? `Loading the ${RANGE_SPAN[range]}…`
          : empty ? "\u00a0" : shown === "quarter" ? "Each point is one week's average. Tap one to see it." : "Tap a line to see one day."}</p>
        <DisclosurePanel id={noticeId} open={reading === "failed"} keepMounted={false}><Notice tone="attention" title={`Couldn't read the ${RANGE_SPAN[range]}`}
          action={{ label: "Try again", onClick: retry }}>{`You still see the ${RANGE_SPAN[shown]}.`}</Notice></DisclosurePanel>
      </div>}
      <div id={panelId} role={ranged ? "tabpanel" : undefined} aria-labelledby={ranged ? tabId(range) : undefined} className="flex flex-col gap-4">
        {/* The entry keeps its place when the first weight turns the empty state into cards: its Undo is still open then. */}
        <div onKeyDown={(e) => { if (e.key === "Escape" && weighing) { e.preventDefault(); closeWeighIn(); } }}>
          {empty ? (
            <EmptyState title={hasRecovery ? "No chart readings yet" : ranged ? `No health data in the ${RANGE_SPAN[shown]}` : "No health data yet"}
              body={ranged ? "Choose another range, connect a source, or log a weight." : "Connect a source, or log a weight, and the last seven days appear here."}
              action={<div className="flex flex-wrap justify-center gap-2">{logWeight}<Button onClick={onOpenSources}>Connect health sources</Button></div>} />
          ) : <CardFrame as="section" tone="ink" size="lg" aria-label="Weight">
            <div className="flex items-center justify-between gap-3">
              <p className="eyebrow m-0 text-muted">Weight</p>
              {change && <span className="rounded-full border border-hairline px-3 py-1 text-caption font-medium text-charcoal">{change}</span>}
            </div>
            <MetricReading metric={weight} dates={dates} range={shown} numeral="text-numeral-xl" width={300} height={56} none={`No weight in the ${RANGE_SPAN[shown]}.`} aside={logWeight} />
          </CardFrame>}
          <DisclosurePanel id={weighId} open={weighing} keepMounted={false} spring="snappy" className="pt-3">
            <div ref={upToMiddle}><WeighInField unit={weightUnit} value={draft.unit === weightUnit ? draft.text : ""}
              onValueChange={(text) => setDraft({ unit: weightUnit, text })} onClose={closeWeighIn} /></div>
          </DisclosurePanel>
        </div>
        {!empty && <>
          <h2 className="m-0 px-1 pt-2 font-display text-heading-sm font-semibold text-charcoal">{RANGE_TITLE[shown]}</h2>
          <div className="grid grid-cols-2 gap-3 [&>.shell]:h-full [&>.shell>.surface]:h-full">
            {others.map((c) => (
              <HealthMetricCard key={c.key} metric={c} dates={dates} range={shown} />
            ))}
          </div>
        </>}
        {estimate && <WeightTrend status={estimate.status} weighInCount={estimate.weighInCount} phase={estimate.phase} trendKg={estimate.weightTrendSeriesKg ?? []}
          endsOn={estimate.localDate} to={to} range={shown} unit={weightUnit} />}
      </div>
      {estimate && <CardFrame as="section" size="sm" title="Movement pattern" meta={pattern.label}><p className={`m-0 ${MUTED}`}>{pattern.currentCoverage} · {pattern.baselineCoverage}</p></CardFrame>}
      <LiquidBody />
      <CardFrame as="section" size="md" title="What you burn">
        {estimate === null ? (status === "error"
          ? <Notice tone="error" title="Couldn't load your burn estimate" action={onRetryEstimate ? { label: "Try again", onClick: onRetryEstimate } : undefined} />
          : <p role="status" className={`m-0 ${MUTED}`}>Loading your burn estimate…</p>)
          : <TdeeLines estimate={estimate} profile={profile} days={response.days} />}
      </CardFrame>
      <CardFrame as="section" size="md" title="Sources">
        {!response.sources.length && <p className={`m-0 ${MUTED}`}>No source yet. Connect your phone in Settings. You can also import Oura readings in Routine.</p>}
        {response.sources.map((src) => <div key={src.id} className="flex items-center justify-between gap-3">
          <span className="text-caption font-normal text-graphite">{src.device_label ?? src.kind}</span>
          <span className={MUTED}>{src.revoked ? "revoked" : `last received ${lastSeen(src.last_received_at)}`}</span>
        </div>)}
        <Button className="self-start" onClick={onOpenSources}>Manage sources</Button>
      </CardFrame>
    </div>
  );
}
