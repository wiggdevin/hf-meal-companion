/**
 * The training session state machine (JADOS 05a). Pure: the clock is always an argument.
 *
 *   start -> active <-> paused -> finished   (finished accepts corrections only)
 *                  \-> discarded             (final, lands nothing)
 *
 * The phone and the server run the same `applyOp`, so a session edited offline and replayed later
 * ends in the state the phone already showed.
 *
 * - **Retries.** Every accepted operation stays in `history` under its `opId`; seeing that id again
 *   changes nothing. An operation that had no effect (pausing a paused session) is recorded too:
 *   without the receipt, its late retry could pause a session someone has since resumed.
 * - **Two devices.** Each set has its own `rev`, so edits of different sets never collide and an
 *   edit of the same set from an older copy is `stale`. So is an edit of the details; details that
 *   came with a `finish` are left out instead, because the session must be able to end.
 * - **Clocks.** Two devices disagree by seconds or minutes. A transition never lands in the future
 *   and never before the transition already recorded: it is moved to the nearest possible instant.
 *   A deliberate time correction (`details`) is checked strictly instead.
 */
import type { WorkoutModality } from "@/lib/health/contract";
import { MAX_WORKOUT_MINUTES } from "@/lib/health/workouts";
import {
  MAX_HISTORY, MAX_IMPORTS, MAX_SETS,
  type PriorPerformance, type SessionDetails, type SessionKind, type TrainingOp, type TrainingSession,
  type TrainingSet, type TrainingStart,
} from "@/lib/training/schema";

export type RejectionCode = "stale" | "session_closed" | "already_finished" | "not_found" | "invalid"
  | "no_active_time" | "too_long" | "session_full"
  /** Only the server finds this one: the workout was edited on its own, and the end does not fit it. */
  | "workout_window";
export type Rejection = { code: RejectionCode; message: string };
export type ApplyResult = { session: TrainingSession; rejection: null } | { session: null; rejection: Rejection };

const MODALITY: Record<SessionKind, WorkoutModality> = { lift: "strength", run: "endurance" };
const NO_DETAILS: SessionDetails = { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null };

const ms = (t: string) => Date.parse(t);
const isoOf = (t: number) => new Date(t).toISOString();
const clamp = (t: number, lo: number, hi: number) => Math.max(lo, Math.min(t, hi));

class Rejected extends Error {
  constructor(readonly rejection: Rejection) { super(rejection.message); }
}
function reject(code: RejectionCode, message: string): never {
  throw new Rejected({ code, message });
}

/** Two spellings of one exercise name are one exercise. */
export function exerciseKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function startSession(input: TrainingStart, now: Date): TrainingSession {
  return {
    id: input.id, kind: input.kind, origin: input.origin, tz: input.tz, status: "active",
    startedAt: isoOf(Math.min(ms(input.startedAt), now.getTime())), endedAt: null, pauses: [],
    details: { ...NO_DETAILS, title: input.title ?? null }, detailsRev: 1,
    sets: [], rest: null, imports: [], history: [], rev: 1,
  };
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

export function restRemainingMs(s: Pick<TrainingSession, "rest">, now: Date): number {
  return s.rest === null ? 0 : Math.max(0, ms(s.rest.endsAt) - now.getTime());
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

/** The exercises with at least one completed set, for the prior-performance lookup. */
export function performedKeys(s: Pick<TrainingSession, "sets">): string[] {
  return [...new Set(liveSets(s).filter((x) => x.done).map((x) => exerciseKey(x.exercise)))].sort();
}

export function priorFrom(s: TrainingSession, exercise: string): PriorPerformance | null {
  const sets = liveSets(s).filter((x) => x.done && exerciseKey(x.exercise) === exerciseKey(exercise))
    .map(({ load, unit, reps, rpe, side, bodyweight }) => ({ load, unit, reps, rpe, side, bodyweight }));
  return sets.length === 0 ? null : { sessionId: s.id, startedAt: s.startedAt, sets };
}

function lastTransition(s: TrainingSession): number {
  return s.pauses.reduce((t, p) => Math.max(t, ms(p.startedAt), p.endedAt === null ? 0 : ms(p.endedAt)),
    ms(s.startedAt));
}

function checkWindow(s: TrainingSession, now: Date): void {
  const active = activeMs(s, now);
  if (active <= 0) reject("no_active_time", "This session has no active time. Discard it, or correct its times.");
  if (active > MAX_WORKOUT_MINUTES * 60_000) {
    reject("too_long", "This session is longer than a day. Finish it with the time it really ended.");
  }
}

function checkDetails(s: TrainingSession): void {
  if (s.kind === "lift" && s.details.distanceM !== null) reject("invalid", "A lift has no distance.");
}

function checkSet(set: TrainingSet): TrainingSet {
  if (set.load !== null && set.unit === null) reject("invalid", "A load needs its unit (kg or lb).");
  if (set.load !== null && set.load < 0 && !set.bodyweight) {
    reject("invalid", "Only a bodyweight set can have a negative load (assistance).");
  }
  return set;
}

function pick<T extends object>(from: T, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, from[k as keyof T]]));
}

