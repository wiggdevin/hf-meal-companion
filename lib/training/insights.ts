// Pure weekly training volume & progression roll-up (types only from schema/sessions-client).
import type { Workout } from "@/lib/health/workouts";
import { kindOf } from "@/lib/training/logged";
import type { SessionKind, TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, countSets, exerciseKey, isLatestCopy, liftedOf, liveSets } from "@/lib/training/shared";

const [WEEK_MS, MAX_TRENDS] = [7 * 86_400_000, 3];
export type ExerciseProgression = { exercise: string; latestBestLoad: number | null; unit: "kg" | "lb" | null; loadDelta: number | null; latestReps: number | null; repsDelta: number | null; direction: "up" | "steady" | "down" };
export type WeeklyTrainingInsights = {
  totalSessions: number; counts: Record<SessionKind, number>; /** Of the workout log: mobility, a walk, or cardio without a name. */ otherCount: number; liftDetailCount: number; completedSets: number | null;
  volumeKg: number | null; volumeLb: number | null; totalDistanceM: number | null; distanceCount: number;
  distanceKindCount: number; totalActiveMinutes: number | null; includesSummaryElapsed: boolean;
  recordedActiveKcal: number | null; activeKcalKnownCount: number; progression: ExerciseProgression[];
};
type CompletedRecord = { id: string; kind: SessionKind; startedAt: string; endedAt: string | null; full: TrainingSession | null; sure: boolean };

