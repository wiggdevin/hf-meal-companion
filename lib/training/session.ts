// Pure training session state machine shared by client and server (idempotent op history, per-set rev).
import type { WorkoutModality } from "@/lib/health/contract";
import {
  clampSetTimestamps, MAX_HISTORY, MAX_SETS,
  type PriorPerformance, type SessionDetails, type SessionKind, type TrainingOp, type TrainingSession,
  type TrainingSet, type TrainingStart,
} from "@/lib/training/schema";
import { activeMs, clamp, exerciseKey, liveSets, MAX_SESSION_MINUTES } from "@/lib/training/shared";

export { activeMs, exerciseKey, liveSets, restRemainingMs, setNumber } from "@/lib/training/shared";

export type RejectionCode =
  | "stale" | "session_closed" | "already_finished" | "not_found" | "invalid"
  | "no_active_time" | "too_long" | "session_full" | "workout_window" | "workout_taken";
export type Rejection = { code: RejectionCode; message: string };
export type ApplyResult = { session: TrainingSession; rejection: null } | { session: null; rejection: Rejection };
export type LandedWorkout = {
  modality: WorkoutModality; title: string | null; start_time: string; end_time: string; tz: string;
  active_kcal: number | null; distance_m: number | null; rpe: number | null; notes: string | null;
};

const MODALITY: Record<SessionKind, WorkoutModality> = { lift: "strength", run: "endurance", ride: "endurance" };
const NO_DETAILS: SessionDetails = { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null };
const COLUMNS: Record<string, (keyof LandedWorkout)[]> = {
  title: ["title"], notes: ["notes"], rpe: ["rpe"], activeKcal: ["active_kcal"],
  distanceM: ["distance_m"], startedAt: ["start_time", "end_time"], endedAt: ["end_time"],
};

const ms = (t: string) => Date.parse(t);
const isoOf = (t: number) => new Date(t).toISOString();
const pick = <T extends object>(from: T, keys: string[]) => Object.fromEntries(keys.map((k) => [k, from[k as keyof T]]));
const defined = <T extends object>(patch: T) => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
const restFrom = (at: string, seconds: number, setId: string | null): TrainingSession["rest"] => ({ endsAt: isoOf(ms(at) + seconds * 1000), seconds, setId });
const lastTransition = (s: TrainingSession) => s.pauses.reduce((t, p) => Math.max(t, ms(p.startedAt), p.endedAt === null ? 0 : ms(p.endedAt)), ms(s.startedAt));

class Rejected extends Error {
  constructor(readonly rejection: Rejection) { super(rejection.message); }
}
const reject = (code: RejectionCode, message: string): never => { throw new Rejected({ code, message }); };

export const startSession = (input: TrainingStart, now: Date): TrainingSession => ({
  id: input.id, kind: input.kind, origin: input.origin, tz: input.tz, status: "active",
  startedAt: isoOf(Math.min(ms(input.startedAt), now.getTime())), endedAt: null, pauses: [],
  details: { ...NO_DETAILS, title: input.title ?? null }, detailsRev: 1, sets: [], rest: null, history: [], rev: 1,
});

export const performedKeys = (s: Pick<TrainingSession, "sets">): string[] =>
  [...new Set(liveSets(s).filter((x) => x.done).map((x) => exerciseKey(x.exercise)))].sort();

export function priorFrom(s: TrainingSession, exercise: string): PriorPerformance | null {
  const sets = liveSets(s).filter((x) => x.done && exerciseKey(x.exercise) === exerciseKey(exercise))
    .map(({ load, unit, reps, rpe, side, bodyweight }) => ({ load, unit, reps, rpe, side, bodyweight }));
  return sets.length === 0 ? null : { sessionId: s.id, startedAt: s.startedAt, sets };
}

function checkWindow(s: TrainingSession, now: Date): void {
  const active = activeMs(s, now);
  if (active <= 0) reject("no_active_time", "This session has no active time. Discard it, or correct its times.");
  if (active > MAX_SESSION_MINUTES * 60_000) reject("too_long", "This session is longer than a day. Finish it with the time it really ended.");
}
const checkDetails = (s: TrainingSession) => { if (s.kind === "lift" && s.details.distanceM !== null) reject("invalid", "A lift has no distance."); };
function checkSet(set: TrainingSet): TrainingSet {
  if (set.load !== null && set.unit === null) reject("invalid", "A load needs its unit (kg or lb).");
  if (set.load !== null && set.load < 0 && !set.bodyweight) reject("invalid", "Only a bodyweight set can have a negative load (assistance).");
  return set;
}