/** The keys a partial names with a value: a key sent as undefined changes nothing. */
function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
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
    return agrees ? same(s) : reject("already_finished", "This session is already finished. Correct it instead.");
  }
  const end = isoOf(clamp(ms(op.at), lastTransition(s), now.getTime()));
  const refused = !agrees && op.baseRev !== s.detailsRev ? "stale" as const : undefined;
  // `detailsRev` moves on a refusal too: a change the same device queued after this finish names the
  // revision the finish would have made, and must not pass for a change of the other device's copy.
  const { next, before } = refused ? { next: { ...s, detailsRev: s.detailsRev + 1 }, before: null }
    : changeDetails(s, given);
  const done: TrainingSession = { ...next, status: "finished", endedAt: end, rest: null,
    pauses: next.pauses.map((p) => (p.endedAt === null ? { ...p, endedAt: end } : p)) };
  checkWindow(done, now);
  return { next: done, before, refused };
}

function correct(s: TrainingSession, op: Extract<TrainingOp, { type: "details" }>, now: Date): Change {
  if (s.detailsRev !== op.baseRev) reject("stale", "This session changed. Refresh and try again.");
  const { startedAt, endedAt, ...fields } = op.patch;
  if (endedAt !== undefined && s.status !== "finished") reject("invalid", "This session has not ended yet.");
  const window = { startedAt: isoOf(ms(startedAt ?? s.startedAt)),
    endedAt: endedAt === undefined ? s.endedAt : isoOf(ms(endedAt)) };
  if (Math.max(ms(window.startedAt), window.endedAt === null ? 0 : ms(window.endedAt)) > now.getTime()) {
    reject("invalid", "A session cannot start or end in the future.");
  }
  if (window.endedAt !== null && ms(window.endedAt) <= ms(window.startedAt)) {
    reject("invalid", "End must be after start.");
  }
  const named = defined(fields);
  const next = { ...s, ...window, details: { ...s.details, ...named }, detailsRev: s.detailsRev + 1 };
  checkDetails(next);
  if (next.status === "finished") checkWindow(next, now);
  const times = defined({ startedAt, endedAt });
  return { next, before: { ...pick(s.details, Object.keys(named)), ...pick(s, Object.keys(times)) } };
}

function complete(s: TrainingSession, op: Extract<TrainingOp, { type: "set_complete" }>, at: string): Change {
  const actual = defined(op.actual ?? {});
  const set = s.sets.find((x) => x.id === op.setId);
  // Both devices tapped the same set: one completion, nothing to argue about.
  if (set && set.removedAt === null && set.done
    && Object.entries(actual).every(([k, v]) => set[k as keyof TrainingSet] === v)) return same(s);
  const { next, before } = changeSet(s, op.setId, op.baseRev, { ...actual, done: true, doneAt: at });
  if (op.restSeconds === undefined || s.status === "finished") return { next, before };
  return { next: { ...next, rest: restFrom(at, op.restSeconds, op.setId) }, before };
}

