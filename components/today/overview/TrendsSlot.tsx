"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence } from "motion/react";
import { createPortal } from "react-dom";
import MetricChips, { METRIC_LABEL } from "@/components/charts/MetricChips";
import MiniTrend from "@/components/charts/MiniTrend";
import TrendBars, { type TrendColumn } from "@/components/charts/TrendBars";
import TrendLine from "@/components/charts/TrendLine";
import Segmented, { tabId } from "@/components/ui/Segmented";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import { lazySheet } from "@/components/ui/lazy-sheet";
import type { OverviewData } from "@/components/today/overview/types";
import type { WeightUnit } from "@/lib/health/units";
import { insights } from "@/lib/trends/insights";
import { dailyPoints, formatMetric, goalProgress, monthDay, sevenDayMean, weekdayShort, weeklyPoints,
  type TrendDay, type TrendMetric, type TrendPoint } from "@/lib/trends/series";
import { STREAK_LABEL, STREAK_MEANS, streakFigure, streaks } from "@/lib/trends/streaks";
import { hasHealthField, type DoneWorkout, type HealthWindow, type WorkoutWindow } from "@/lib/trends/sources";
import { useTrends } from "@/lib/trends/use-trends";
import { lengthText } from "@/lib/training/figures";
import type { WaterUnit } from "@/lib/water-units";
import charts from "@/components/charts/Charts.module.css";
import styles from "@/components/today/overview/TrendsCard.module.css";

type TodaySheets = typeof import("@/app/_today/sheets");
const fromTodaySheet = <K extends keyof TodaySheets>(name: K) =>
  () => import("@/app/_today/sheets").then((all) => ({ default: all[name] }));
const RecapSheet = lazySheet(fromTodaySheet("RecapSheet"), "Recap");

type Range = "week" | "month";
type Units = { weightUnit: WeightUnit; waterUnit: WaterUnit };
type Health = HealthWindow | { status: "loading" };
type Workouts = WorkoutWindow | { status: "loading" };

const MINIS: TrendMetric[] = ["kcal", "sleep", "activity"];
const HEALTH_METRICS = new Set<TrendMetric>(["sleep", "activity", "weight"]);
const INTAKE = new Set<TrendMetric>(["kcal", "protein"]);
const HEALTH_FIELDS = { sleep: ["sleep_minutes"], activity: ["steps", "active_kcal"] } as const;
const NOUN: Record<TrendMetric, string> = {
  kcal: "calories", protein: "protein", water: "water", sleep: "sleep", activity: "activity", weight: "weight",
};
const GOAL_COPY: Partial<Record<TrendMetric, string>> = {
  kcal: "Within 10% of your calorie target", protein: "Protein target reached", water: "Water goal reached",
};
const needsConnect = (m: TrendMetric, h: Health, w: Workouts) =>
  h.status === "ok" && (m === "sleep" || (m === "activity" && (w.status === "off" || (w.status === "ok" && w.workouts.length === 0))))
  && !HEALTH_FIELDS[m].some((f) => hasHealthField(h.rows, f));

/** Over a chart that has workouts and no bars. */
const NO_BARS: Record<Health["status"], string> = { ok: "No active calories in these days.", unavailable: "Active calories can't be read right now.", off: "\u00a0", loading: "\u00a0" };
const doneIn = (w: Workouts, pts: TrendPoint[]) =>
  w.status === "ok" ? w.workouts.filter(({ date }) => pts.some((p) => p.date <= date && date <= p.end)) : [];
const counted = (done: DoneWorkout[]) => `${done.length} ${done.length === 1 ? "workout" : "workouts"}`;
/** ", 45 min", or nothing where no whole minute is known. */
const timed = (done: DoneWorkout[]) => { const min = done.reduce((sum, w) => sum + w.minutes, 0); return min > 0 ? `, ${lengthText(min * 60_000)}` : ""; };

function workoutLine(w: Workouts, done: DoneWorkout[], span: string): string | null {
  if (w.status === "loading") return "Loading workouts…";
  if (w.status === "off") return null;
  if (w.status === "unavailable") return "Workouts can't be read right now.";
  return done.length > 0 ? `${counted(done)} in the ${span}${timed(done)}.` : `No workouts recorded in the ${span}.`;
}

