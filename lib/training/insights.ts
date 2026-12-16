/**
 * Pure weekly training volume & progression roll-up (JADOS 05a / 06).
 *
 * Summarizes completed sessions from the last 7 days using only recorded data:
 * - Unknown active energy stays `null` (never invented from duration or defaults).
 * - Unknown distance stays `null` (never displayed as 0).
 * - Weight volume is tracked per recorded unit (`kg` vs `lb`) so units are never silently mixed.
 * - Progression trends compare real completed sets across >= 2 finished lift sessions.
 *
 * Imports types only from schema/sessions-client so it never pulls the on-demand client chunk
 * into the Train screen bundle (`tests/training/one-copy.test.ts`).
 */
import type { SessionKind, TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, exerciseKey, liveSets } from "@/lib/training/shared";

const WEEK_MS = 7 * 86_400_000;
const MAX_TRENDS = 3;

export type ExerciseProgression = {
  exercise: string;
  latestBestLoad: number | null;
  unit: "kg" | "lb" | null;
  loadDelta: number | null;
  latestReps: number | null;
  repsDelta: number | null;
  direction: "up" | "steady" | "down";
};

export type WeeklyTrainingInsights = {
  totalSessions: number;
  counts: Record<SessionKind, number>;
  /** How many weekly lift sessions have full set details loaded locally (may be less than `counts.lift`). */
  liftDetailCount: number;
  completedSets: number | null;
  volumeKg: number | null;
  volumeLb: number | null;
  totalDistanceM: number | null;
  /** Number of weekly run/ride sessions that carried a recorded distance. */
  distanceCount: number;
  /** Total weekly run + ride sessions. */
  distanceKindCount: number;
  totalActiveMinutes: number | null;
  /** True when any session's duration came from summary start/end (which may include pauses). */
  includesSummaryElapsed: boolean;
  recordedActiveKcal: number | null;
  activeKcalKnownCount: number;
  progression: ExerciseProgression[];
};

type CompletedRecord = {
  id: string;
  kind: SessionKind;
  startedAt: string;
  endedAt: string | null;
  full: TrainingSession | null;
};