function restFrom(at: string, seconds: number, setId: string | null): TrainingSession["rest"] {
  return { endsAt: isoOf(ms(at) + seconds * 1000), seconds, setId };
}

function changeOf(s: TrainingSession, op: TrainingOp, now: Date): Change {
  if (s.status === "discarded") {
    return op.type === "discard" ? same(s) : reject("session_closed", "This session was discarded.");
  }
  const finished = s.status === "finished";
  const transition = isoOf(clamp(ms(op.at), lastTransition(s), Math.max(lastTransition(s), now.getTime())));
  const during = isoOf(clamp(ms(op.at), ms(s.startedAt),
    Math.max(ms(s.startedAt), s.endedAt === null ? now.getTime() : ms(s.endedAt))));
  switch (op.type) {
    case "pause":
      if (finished) reject("session_closed", "This session is already finished.");
      return s.status === "paused" ? same(s)
        : { next: { ...s, status: "paused", pauses: [...s.pauses, { startedAt: transition, endedAt: null }] }, before: null };
    case "resume":
      if (finished) reject("session_closed", "This session is already finished.");
      return s.status === "active" ? same(s)
        : { next: { ...s, status: "active",
          pauses: s.pauses.map((p) => (p.endedAt === null ? { ...p, endedAt: transition } : p)) }, before: null };
    case "finish":
      return finish(s, op, now);
    case "discard":
      if (finished) reject("already_finished", "A finished session cannot be discarded.");
      return { next: { ...s, status: "discarded", rest: null }, before: null };
    case "set_add": {
      if (s.kind !== "lift") reject("invalid", "Only a lift has sets.");
      if (s.sets.some((x) => x.id === op.setId)) return same(s);
      if (s.sets.length >= MAX_SETS) reject("session_full", "This session has no room for more sets.");
      const set = checkSet({ load: null, unit: null, reps: null, rpe: null, side: null, group: null,
        suggestion: null, bodyweight: false, ...defined(op.fields ?? {}), id: op.setId, exercise: op.exercise,
        done: false, doneAt: null, addedAt: during, removedAt: null, rev: 1 });
      return { next: { ...s, sets: [...s.sets, set] }, before: null };
    }
    case "set_update": {
      const { done, ...fields } = op.patch;
      return changeSet(s, op.setId, op.baseRev, { ...defined(fields),
        ...(done === undefined ? {} : { done, doneAt: done ? during : null }) });
    }
    case "set_complete":
      return complete(s, op, during);
    case "set_remove":
      if (s.sets.some((x) => x.id === op.setId && x.removedAt !== null)) return same(s);
      return changeSet(s, op.setId, op.baseRev, { removedAt: during });
    case "rest_start":
      return finished ? same(s) : { next: { ...s, rest: restFrom(during, op.seconds, null) }, before: null };
    case "rest_clear":
      return { next: { ...s, rest: null }, before: null };
    case "details":
      return correct(s, op, now);
    case "link_import": {
      if (s.imports.some((i) => i.source === op.source && i.externalId === op.externalId)) return same(s);
      if (s.imports.length >= MAX_IMPORTS) reject("session_full", "This session has too many linked imports.");
      const { source, externalId, modality, startedAt, endedAt, tz } = op;
      const length = ms(endedAt) - ms(startedAt);
      if (length <= 0 || length > MAX_WORKOUT_MINUTES * 60_000) reject("invalid", "The linked workout has no possible length.");
      return { next: { ...s, imports: [...s.imports, { source, externalId, modality, startedAt, endedAt, tz }] }, before: null };
    }
  }
}