export function describePoint(metric: TrendMetric, p: TrendPoint, range: Range, units: Units, done: DoneWorkout[] = []): string {
  const when = range === "week" ? weekdayShort(p.date) : `Week of ${monthDay(p.date)}`;
  const did = done.length === 0 ? "" : ` · ${range === "week" ? done.map((w) => `${w.name}${timed([w])}`).join(" · ") : `${counted(done)}${timed(done)}`}`;
  if (p.value === null) {
    if (did) return `${when}${did}`;
    return `${when} · ${p.partial && INTAKE.has(metric) ? `${NOUN[metric]} not measured` : INTAKE.has(metric) || metric === "water" ? "nothing logged" : "no data"}`;
  }
  const floor = p.partial ? (INTAKE.has(metric) ? "at least " : "so far ") : "";
  const avg = range === "month" && metric !== "weight" ? " a day" : "";
  const target = p.target !== null ? ` · target ${formatMetric(metric, p.target, units)}` : "";
  return `${when} · ${floor}${formatMetric(metric, p.value, units)}${avg}${target}${range === "month" ? ` · ${p.days} of 7 days` : ""}${did}`;
}

function emptyLine(m: TrendMetric, pts: TrendPoint[], h: Health, w: Workouts, done: DoneWorkout[]): { text: string; connect?: boolean } | null {
  if (pts.some((p) => p.value !== null)) return null;
  if (HEALTH_METRICS.has(m)) {
    if (h.status === "loading" || (m === "activity" && w.status === "loading")) return { text: "Loading…" };
    if (done.length > 0) return null;
    if (h.status === "off") return { text: "Health data isn't available here." };
    if (h.status === "unavailable") return { text: "Health data isn't available right now." };
    if (m === "activity" && w.status === "unavailable") return { text: "No active calories in these days. Workouts can't be read right now." };
    if (needsConnect(m, h, w)) return { text: `No ${NOUN[m]} recorded in these days. Connect a source in Settings.`, connect: true };
    return { text: m === "weight" ? "No weigh-ins in these days." : `No ${NOUN[m]} recorded in these days.` };
  }
  if (m === "water") return { text: "No water logged in these days yet." };
  return { text: pts.some((p) => p.partial) ? `No ${NOUN[m]} measured in these days.` : "Nothing logged in these days yet." };
}

function goalLine(metric: TrendMetric, days: TrendDay[], range: Range): string | null {
  const span = range === "week" ? days.slice(-7) : days;
  if (INTAKE.has(metric) && !span.some((d) => (metric === "kcal" ? d.kcalTarget : d.proteinTarget) !== null)) {
    return "Targets start once your profile is finished.";
  }
  const p = goalProgress(dailyPoints(span, metric), metric);
  return p ? `${GOAL_COPY[metric]} on ${p.met} of ${p.of} ${p.of === 1 ? "day" : "days"}.` : null;
}