function mergeCompleted(
  sessions: readonly LocalTrainingSession[] | null,
  recent: readonly TrainingSummary[],
): CompletedRecord[] {
  const byId = new Map<string, CompletedRecord>();
  for (const item of sessions ?? []) {
    if (item.session.status !== "finished") continue;
    byId.set(item.session.id, {
      id: item.session.id,
      kind: item.session.kind,
      startedAt: item.session.startedAt,
      endedAt: item.session.endedAt,
      full: item.session,
    });
  }
  for (const summary of recent) {
    if (byId.has(summary.id)) continue;
    byId.set(summary.id, {
      id: summary.id,
      kind: summary.kind,
      startedAt: summary.startedAt,
      endedAt: summary.endedAt,
      full: null,
    });
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

function bestOfExercise(sets: readonly TrainingSet[]): {
  load: number | null;
  unit: "kg" | "lb" | null;
  reps: number | null;
} {
  let bestLoad: number | null = null;
  let bestUnit: "kg" | "lb" | null = null;
  let bestReps: number | null = null;
  for (const set of sets) {
    if (!set.done) continue;
    if (set.load !== null && set.unit !== null) {
      if (bestLoad === null || set.load > bestLoad) {
        bestLoad = set.load;
        bestUnit = set.unit;
        bestReps = set.reps;
      } else if (set.load === bestLoad && set.unit === bestUnit && set.reps !== null) {
        bestReps = bestReps === null ? set.reps : Math.max(bestReps, set.reps);
      }
    } else if (bestLoad === null && set.reps !== null) {
      bestReps = bestReps === null ? set.reps : Math.max(bestReps, set.reps);
    }
  }
  return { load: bestLoad, unit: bestUnit, reps: bestReps };
}

function computeProgression(allCompleted: readonly CompletedRecord[]): ExerciseProgression[] {
  const lifts = allCompleted.filter((r): r is CompletedRecord & { full: TrainingSession } =>
    r.kind === "lift" && r.full !== null);
  const byExercise = new Map<string, { name: string; appearances: ReturnType<typeof bestOfExercise>[] }>();

  for (const lift of lifts) {
    const grouped = new Map<string, { name: string; sets: TrainingSet[] }>();
    for (const set of liveSets(lift.full)) {
      if (!set.done) continue;
      const key = exerciseKey(set.exercise);
      const entry = grouped.get(key) ?? { name: set.exercise, sets: [] };
      entry.sets.push(set);
      grouped.set(key, entry);
    }
    for (const [key, group] of grouped) {
      const bucket = byExercise.get(key) ?? { name: group.name, appearances: [] };
      if (bucket.appearances.length < 2) bucket.appearances.push(bestOfExercise(group.sets));
      byExercise.set(key, bucket);
    }
  }

  const trends: ExerciseProgression[] = [];
  for (const { name, appearances } of byExercise.values()) {
    if (appearances.length < 2) continue;
    const [latest, prev] = appearances;
    if (latest.load !== null && prev.load !== null && latest.unit !== null && latest.unit === prev.unit) {
      const delta = Math.round((latest.load - prev.load) * 10) / 10;
      const repsDelta = delta === 0 && latest.reps !== null && prev.reps !== null ? latest.reps - prev.reps : null;
      const direction = delta > 0 || (delta === 0 && (repsDelta ?? 0) > 0) ? "up"
        : delta < 0 || (delta === 0 && (repsDelta ?? 0) < 0) ? "down" : "steady";
      trends.push({
        exercise: name,
        latestBestLoad: latest.load,
        unit: latest.unit,
        loadDelta: delta,
        latestReps: latest.reps,
        repsDelta,
        direction,
      });
    } else if (latest.reps !== null && prev.reps !== null && latest.load === null && prev.load === null) {
      const repsDelta = latest.reps - prev.reps;
      trends.push({
        exercise: name,
        latestBestLoad: null,
        unit: null,
        loadDelta: null,
        latestReps: latest.reps,
        repsDelta,
        direction: repsDelta > 0 ? "up" : repsDelta < 0 ? "down" : "steady",
      });
    }
    if (trends.length >= MAX_TRENDS) break;
  }
  return trends;
}

/** Summarizes the last 7 days of completed sessions plus recent lift progression trends. */
export function summarizeWeeklyTraining(
  input: { sessions: readonly LocalTrainingSession[] | null; recent: readonly TrainingSummary[] },
  now: Date = new Date(),
): WeeklyTrainingInsights | null {
  const allCompleted = mergeCompleted(input.sessions, input.recent);
  const cutoffMs = now.getTime() - WEEK_MS;
  const nowMs = now.getTime();
  const weekly = allCompleted.filter((r) => {
    const stamp = Date.parse(r.endedAt ?? r.startedAt);
    return Number.isFinite(stamp) && stamp >= cutoffMs && stamp <= nowMs + 60_000;
  });

  if (weekly.length === 0) return null;

  const counts: Record<SessionKind, number> = { lift: 0, run: 0, ride: 0 };
  let liftDetailCount = 0;
  let completedSets: number | null = null;
  let volumeKg: number | null = null;
  let volumeLb: number | null = null;
  let totalDistanceM: number | null = null;
  let distanceCount = 0;
  let totalActiveMs = 0;
  let hasActiveMs = false;
  let includesSummaryElapsed = false;
  let recordedActiveKcal: number | null = null;
  let activeKcalKnownCount = 0;

  for (const item of weekly) {
    counts[item.kind] += 1;
    if (item.full) {
      const s = item.full;
      if (s.endedAt !== null) {
        totalActiveMs += activeMs(s, new Date(s.endedAt));
        hasActiveMs = true;
      }
      if (s.kind === "lift") {
        liftDetailCount += 1;
        const doneSets = liveSets(s).filter((set) => set.done);
        completedSets = (completedSets ?? 0) + doneSets.length;
        for (const set of doneSets) {
          if (set.load !== null && set.load > 0 && set.reps !== null && set.reps > 0) {
            if (set.unit === "kg") volumeKg = (volumeKg ?? 0) + set.load * set.reps;
            else if (set.unit === "lb") volumeLb = (volumeLb ?? 0) + set.load * set.reps;
          }
        }
      }
      if (s.details.distanceM !== null) {
        totalDistanceM = (totalDistanceM ?? 0) + s.details.distanceM;
        distanceCount += 1;
      }
      if (s.details.activeKcal !== null) {
        recordedActiveKcal = (recordedActiveKcal ?? 0) + s.details.activeKcal;
        activeKcalKnownCount += 1;
      }
    } else if (item.endedAt !== null) {
      const delta = Math.max(0, Date.parse(item.endedAt) - Date.parse(item.startedAt));
      totalActiveMs += delta;
      hasActiveMs = true;
      includesSummaryElapsed = true;
    }
  }

  return {
    totalSessions: weekly.length,
    counts,
    liftDetailCount,
    completedSets,
    volumeKg: volumeKg === null ? null : Math.round(volumeKg),
    volumeLb: volumeLb === null ? null : Math.round(volumeLb),
    totalDistanceM,
    distanceCount,
    distanceKindCount: counts.run + counts.ride,
    totalActiveMinutes: hasActiveMs ? Math.round(totalActiveMs / 60_000) : null,
    includesSummaryElapsed,
    recordedActiveKcal: recordedActiveKcal === null ? null : Math.round(recordedActiveKcal),
    activeKcalKnownCount,
    progression: computeProgression(allCompleted),
  };
}
