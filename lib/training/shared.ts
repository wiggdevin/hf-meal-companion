/**
 * The part of a training session the screens work out for themselves (JADOS 05a): times and set numbers
 * from a stored session, and the limits of a typed figure. Pure, with type imports only. The state
 * machine (lib/training/session.ts) and the wire shapes (lib/training/schema.ts) take these from here, and
 * a screen never imports those two: they ship once, with the client that lib/sync/post-sync.ts and
 * components/training/TrainingArea.tsx both load on demand (tests/training/one-copy.test.ts).
 */
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";

/**
 * The limits of a workout (lib/health/contract.ts, lib/health/workouts.ts), as a session lands as one. They are
 * written again because an import brings every health schema along, a third copy of it in the bundle;
 * tests/training/shared.test.ts holds them equal.
 */
export const MAX_SESSION_MINUTES = 24 * 60;
export const MAX_SESSION_KCAL = 10_000;
export const MAX_LOAD = 2000;
export const MAX_DISTANCE_M = 1_000_000;

/** The change is not possible on this device's copy. Nothing was stored. */
export class TrainingRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "TrainingRefused"; }
}

/**
 * Refuses a change made on figures the person did not see. A `rev` alone can't tell: a change made here and one made
 * on another device each count one up from the same copy, so two different copies can carry the same number.
 */
export function refuseChanged<T extends object>(seen: T, now: T | undefined, keys: readonly (keyof T)[]): void {
  if (now && keys.some((key) => seen[key] !== now[key])) throw new TrainingRefused("stale", "This changed since it was shown.");
}
export const SET_FIGURES = ["rev", "exercise", "load", "unit", "reps", "rpe", "side", "bodyweight", "done"] as const;
export const DETAILS = ["title", "notes", "rpe", "activeKcal", "distanceM"] as const;

const ms = (t: string) => Date.parse(t);
export const clamp = (t: number, lo: number, hi: number) => Math.max(lo, Math.min(t, hi));

/** Two spellings of one exercise name are one exercise. */
export function exerciseKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Time between start and end (or `now`) with every pause taken out, in milliseconds. */
export function activeMs(s: Pick<TrainingSession, "startedAt" | "endedAt" | "pauses">, now: Date): number {
  const start = ms(s.startedAt);
  const end = s.endedAt === null ? now.getTime() : ms(s.endedAt);
  const paused = s.pauses.reduce((sum, p) => {
    const from = clamp(ms(p.startedAt), start, end);
    const to = p.endedAt === null ? end : clamp(ms(p.endedAt), start, end);
    return sum + Math.max(0, to - from);
  }, 0);
  return Math.max(0, end - start - paused);
}

/** Never more than the length that was set, also when the clock of the phone was set back. */
export function restRemainingMs(s: Pick<TrainingSession, "rest">, now: Date): number {
  return s.rest === null ? 0 : clamp(ms(s.rest.endsAt) - now.getTime(), 0, s.rest.seconds * 1000);
}

export function liveSets(s: Pick<TrainingSession, "sets">): TrainingSet[] {
  return s.sets.filter((x) => x.removedAt === null);
}

/** 1 for the first set of its exercise and side, 2 for the next; null for a removed or unknown set. */
export function setNumber(s: Pick<TrainingSession, "sets">, setId: string): number | null {
  const target = liveSets(s).find((x) => x.id === setId);
  if (!target) return null;
  const peers = liveSets(s).filter((x) => x.side === target.side
    && exerciseKey(x.exercise) === exerciseKey(target.exercise));
  return peers.indexOf(target) + 1;
}