type Change = { next: TrainingSession; before: Record<string, unknown> | null; refused?: "stale" };
const same = (s: TrainingSession): Change => ({ next: s, before: null });

function changeSet(s: TrainingSession, setId: string, baseRev: number, patch: Partial<TrainingSet>): Change {
  const set = s.sets.find((x) => x.id === setId) ?? reject("not_found", "Set not found.");
  if (set.rev !== baseRev) reject("stale", "This set changed. Refresh and try again.");
  if (set.removedAt !== null) reject("not_found", "Set not found.");
  const next = checkSet({ ...set, ...patch, rev: set.rev + 1 });
  return { next: { ...s, sets: s.sets.map((x) => (x === set ? next : x)) }, before: pick(set, Object.keys(patch)) };
}

function changeDetails(s: TrainingSession, patch: Partial<SessionDetails>): Change {
  const named = defined(patch);
  if (Object.keys(named).length === 0) return same(s);
  const next = { ...s, details: { ...s.details, ...named }, detailsRev: s.detailsRev + 1 };
  checkDetails(next);
  return { next, before: pick(s.details, Object.keys(named)) };
}

function finish(s: TrainingSession, op: Extract<TrainingOp, { type: "finish" }>, now: Date): Change {
  const given = defined(op.details ?? {});
  const agrees = Object.entries(given).every(([k, v]) => s.details[k as keyof SessionDetails] === v);
  if (s.status === "finished") {
    return Object.keys(given).length === 0 ? same(s) : reject("already_finished", "This session is already finished. Correct it instead.");
  }
  const byHand = op.endGiven === true;
  const ended = clamp(ms(op.at), byHand ? ms(s.startedAt) : lastTransition(s), now.getTime());
  const end = isoOf(ended);
  const refused = !agrees && op.baseRev !== s.detailsRev ? ("stale" as const) : undefined;
  // Advance detailsRev even when details are refused so queued follow-ups do not collide with the other device's rev.
  const { next, before } = refused ? { next: { ...s, detailsRev: s.detailsRev + 1 }, before: null } : changeDetails(s, given);
  const done: TrainingSession = clampSetTimestamps({
    ...next, status: "finished", endedAt: end, rest: null,
    pauses: next.pauses.filter((p) => !byHand || ms(p.startedAt) < ended).map((p) => (p.endedAt === null || ms(p.endedAt) > ended ? { ...p, endedAt: end } : p)),
  });
  checkWindow(done, now);
  return { next: done, before, refused };
}

function correct(s: TrainingSession, op: Extract<TrainingOp, { type: "details" }>, now: Date): Change {
  if (s.detailsRev !== op.baseRev) reject("stale", "This session changed. Refresh and try again.");
  const { startedAt, endedAt, ...fields } = op.patch;
  if (endedAt !== undefined && s.status !== "finished") reject("invalid", "This session has not ended yet.");
  const window = { startedAt: isoOf(ms(startedAt ?? s.startedAt)), endedAt: endedAt === undefined ? s.endedAt : isoOf(ms(endedAt)) };
  if (Math.max(ms(window.startedAt), window.endedAt === null ? 0 : ms(window.endedAt)) > now.getTime()) reject("invalid", "A session cannot start or end in the future.");
  if (window.endedAt !== null && ms(window.endedAt) <= ms(window.startedAt)) reject("invalid", "End must be after start.");
  const named = defined(fields);
  const next = clampSetTimestamps({ ...s, ...window, details: { ...s.details, ...named }, detailsRev: s.detailsRev + 1 });
  checkDetails(next);
  if (next.status === "finished") checkWindow(next, now);
  return { next, before: { ...pick(s.details, Object.keys(named)), ...pick(s, Object.keys(defined({ startedAt, endedAt }))) } };
}