function mergeCompleted(sessions: readonly LocalTrainingSession[] | null, recent: readonly TrainingSummary[]): CompletedRecord[] {
  const byId = new Map<string, CompletedRecord>();
  for (const item of sessions ?? []) {
    if (item.session.status === "finished") byId.set(item.session.id, { id: item.session.id, kind: item.session.kind, startedAt: item.session.startedAt, endedAt: item.session.endedAt, full: item.session, sure: isLatestCopy(item, recent) });
  }
  for (const s of recent) if (!byId.has(s.id)) byId.set(s.id, { id: s.id, kind: s.kind, startedAt: s.startedAt, endedAt: s.endedAt, full: null, sure: false });
  return [...byId.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function bestOfExercise(sets: readonly TrainingSet[]) {
  let load: number | null = null;
  let unit: "kg" | "lb" | null = null;
  let reps: number | null = null;
  for (const set of sets) {
    if (!set.done) continue;
    if (set.load !== null && set.unit !== null) {
      if (load === null || set.load > load) { load = set.load; unit = set.unit; reps = set.reps; }
      else if (set.load === load && set.unit === unit && set.reps !== null) reps = reps === null ? set.reps : Math.max(reps, set.reps);
    } else if (load === null && set.reps !== null) reps = reps === null ? set.reps : Math.max(reps, set.reps);
  }
  return { load, unit, reps };
}

const dirOf = (delta: number): ExerciseProgression["direction"] => (delta > 0 ? "up" : delta < 0 ? "down" : "steady");

function computeProgression(allCompleted: readonly CompletedRecord[]): ExerciseProgression[] {
  const byExercise = new Map<string, { name: string; appearances: ReturnType<typeof bestOfExercise>[] }>();
  for (const lift of allCompleted) {
    if (lift.kind !== "lift") continue;
    // A lift this phone knows too little of may have been the better one: nothing is compared across it.
    if (!lift.full || !lift.sure) { if (byExercise.size > 0) break; continue; }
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
      const loadDelta = Math.round((latest.load - prev.load) * 10) / 10;
      const repsDelta = loadDelta === 0 && latest.reps !== null && prev.reps !== null ? latest.reps - prev.reps : null;
      trends.push({ exercise: name, latestBestLoad: latest.load, unit: latest.unit, loadDelta, latestReps: latest.reps, repsDelta, direction: dirOf(loadDelta || repsDelta || 0) });
    } else if (latest.reps !== null && prev.reps !== null && latest.load === null && prev.load === null) {
      const repsDelta = latest.reps - prev.reps;
      trends.push({ exercise: name, latestBestLoad: null, unit: null, loadDelta: null, latestReps: latest.reps, repsDelta, direction: dirOf(repsDelta) });
    }
    if (trends.length >= MAX_TRENDS) break;
  }
  return trends;
}

/** `logged` are the workouts that no session stands behind (`loggedOnly`). They say nothing about sets, so no lift is compared with them. */
export function summarizeWeeklyTraining(input: { sessions: readonly LocalTrainingSession[] | null; recent: readonly TrainingSummary[]; logged?: readonly Workout[] }, now: Date = new Date()): WeeklyTrainingInsights | null {
  const allCompleted = mergeCompleted(input.sessions, input.recent);
  const [cutoffMs, nowMs] = [now.getTime() - WEEK_MS, now.getTime()];
  const inWeek = (at: string) => { const stamp = Date.parse(at); return Number.isFinite(stamp) && stamp >= cutoffMs && stamp <= nowMs + 60_000; };
  const weekly = allCompleted.filter((r) => inWeek(r.endedAt ?? r.startedAt)), logged = (input.logged ?? []).filter((w) => inWeek(w.end));
  if (weekly.length + logged.length === 0) return null;

  const counts: Record<SessionKind, number> = { lift: 0, run: 0, ride: 0 };
  let [liftDetailCount, distanceCount, activeKcalKnownCount, totalActiveMs, otherCount, unnamedCount] = [0, 0, 0, 0, 0, 0];
  let [completedSets, volumeKg, volumeLb, totalDistanceM, recordedActiveKcal]: (number | null)[] = [null, null, null, null, null];
  let [hasActiveMs, includesSummaryElapsed] = [false, false];

  for (const item of weekly) {
    counts[item.kind] += 1;
    if (item.full) {
      const s = item.full;
      if (s.endedAt !== null) { totalActiveMs += activeMs(s, new Date(s.endedAt)); hasActiveMs = true; }
      if (s.kind === "lift") {
        liftDetailCount += 1;
        const done = liveSets(s).filter((set) => set.done);
        completedSets = (completedSets ?? 0) + countSets(liftedOf(s));
        for (const set of done) {
          if (set.load !== null && set.load > 0 && set.reps !== null && set.reps > 0) {
            if (set.unit === "kg") volumeKg = (volumeKg ?? 0) + set.load * set.reps;
            else if (set.unit === "lb") volumeLb = (volumeLb ?? 0) + set.load * set.reps;
          }
        }
      }
      if (s.details.distanceM !== null) { totalDistanceM = (totalDistanceM ?? 0) + s.details.distanceM; distanceCount += 1; }
      if (s.details.activeKcal !== null) { recordedActiveKcal = (recordedActiveKcal ?? 0) + s.details.activeKcal; activeKcalKnownCount += 1; }
    } else if (item.endedAt !== null) {
      totalActiveMs += Math.max(0, Date.parse(item.endedAt) - Date.parse(item.startedAt));
      hasActiveMs = true;
      includesSummaryElapsed = true;
    }
  }
  for (const w of logged) {
    const kind = kindOf(w);
    if (kind) counts[kind] += 1; else otherCount += 1;
    if (kind === null) unnamedCount += 1;
    if (kind !== "lift" && kind !== undefined && w.distanceM !== null) { totalDistanceM = (totalDistanceM ?? 0) + w.distanceM; distanceCount += 1; }
    if (w.activeKcal !== null) { recordedActiveKcal = (recordedActiveKcal ?? 0) + w.activeKcal; activeKcalKnownCount += 1; }
    totalActiveMs += Date.parse(w.end) - Date.parse(w.start); hasActiveMs = includesSummaryElapsed = true;
  }
  const roundOrNull = (n: number | null) => (n === null ? null : Math.round(n));
  return {
    totalSessions: weekly.length + logged.length, counts, otherCount, liftDetailCount, completedSets,
    volumeKg: roundOrNull(volumeKg), volumeLb: roundOrNull(volumeLb), totalDistanceM, distanceCount,
    distanceKindCount: counts.run + counts.ride + unnamedCount, totalActiveMinutes: hasActiveMs ? Math.round(totalActiveMs / 60_000) : null,
    includesSummaryElapsed, recordedActiveKcal: roundOrNull(recordedActiveKcal), activeKcalKnownCount, progression: computeProgression(allCompleted),
  };
}
