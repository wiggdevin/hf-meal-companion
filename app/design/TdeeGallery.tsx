"use client";
import { useState } from "react";
import { MotionConfig } from "motion/react";
import TdeeLines from "@/components/TdeeLines";
import WeightTrend from "@/components/WeightTrend";
import DayCompleteControl from "@/components/today/DayCompleteControl";
import type { ExpenditureResponse } from "@/lib/api-types";
import { PROFILE_UNAVAILABLE } from "@/lib/tdee";
import type { StoredDay } from "@/lib/types";
import { GalleryBlock, GalleryCard, GalleryMain } from "@/app/design/gallery-ui";
const TODAY = "2026-10-04", LOGGED: StoredDay = { date: TODAY, eaten: { "meal-1": "2026-10-04T08:10:00.000Z" } };
const TREND = Array.from({ length: 21 }, (_, d) => d === 9 ? null : Math.round((80 - d * 0.05) * 10) / 10);
const BASE: ExpenditureResponse = { status: "burn_in", localDate: TODAY, tdeeKcal: null, weightTrendKg: null, confidence: 0,
  intakeCompleteness: 0, qualifiedDays: 0, weighInCount: 0, reason: null, engineVersion: "exp-3.1.0", profileTdeeKcal: 1_900,
  learningDaysRemaining: 21, phase: "starting", tdeeLowKcal: 1_620, tdeeHighKcal: 2_190, dataWeight: 0, seedSource: "revision",
  proposalEligible: false, reviewFlag: null };
const fx = (name: string, note: string, status: ExpenditureResponse["status"], phase: ExpenditureResponse["phase"],
  kcal: number | null, low: number | null, high: number | null, w: number, q: number, n: number, trend: number | null,
  reason: string | null, series?: (number | null)[], extra?: Partial<ExpenditureResponse>) => ({ name, note, est: { ...BASE, status,
  phase, tdeeKcal: kcal, tdeeLowKcal: low, tdeeHighKcal: high, dataWeight: w, confidence: w, qualifiedDays: q, weighInCount: n,
  weightTrendKg: trend, reason, ...(series ? { weightTrendSeriesKg: series } : {}), ...extra } });
const TDEE_FIXTURES: { name: string; note: string; est: ExpenditureResponse }[] = [
  fx("Starting", "phase starting · status burn_in · no learned number yet", "burn_in", "starting", null, 1_620, 2_190,
    0, 3, 4, null, "Starting estimate — learning from your days, 3 of 14 counted"),
  fx("Provisional", "phase provisional · status burn_in WITH a number (new in exp-3)", "burn_in", "provisional", 2_010, 1_840, 2_180,
    0.25, 13, 9, 79.2, "Learning — 13 of 14 counted days in the last 28", TREND.map((kg, i) => i < 15 ? null : kg)),
  fx("Adaptive, still blending", "phase adaptive · status estimating · dataWeight 0.8", "estimating", "adaptive", 2_050, 1_900,
    2_200, 0.8, 19, 16, 79.1, "Needs four weeks of history before suggesting a change", TREND),
  fx("Adaptive, fully learned", "phase adaptive · dataWeight 1 · proposal eligible", "estimating", "adaptive", 2_080, 1_930, 2_230,
    1, 25, 22, 79.0, null, TREND, { proposalEligible: true }),
  fx("Adaptive, with a fluid cycle", "fluidCycleDays 27 · a gate reason in the note slot", "estimating", "adaptive", 2_060, 1_910,
    2_210, 0.9, 16, 20, 79.0, "16 of 21 counted days in the last 28", TREND, { fluidCycleDays: 27 }),
  fx("Held", "status held · phase provisional · the last estimate stays", "held", "provisional", 2_020, 1_850, 2_190, 0.4, 15, 7,
    null, "Holding the last estimate — no weigh-in in the last 2 days", TREND),
  fx("Needs a check", "reviewFlag far_from_seed · proposals paused", "estimating", "adaptive", 2_640, 2_420, 2_860, 0.9, 22, 20, 79.0,
    "Your logged intake and weight don't fit together — check that every counted day is complete", TREND,
    { reviewFlag: "far_from_seed" }),
  fx("No profile", "status held · phase starting · no seed, so no number", "held", "starting", null, null, null, 0, 0, 0, null,
    "Finish your profile — the estimate starts from your own numbers", undefined, { profileTdeeKcal: null, seedSource: null }),
  { name: "Older row (exp-2)", note: "phase absent · the previous engine's estimating row", est: { status: "estimating", localDate: TODAY,
    tdeeKcal: 2_180, weightTrendKg: 79.1, confidence: 0.8, intakeCompleteness: 1, qualifiedDays: 18, weighInCount: 21, reason: null,
    engineVersion: "exp-2.0.0", profileTdeeKcal: 1_900, weightTrendSeriesKg: TREND } satisfies ExpenditureResponse }];
const DEMOS: [string, string, string, StoredDay, boolean?, boolean?][] = [
  ["Today, not marked", "a meal ticked; tap to mark, tap again to clear", TODAY, LOGGED],
  ["An earlier day, marked", "the copy names that day, not today", "2026-10-02",
    { ...LOGGED, date: "2026-10-02", dayCompleteAt: "2026-10-02T21:00:00.000Z" }],
  ["The write fails", "the tick returns and a notice says so", TODAY, LOGGED, true],
  ["Reduced motion", "the fill and the notice arrive at once", TODAY, LOGGED, false, true],
  ["Nothing logged, or a later day", "no control at all", TODAY, { date: TODAY }]];
function DayCompleteDemo({ date, initial, fails = false }: { date: string; initial: StoredDay; fails?: boolean }) {
  const [day, setDay] = useState(initial);
  const save = (_d: string, done: boolean) => new Promise<StoredDay>((resolve, reject) => setTimeout(() => {
    if (fails) { reject(new Error("offline")); return; }
    const next = { ...day, dayCompleteAt: done ? new Date().toISOString() : undefined }; setDay(next); resolve(next); }, 600));
  return <DayCompleteControl date={date} today={TODAY} readDay={() => day} save={save} />; }
const CLS = "m-0 text-heading-sm font-semibold text-charcoal";
export default function TdeeGallery() {
  return <GalleryMain title="Day fully logged" className="max-w-md gap-8 pb-40 pt-6" headingClass="px-1 font-display text-heading">
    {DEMOS.map(([t, n, d, init, fails, red]) => <GalleryBlock key={t} title={t} note={n} className="gap-2" titleClass={CLS}>
      {red ? <MotionConfig reducedMotion="always"><DayCompleteDemo date={d} initial={init} /></MotionConfig>
        : <DayCompleteDemo date={d} initial={init} fails={fails} />}</GalleryBlock>)}
    <h1 className="m-0 px-1 font-display text-heading text-charcoal">Burn estimate</h1>
    {TDEE_FIXTURES.map(({ name, note, est: e }) => <GalleryBlock key={name} title={name} note={note} className="gap-2" titleClass={CLS}>
      <GalleryCard><h3 className="m-0 text-title text-section">What you burn</h3>
        <TdeeLines estimate={e} profile={PROFILE_UNAVAILABLE} days={[]} /></GalleryCard>
      <WeightTrend status={e.status} weighInCount={e.weighInCount} phase={e.phase} trendKg={e.weightTrendSeriesKg ?? []} endsOn={e.localDate} range="month" unit="kg" />
    </GalleryBlock>)}</GalleryMain>; }
