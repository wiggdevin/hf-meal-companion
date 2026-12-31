"use client";
import CardFrame from "@/components/ui/CardFrame";
import Tag from "@/components/ui/Tag";
import type { Workout } from "@/lib/health/workouts";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText, UNKNOWN } from "@/lib/training/figures";
import { summarizeWeeklyTraining, type ExerciseProgression } from "@/lib/training/insights";
import HistoryButton from "./HistoryButton";
import type { TrainingView } from "./store";
import { plural, StatCell } from "./ui";

const fmt = (n: number) => n.toLocaleString("en-US");
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
const part = (t: string, k: number, tot: number) => (k < tot ? `${t} (${k} of ${tot})` : t);
const TREND: Record<ExerciseProgression["direction"], readonly ["sage" | "neutral" | "yellow", string]> = {
  up: ["sage", "Up"], down: ["yellow", "Lighter"], steady: ["neutral", "Steady"],
};
function progressionDetail({ latestBestLoad: load, unit, loadDelta, latestReps: reps, repsDelta }: ExerciseProgression): string {
  if (load !== null && unit !== null && loadDelta !== null) {
    return loadDelta ? `${load} ${unit} (${signed(loadDelta)} ${unit})`
      : repsDelta ? `${load} ${unit} (${signed(repsDelta)} reps)` : `${load} ${unit} (steady)`;
  }
  return reps !== null && repsDelta !== null ? (repsDelta ? `${reps} reps (${signed(repsDelta)})` : `${reps} reps (steady)`) : "Steady";
}
/** Weekly training volume and progression summary; unknown energy/distance remain explicit Unknown. */
export default function TrainingInsights({ view, logged, unit, now }: {
  view: Pick<TrainingView, "sessions" | "recent">; logged?: readonly Workout[]; unit: DistanceUnit; now?: Date;
}) {
  const s = summarizeWeeklyTraining({ sessions: view.sessions, recent: view.recent, logged }, now); if (!s) return null;
  const breakdown = [s.counts.lift && plural(s.counts.lift, "lift"), s.counts.run && plural(s.counts.run, "run"),
    s.counts.ride && plural(s.counts.ride, "ride"), s.otherCount && `${s.otherCount} other`].filter(Boolean).join(" · ");
  const vol = [s.volumeLb !== null && `${fmt(s.volumeLb)} lb`, s.volumeKg !== null && `${fmt(s.volumeKg)} kg`].filter(Boolean).join(" · ");
  const liftBase = vol || (s.completedSets !== null ? plural(s.completedSets, "set") : null);
  const liftVal = liftBase ? (s.liftDetailCount < s.counts.lift
    ? `${liftBase} (${s.liftDetailCount} of ${s.counts.lift} lifts)` : liftBase) : UNKNOWN;
  const distVal = s.totalDistanceM === null ? UNKNOWN : part(distanceText(s.totalDistanceM, unit), s.distanceCount, s.distanceKindCount);
  const energyVal = s.recordedActiveKcal === null ? UNKNOWN
    : part(`${fmt(s.recordedActiveKcal)} kcal`, s.activeKcalKnownCount, s.totalSessions);
  return <CardFrame as="section" size="sm" title="Weekly training" meta={`Last 7 days · ${breakdown}`}>
    <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 border-b border-hairline pb-3">
      <StatCell label="Completed" value={plural(s.totalSessions, "session")} />
      <StatCell label={s.includesSummaryElapsed ? "Session time" : "Active time"}
        value={s.totalActiveMinutes === null ? UNKNOWN : `${s.totalActiveMinutes} min`} />
      {s.counts.lift > 0 && <StatCell label="Lifting volume" value={liftVal} />}
      {s.distanceKindCount > 0 && <StatCell label="Weekly distance" value={distVal} />}
      <StatCell label="Recorded energy" value={energyVal} /></dl>
    {s.progression.length > 0 && <div className="flex flex-col gap-1.5">
      <p className="m-0 text-caption text-muted">Recent progression</p>
      <ul className="m-0 flex list-none flex-col p-0">{s.progression.map((item) => (
        <li key={item.exercise}><HistoryButton exercise={item.exercise} className="flex w-full items-center justify-between gap-2 text-caption">
          <span className="min-w-0 truncate text-charcoal">{item.exercise}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-muted">
            <span className="numeral">{progressionDetail(item)}</span>
            <Tag tone={TREND[item.direction][0]}>{TREND[item.direction][1]}</Tag></span></HistoryButton></li>))}</ul></div>}
  </CardFrame>;
}
