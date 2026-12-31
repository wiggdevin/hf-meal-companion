// Pure training helpers & limits (type-only schema import to keep on-demand bundle split intact).
import type { LiftedExercise, TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";

// Mirrors lib/health/{contract,workouts}.ts limits without importing health schemas (guarded by tests/training/shared.test.ts).
export const [MAX_SESSION_MINUTES, MAX_SESSION_KCAL, MAX_LOAD, MAX_DISTANCE_M] = [24 * 60, 10_000, 2000, 1_000_000];
export const SET_FIGURES = ["rev", "exercise", "load", "unit", "reps", "rpe", "side", "bodyweight", "done"] as const;
export const DETAILS = ["title", "notes", "rpe", "activeKcal", "distanceM"] as const;

const two = (n: number): string => String(n).padStart(2, "0");
/** Here and not in `figures.ts`, which reads the workout log: the coach loads this on its own. */
export function clockText(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const [h, m, rest] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return h > 0 ? `${h}:${two(m)}:${two(rest)}` : `${m}:${two(rest)}`;
}

export class TrainingRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "TrainingRefused"; }
}

/** Rejects edits made on stale field values (rev alone cannot distinguish divergent edits). */
export function refuseChanged<T extends object>(seen: T, now: T | undefined, keys: readonly (keyof T)[]): void {
  if (now && keys.some((key) => seen[key] !== now[key])) throw new TrainingRefused("stale", "This changed since it was shown.");
}

/** The live screen changes a lift only while it runs: a tap that arrives after a pause or the end, here or in another tab, changes nothing. */
export function refuseUnlessActive(s: Pick<TrainingSession, "status">): void {
  if (s.status === "paused") throw new TrainingRefused("paused", "The lift is paused.");
  if (s.status !== "active") throw new TrainingRefused("ended", "The lift has ended.");
}

const ms = (t: string) => Date.parse(t);
export const clamp = (t: number, lo: number, hi: number) => Math.max(lo, Math.min(t, hi));
export const exerciseKey = (name: string): string => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function activeMs(s: Pick<TrainingSession, "startedAt" | "endedAt" | "pauses">, now: Date): number {
  const [start, end] = [ms(s.startedAt), s.endedAt === null ? now.getTime() : ms(s.endedAt)];
  const paused = s.pauses.reduce((sum, p) => sum + Math.max(0, (p.endedAt === null ? end : clamp(ms(p.endedAt), start, end)) - clamp(ms(p.startedAt), start, end)), 0);
  return Math.max(0, end - start - paused);
}

export const restRemainingMs = (s: Pick<TrainingSession, "rest">, now: Date): number =>
  s.rest === null ? 0 : clamp(ms(s.rest.endsAt) - now.getTime(), 0, s.rest.seconds * 1000);
export const liveSets = (s: Pick<TrainingSession, "sets">): TrainingSet[] => s.sets.filter((x) => x.removedAt === null);
/** The completed sets of a session by exercise, in the order they were done. */
export function liftedOf(s: Pick<TrainingSession, "sets">): LiftedExercise[] {
  const out = new Map<string, LiftedExercise>();
  for (const { exercise, done, load, unit, reps, rpe, side, bodyweight } of liveSets(s)) {
    if (!done) continue;
    const key = exerciseKey(exercise), held = out.get(key) ?? { exercise, sets: [] };
    held.sets.push({ load, unit, reps, rpe, side, bodyweight }); out.set(key, held);
  }
  return [...out.values()];
}

/** The sets of one exercise that were done with both sides together, and those of each side. */
export function sideCounts(sets: readonly Pick<TrainingSet, "side">[]): { both: number; left: number; right: number } {
  const of = (side: TrainingSet["side"]) => sets.filter((s) => s.side === side).length, left = of("left"), right = of("right");
  return { both: sets.length - left - right, left, right };
}
/** How many sets of one exercise these are. A set for each side is one set. */
export const setCount = (sets: readonly Pick<TrainingSet, "side">[]): number => { const n = sideCounts(sets); return n.both + Math.max(n.left, n.right); };
export const countSets = (lifts: readonly LiftedExercise[]): number => lifts.reduce((n, x) => n + setCount(x.sets), 0);

export function setNumber(s: Pick<TrainingSession, "sets">, setId: string): number | null {
  const live = liveSets(s);
  const target = live.find((x) => x.id === setId);
  if (!target) return null;
  return live.filter((x) => x.side === target.side && exerciseKey(x.exercise) === exerciseKey(target.exercise)).indexOf(target) + 1;
}

export const REFUSED_FOR_GOOD = ["unreadable_ended", "session_not_found", "workout_taken"] as const;
/** The account refused this session for good: it is kept for reading, and is no proof that training was done. */
export const isRefusedSession = (held: { blocked?: string | null }): boolean => (REFUSED_FOR_GOOD as readonly string[]).includes(held.blocked ?? "");
/** This phone's copy of a finished session is the last word on it: it was never sent, or the account's own list, once read, knows no later one. */
export const isLatestCopy = (held: { sync: string; session: Pick<TrainingSession, "id" | "rev"> }, recent: readonly TrainingSummary[]): boolean =>
  held.sync !== "synced" || (recent.length > 0 && held.session.rev >= (recent.find((r) => r.id === held.session.id)?.rev ?? 0));