/** Expandable "Your week" mini-trends row with 7-day/4-week charts, streaks, and insights. */
export default function TrendsSlot({ data, active }: { data: OverviewData; active: boolean }) {
  const [open, setOpen] = useState(false), [metric, setMetric] = useState<TrendMetric>("kcal"), [recap, setRecap] = useState(false);
  const { days, health, workouts } = useTrends({ store: data.store, today: data.today, active, open, cupsNow: data.water?.cups });
  const [range, setRange] = useState<Range>("week"), [selected, setSelected] = useState<number | null>(null);
  const panelId = useId(), chartId = useId();
  const units: Units = { weightUnit: data.store?.settings.weightUnit ?? "lb", waterUnit: data.water?.unit ?? "cups" };
  const points = useMemo(() => (!days ? []
    : range === "week" ? dailyPoints(days.slice(-7), metric, units.weightUnit) : weeklyPoints(days, metric, units.weightUnit)),
  [days, metric, range, units.weightUnit]);
  const found = useMemo(() => (days ? insights(days) : []), [days]);
  const runs = useMemo(() => (days ? streaks(days) : []), [days]);
  if (!data.store) return null;

  const doneOf = (pts: TrendPoint[]) => (metric === "activity" ? doneIn(workouts, pts) : []), done = doneOf(points);
  const cols: TrendColumn[] = points.map((p) => ({
    label: range === "week" ? weekdayShort(p.date) : monthDay(p.date), describe: describePoint(metric, p, range, units, doneOf([p])),
    value: p.value, target: p.target, partial: p.partial, trained: range === "week" && doneOf([p]).length > 0,
  }));
  const known = points.filter((p) => p.value !== null && !p.partial).map((p) => p.value as number);
  const mean = known.length ? { value: known.reduce((a, b) => a + b, 0) / known.length, n: known.length } : null;
  const label = METRIC_LABEL[metric], span = range === "week" ? "last 7 days" : "last 4 weeks";
  const empty = emptyLine(metric, points, health, workouts, done), goal = days ? goalLine(metric, days, range) : null;
  const trained = metric === "activity" && !empty ? workoutLine(workouts, done, span) : null;
  const averages = mean ? `averages ${formatMetric(metric, mean.value, units)} over ${mean.n} ${range === "week" ? "day" : "week"}${mean.n === 1 ? "" : "s"}` : null;
  const chartProps = { cols, metric, selected, onSelect: setSelected, caption: `${label}, ${span}`, valueHeading: label,
    summary: `${label}, ${span}: ${[averages, done.length > 0 && `${counted(done)}${timed(done)}`].filter(Boolean).join(". ") || "no data"}.` };
  const readout = selected !== null && cols[selected] ? cols[selected].describe
    : mean ? `${range === "week" ? "7-day" : "4-week"} average ${formatMetric(metric, mean.value, units)}`
      : trained && points.every((p) => p.value === null) ? NO_BARS[health.status] : "\u00a0";

  return <CardFrame as="section" size="sm" aria-label="Your week">
    <h2 className="sr-only">Your week</h2>
    <div className={styles.row}>
      {MINIS.map((m) => {
        const recent = days ? dailyPoints(days.slice(-7), m, units.weightUnit) : [], did = m === "activity" ? doneIn(workouts, recent) : [];
        const loading = HEALTH_METRICS.has(m) && (health.status === "loading" || (m === "activity" && workouts.status === "loading"));
        const avg = days ? sevenDayMean(days, m, units.weightUnit) : null;
        const fig = avg !== null ? `${formatMetric(m, avg, units)} avg`
          : did.length > 0 ? counted(did) : loading ? "…" : needsConnect(m, health, workouts) ? "Connect" : "No data";
        return <button key={m} type="button" className={`${styles.mini} tap`} aria-expanded={open && metric === m}
          aria-controls={open ? panelId : undefined}
          aria-label={`${METRIC_LABEL[m]}: ${fig}. ${open && metric === m ? "Close" : "Open"} chart`}
          onClick={() => { setSelected(null); if (open && metric === m) setOpen(false); else { setMetric(m); setOpen(true); } }}>
          <span className="text-overline uppercase text-muted">{METRIC_LABEL[m]}</span>
          <MiniTrend metric={m} values={recent.map((p) => p.value)} partial={recent.map((p) => p.partial)} />
          <span className="truncate text-tiny font-semibold text-charcoal">{fig}</span>
        </button>;
      })}
    </div>
    <DisclosurePanel id={panelId} open={open} keepMounted={false}>
      <div className={styles.open}>
        <MetricChips value={metric} onChange={(next) => { setMetric(next); setSelected(null); }} />
        <Segmented label="Range" panel={chartId} value={range} onChange={(next) => { setRange(next); setSelected(null); }}
          options={[{ value: "week", label: "7 days" }, { value: "month", label: "4 weeks" }]} />
        <div id={chartId} role="tabpanel" aria-labelledby={tabId(range)} className="flex flex-col gap-2">
          <p className={`m-0 text-caption text-charcoal ${metric === "activity" ? "" : "truncate"}`} aria-live="polite">{empty ? "\u00a0" : readout}</p>
          {empty ? <p className="m-0 text-caption text-muted" data-empty={metric}>
            {empty.connect ? <Link className="underline" href="/settings">{empty.text}</Link> : empty.text}
          </p> : metric === "weight" ? <TrendLine {...chartProps} maxGap={range === "week" ? 3 : 1} /> : <TrendBars {...chartProps} />}
          {goal && <p className="m-0 text-caption text-graphite">{goal}</p>}
          {trained && <p className="m-0 flex items-center gap-2 text-caption text-graphite">
            {cols.some((c) => c.trained) && <svg width={6} height={6} viewBox="0 0 6 6" aria-hidden="true"><circle className={charts.training} cx={3} cy={3} r={2.5} /></svg>}
            {trained}
          </p>}
        </div>
        <div className={styles.streaks} role="list" aria-label="Streaks">
          {runs.map((s) => <div key={s.kind} role="listitem" className={styles.streak}
            aria-label={`${STREAK_LABEL[s.kind]}: ${streakFigure(s)} ${STREAK_MEANS[s.kind]}`}>
            <span aria-hidden="true" className="text-heading font-display text-charcoal">{streakFigure(s)}</span>
            <span aria-hidden="true" className="truncate text-tiny text-muted">{STREAK_LABEL[s.kind]}</span>
          </div>)}
        </div>
        {found.length > 0 && <ul className={styles.insights} aria-label="What your days show">
          {found.map((i) => <li key={i.kind} className={`${styles.insight} text-caption text-charcoal`}>{i.text}</li>)}
        </ul>}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" aria-haspopup="dialog" onClick={() => setRecap(true)}>Recap</Button>
          <Link href="/week" className="tap inline-flex min-h-11 items-center text-caption font-semibold text-charcoal underline">See week</Link>
        </div>
      </div>
    </DisclosurePanel>
    {typeof document !== "undefined" && createPortal(<AnimatePresence>
      {recap && <RecapSheet key="recap" store={data.store} today={data.today} onClose={() => setRecap(false)} />}
    </AnimatePresence>, document.body)}
  </CardFrame>;
}