function changeOf(s: TrainingSession, op: TrainingOp, now: Date): Change {
  if (s.status === "discarded") return op.type === "discard" ? same(s) : reject("session_closed", "This session was discarded.");
  const finished = s.status === "finished";
  const last = lastTransition(s);
  const transition = isoOf(clamp(ms(op.at), last, Math.max(last, now.getTime())));
  const during = isoOf(clamp(ms(op.at), ms(s.startedAt), Math.max(ms(s.startedAt), s.endedAt === null ? now.getTime() : ms(s.endedAt))));
  switch (op.type) {
    case "pause":
      if (finished) reject("session_closed", "This session is already finished.");
      return s.status === "paused" ? same(s) : { next: { ...s, status: "paused", pauses: [...s.pauses, { startedAt: transition, endedAt: null }] }, before: null };
    case "resume":
      if (finished) reject("session_closed", "This session is already finished.");
      return s.status === "active" ? same(s) : { next: { ...s, status: "active", pauses: s.pauses.map((p) => (p.endedAt === null ? { ...p, endedAt: transition } : p)) }, before: null };
    case "finish": return finish(s, op, now);
    case "discard":
      if (finished) reject("already_finished", "A finished session cannot be discarded.");
      return { next: { ...s, status: "discarded", rest: null }, before: null };
    case "set_add": {
      if (s.kind !== "lift") reject("invalid", "Only a lift has sets.");
      if (s.sets.some((x) => x.id === op.setId)) return same(s);
      if (s.sets.length >= MAX_SETS) reject("session_full", "This session has no room for more sets.");
      const set = checkSet({ load: null, unit: null, reps: null, rpe: null, side: null, group: null, suggestion: null, bodyweight: false, ...defined(op.fields ?? {}), id: op.setId, exercise: op.exercise, done: false, doneAt: null, addedAt: during, removedAt: null, rev: 1 });
      return { next: { ...s, sets: [...s.sets, set] }, before: null };
    }
    case "set_update": {
      const { done, ...fields } = op.patch;
      return changeSet(s, op.setId, op.baseRev, { ...defined(fields), ...(done === undefined ? {} : { done, doneAt: done ? during : null }) });
    }
    case "set_complete": {
      const actual = defined(op.actual ?? {});
      const set = s.sets.find((x) => x.id === op.setId);
      if (set && set.removedAt === null && set.done && set.rev === op.baseRev && Object.entries(actual).every(([k, v]) => set[k as keyof TrainingSet] === v)) return same(s);
      const { next, before } = changeSet(s, op.setId, op.baseRev, { ...actual, done: true, doneAt: during });
      return op.restSeconds === undefined || finished ? { next, before } : { next: { ...next, rest: restFrom(during, op.restSeconds, op.setId) }, before };
    }
    case "set_remove":
      return s.sets.some((x) => x.id === op.setId && x.removedAt !== null) ? same(s) : changeSet(s, op.setId, op.baseRev, { removedAt: during });
    case "rest_start": return finished ? same(s) : { next: { ...s, rest: restFrom(during, op.seconds, null) }, before: null };
    case "rest_clear": return { next: { ...s, rest: null }, before: null };
    case "details": return correct(s, op, now);
  }
}

export function applyOp(s: TrainingSession, op: TrainingOp, now: Date): ApplyResult {
  if (s.history.some((h) => h.op.opId === op.opId)) return { session: s, rejection: null };
  try {
    const live = s.status === "active" || s.status === "paused";
    if (s.history.length >= MAX_HISTORY && !(live && (op.type === "finish" || op.type === "discard"))) reject("session_full", "This session has too many changes.");
    const { next, before, refused } = changeOf(s, op, now);
    return { rejection: null, session: { ...next, rev: s.rev + 1, history: [...s.history, { op, receivedAt: now.toISOString(), before, ...(refused && { refused }) }] } };
  } catch (e) {
    if (e instanceof Rejected) return { session: null, rejection: e.rejection };
    throw e;
  }
}

export function applyOps(s: TrainingSession, ops: TrainingOp[], now: Date): { session: TrainingSession; applied: number; rejection: Rejection | null } {
  let session = s;
  for (const [applied, op] of ops.entries()) {
    const r = applyOp(session, op, now);
    if (r.rejection) return { session, applied, rejection: r.rejection };
    session = r.session;
  }
  return { session, applied: ops.length, rejection: null };
}

/** Projects a finished session to `health_workouts` using active duration so paused time never adds energy. */
export function landedWorkout(s: TrainingSession): LandedWorkout {
  if (s.status !== "finished" || s.endedAt === null) throw new Error("only a finished session lands");
  const active = activeMs(s, new Date(ms(s.endedAt)));
  return {
    modality: MODALITY[s.kind], title: s.details.title, start_time: s.startedAt, end_time: isoOf(ms(s.startedAt) + active),
    tz: s.tz, active_kcal: s.details.activeKcal, distance_m: s.details.distanceM, rpe: s.details.rpe, notes: s.details.notes,
  };
}

export function landedCorrection(before: TrainingSession, after: TrainingSession): Partial<LandedWorkout> {
  const columns = after.history.slice(before.history.length)
    .flatMap(({ op }) => (op.type === "details" ? Object.keys(defined(op.patch)).flatMap((k) => COLUMNS[k]) : []));
  return pick(landedWorkout(after), columns) as Partial<LandedWorkout>;
}
