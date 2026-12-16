"use client";

import CardFrame from "@/components/ui/CardFrame";
import Tag from "@/components/ui/Tag";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText, UNKNOWN } from "@/lib/training/figures";
import { summarizeWeeklyTraining, type ExerciseProgression } from "@/lib/training/insights";
import type { TrainingView } from "./store";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function breakdownText(counts: { lift: number; run: number; ride: number }): string {
  const parts: string[] = [];
  if (counts.lift > 0) parts.push(plural(counts.lift, "lift", "lifts"));
  if (counts.run > 0) parts.push(plural(counts.run, "run", "runs"));
  if (counts.ride > 0) parts.push(plural(counts.ride, "ride", "rides"));
  return parts.join(" · ");
}

function volumeText(volumeKg: number | null, volumeLb: number | null): string | null {
  const parts: string[] = [];
  if (volumeLb !== null) parts.push(`${volumeLb.toLocaleString("en-US")} lb`);
  if (volumeKg !== null) parts.push(`${volumeKg.toLocaleString("en-US")} kg`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function progressionDetail(item: ExerciseProgression): string {
  if (item.latestBestLoad !== null && item.unit !== null && item.loadDelta !== null) {
    if (item.loadDelta !== 0) {
      const sign = item.loadDelta > 0 ? "+" : "";
      return `${item.latestBestLoad} ${item.unit} (${sign}${item.loadDelta} ${item.unit})`;
    }
    if (item.repsDelta !== null && item.repsDelta !== 0) {
      const sign = item.repsDelta > 0 ? "+" : "";
      return `${item.latestBestLoad} ${item.unit} (${sign}${item.repsDelta} reps)`;
    }
    return `${item.latestBestLoad} ${item.unit} (steady)`;
  }
  if (item.latestReps !== null && item.repsDelta !== null) {
    if (item.repsDelta === 0) return `${item.latestReps} reps (steady)`;
    const sign = item.repsDelta > 0 ? "+" : "";
    return `${item.latestReps} reps (${sign}${item.repsDelta})`;
  }
  return "Steady";
}

function trendTone(direction: ExerciseProgression["direction"]): "sage" | "neutral" | "yellow" {
  if (direction === "up") return "sage";
  if (direction === "down") return "yellow";
  return "neutral";
}

function trendLabel(direction: ExerciseProgression["direction"]): string {
  if (direction === "up") return "Up";
  if (direction === "down") return "Lighter";
  return "Steady";
}

/**
 * Compact weekly training volume & progression card built strictly from synced and local finished
 * sessions. Unknown energy and distance stay explicitly Unknown — calories are never invented.
 */
export default function TrainingInsights({
  view,
  unit,
  now,
}: {
  view: Pick<TrainingView, "sessions" | "recent">;
  unit: DistanceUnit;
  now?: Date;
}) {
  const summary = summarizeWeeklyTraining(view, now);
  if (summary === null) return null;

  const volume = volumeText(summary.volumeKg, summary.volumeLb);
  const partialLifts = summary.liftDetailCount < summary.counts.lift;
  const liftValue = volume !== null
    ? (partialLifts ? `${volume} (${summary.liftDetailCount} of ${summary.counts.lift} lifts)` : volume)
    : summary.completedSets !== null
      ? (partialLifts
        ? `${plural(summary.completedSets, "set", "sets")} (${summary.liftDetailCount} of ${summary.counts.lift} lifts)`
        : plural(summary.completedSets, "set", "sets"))
      : UNKNOWN;
  const distanceValue = summary.totalDistanceM === null
    ? UNKNOWN
    : summary.distanceCount < summary.distanceKindCount
      ? `${distanceText(summary.totalDistanceM, unit)} (${summary.distanceCount} of ${summary.distanceKindCount})`
      : distanceText(summary.totalDistanceM, unit);
  const energyText = summary.recordedActiveKcal === null
    ? UNKNOWN
    : summary.activeKcalKnownCount < summary.totalSessions
      ? `${summary.recordedActiveKcal.toLocaleString("en-US")} kcal (${summary.activeKcalKnownCount} of ${summary.totalSessions})`
      : `${summary.recordedActiveKcal.toLocaleString("en-US")} kcal`;

  return (
    <CardFrame
      as="section"
      size="sm"
      title="Weekly training"
      meta={`Last 7 days · ${breakdownText(summary.counts)}`}
    >
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 border-b border-hairline pb-3">
        <div>
          <dt className="text-caption text-muted">Completed</dt>
          <dd className="numeral m-0 text-body text-charcoal">
            {plural(summary.totalSessions, "session", "sessions")}
          </dd>
        </div>
        <div>
          <dt className="text-caption text-muted">
            {summary.includesSummaryElapsed ? "Session time" : "Active time"}
          </dt>
          <dd className="numeral m-0 text-body text-charcoal">
            {summary.totalActiveMinutes === null ? UNKNOWN : `${summary.totalActiveMinutes} min`}
          </dd>
        </div>
        {summary.counts.lift > 0 && (
          <div>
            <dt className="text-caption text-muted">Lifting volume</dt>
            <dd className="numeral m-0 text-body text-charcoal">{liftValue}</dd>
          </div>
        )}
        {summary.distanceKindCount > 0 && (
          <div>
            <dt className="text-caption text-muted">Weekly distance</dt>
            <dd className="numeral m-0 text-body text-charcoal">{distanceValue}</dd>
          </div>
        )}
        <div>
          <dt className="text-caption text-muted">Recorded energy</dt>
          <dd className="numeral m-0 text-body text-charcoal">{energyText}</dd>
        </div>
      </dl>

      {summary.progression.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-caption text-muted">Recent progression</p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {summary.progression.map((item) => (
              <li key={item.exercise} className="flex items-center justify-between gap-2 text-caption">
                <span className="min-w-0 truncate text-charcoal">{item.exercise}</span>
                <span className="flex shrink-0 items-center gap-1.5 text-muted">
                  <span className="numeral">{progressionDetail(item)}</span>
                  <Tag tone={trendTone(item.direction)}>{trendLabel(item.direction)}</Tag>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </CardFrame>
  );
}