/** One operation. A retry of an accepted one returns the session as it is. */
export function applyOp(s: TrainingSession, op: TrainingOp, now: Date): ApplyResult {
  if (s.history.some((h) => h.op.opId === op.opId)) return { session: s, rejection: null };
  try {
    const live = s.status === "active" || s.status === "paused";
    if (s.history.length >= MAX_HISTORY && !(live && (op.type === "finish" || op.type === "discard"))) {
      reject("session_full", "This session has too many changes.");
    }
    const { next, before, refused } = changeOf(s, op, now);
    return { rejection: null, session: { ...next, rev: s.rev + 1,
      history: [...s.history, { op, receivedAt: now.toISOString(), before, ...(refused && { refused }) }] } };
  } catch (e) {
    if (e instanceof Rejected) return { session: null, rejection: e.rejection };
    throw e;
  }
}

/** Runs `ops` in order and stops at the first one refused. `applied` counts those before it. */
export function applyOps(s: TrainingSession, ops: TrainingOp[], now: Date):
    { session: TrainingSession; applied: number; rejection: Rejection | null } {
  let session = s;
  for (const [applied, op] of ops.entries()) {
    const r = applyOp(session, op, now);
    if (r.rejection) return { session, applied, rejection: r.rejection };
    session = r.session;
  }
  return { session, applied: ops.length, rejection: null };
}

export type LandedWorkout = {
  modality: WorkoutModality; title: string | null; start_time: string; end_time: string; tz: string;
  active_kcal: number | null; distance_m: number | null; rpe: number | null; notes: string | null;
};

const importMs = (i: TrainingSession["imports"][number]) => ms(i.endedAt) - ms(i.startedAt);
/** The linked import the workout goes by: the longest one, the first of two as long. */
function countedImport(s: TrainingSession): TrainingSession["imports"][number] | undefined {
  return [...s.imports].sort((a, b) => importMs(b) - importMs(a))[0];
}

/**
 * The `health_workouts` row of a finished session. That table has no pause field and the energy rule
 * prices an unknown burn per minute of the window (lib/nutrition/liquid-dynamic.ts), so the window
 * is the real start plus the ACTIVE time: two hours paused must not add two hours of energy. The
 * real end and the pauses stay on the session. Kcal stays null unless the person gave a figure.
 *
 * With a linked import the row takes that record's kind, window and time zone instead. It is then a
 * hand copy of the synced workout, which the week summary and the energy rule count once. They count by
 * local day, and a row's day is its start in its own zone: two zones could put one activity on two days.
 */
export function landedWorkout(s: TrainingSession): LandedWorkout {
  if (s.status !== "finished" || s.endedAt === null) throw new Error("only a finished session lands");
  const active = activeMs(s, new Date(ms(s.endedAt)));
  const linked = countedImport(s);
  const window = linked
    ? { modality: linked.modality, start_time: isoOf(ms(linked.startedAt)), end_time: isoOf(ms(linked.endedAt)), tz: linked.tz }
    : { modality: MODALITY[s.kind], start_time: s.startedAt, end_time: isoOf(ms(s.startedAt) + active), tz: s.tz };
  return { ...window, title: s.details.title, active_kcal: s.details.activeKcal,
    distance_m: s.details.distanceM, rpe: s.details.rpe, notes: s.details.notes };
}

/**
 * What the operations `after` has on top of `before` (both finished) change in the workout: the columns
 * they name, and no other, because the workout can also be edited on its own. The session's own times
 * say nothing about the workout once it goes by an import.
 */
export function landedCorrection(before: TrainingSession, after: TrainingSession): Partial<LandedWorkout> {
  const linked = countedImport(after) !== undefined;
  const column: Record<string, (keyof LandedWorkout)[]> = { title: ["title"], notes: ["notes"], rpe: ["rpe"],
    activeKcal: ["active_kcal"], distanceM: ["distance_m"],
    startedAt: linked ? [] : ["start_time", "end_time"], endedAt: linked ? [] : ["end_time"] };
  const columns = after.history.slice(before.history.length)
    .flatMap(({ op }) => (op.type === "details" ? Object.keys(defined(op.patch)).flatMap((k) => column[k]) : []));
  if (countedImport(before) !== countedImport(after)) columns.push("modality", "start_time", "end_time", "tz");
  return pick(landedWorkout(after), columns) as Partial<LandedWorkout>;
}
