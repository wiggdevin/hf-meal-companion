/**
 * The training session store (JADOS 05a). The caller's RLS client does every read and write, and
 * every query names the user id as well.
 *
 * The state machine is lib/training/session.ts. A write here is conditional on `rev`: when another
 * device wrote first, the operations run again on its result. Only an operation that truly disagrees
 * (the same set edited from an older copy) is refused.
 *
 * **The workout.** A finished session owns one `health_workouts` row, found by `request_id`
 * `training:<id>` (unique per account, removed rows included). The SQL function
 * `store_training_session` writes the session and that row in one transaction, so the two never wait
 * for each other and there is nothing to repair. The finish adds the row. An operation the finished
 * session has not stored yet writes the columns it names; one that is in the history already (a retry)
 * writes nothing, so it never replaces a newer edit made on the workout itself. A row the person
 * removed stays removed.
 *
 * Whatever else the account has under that `request_id` is not the session's, so the finish is refused
 * (`workout_taken`) rather than taken for done; the workout routes accept no such id.
 *
 * **Unreadable rows.** A row this code cannot parse answers 409. While it is live (`unreadable`) the
 * only change it takes is `discard`, which frees the account's one live slot and keeps the stored
 * detail. Once it has ended (`unreadable_ended`) it takes none.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { ianaTimeZoneSchema } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { requireDemo } from "@/lib/server/prototype-demo";
import {
  trainingSessionSchema,
  type PriorPerformance, type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import {
  applyOps, exerciseKey, landedCorrection, landedWorkout, performedKeys, priorFrom, startSession, type Rejection,
} from "@/lib/training/session";

const TABLE = "training_sessions";
const COLUMNS = "id, kind, origin, tz, status, started_at, ended_at, title, notes, rpe, active_kcal, "
  + "distance_m, details_rev, pauses, sets, rest, history, rev";
/** Tries of one conditional write before the caller is asked to come back. */
const WRITE_TRIES = 6;
const RECENT = 20;

type Row = {
  id: string; kind: string; origin: string; tz: string; status: string; started_at: string;
  ended_at: string | null; title: string | null; notes: string | null; rpe: number | null;
  active_kcal: number | null; distance_m: number | null; details_rev: number; pauses: unknown;
  sets: unknown; rest: unknown; history: unknown; rev: number;
};

export type OpsOutcome = { session: TrainingSession; applied: number };
type StoreOutcome = OpsOutcome & { rejection: Rejection | null };

/** 503 until the migration reaches this database (its table or its function); any other failure is a plain error. */
function failed(what: string, error: { message: string; code?: string }): never {
  if (["42P01", "PGRST205", "42883", "PGRST202"].includes(error.code ?? "")) {
    throw new HttpError(503, "unavailable", "Training sessions are not available yet.");
  }
  throw new Error(`${what}: ${error.message}`);
}

function refused(r: Rejection): HttpError {
  const status = ["stale", "session_closed", "already_finished", "workout_taken"].includes(r.code) ? 409
    : r.code === "not_found" ? 404 : 422;
  return new HttpError(status, r.code, r.message);
}

const REFUSED_BY_WORKOUT: Record<"workout_window" | "workout_taken", Rejection> = {
  workout_window: { code: "workout_window",
    message: "The workout of this session was edited on its own, and this time would leave it no length or more than a day. Correct the workout first." },
  workout_taken: { code: "workout_taken", message: "Another workout is stored in the place of this session's workout." },
};
const busy = () => new HttpError(503, "busy", "This session is changing. Try again.");
/** Not `not_found`: that one is a set this session does not have, and the rest of the session goes on. */
const notFound = () => new HttpError(404, "session_not_found", "Session not found.");
const isLive = (row: Row) => row.status === "active" || row.status === "paused";
const unreadable = (row: Row) => (isLive(row)
  ? new HttpError(409, "unreadable", "This session was saved in a form that cannot be read. Discard it to start another one.")
  : new HttpError(409, "unreadable_ended", "This session has ended, and it was saved in a form that cannot be read."));
const isZone = (tz: string) => ianaTimeZoneSchema.safeParse(tz).success;
const isTime = (t: string) => !Number.isNaN(Date.parse(t));
/** A time with no date (`infinity`) stays as it is, and the schema then refuses it. */
const utc = (t: string) => (isTime(t) ? new Date(t).toISOString() : t);

/** Null when the stored row does not parse. The log names the places, never a value. */
function parsed(row: Row): TrainingSession | null {
  const result = trainingSessionSchema.safeParse({
    id: row.id, kind: row.kind, origin: row.origin, tz: row.tz, status: row.status,
    startedAt: utc(row.started_at), endedAt: row.ended_at === null ? null : utc(row.ended_at),
    pauses: row.pauses,
    details: { title: row.title, notes: row.notes, rpe: row.rpe, activeKcal: row.active_kcal,
      distanceM: row.distance_m },
    detailsRev: row.details_rev, sets: row.sets, rest: row.rest,
    history: row.history, rev: row.rev,
  });
  if (result.success) return result.data;
  console.error("training_sessions row unreadable:", JSON.stringify({ id: row.id,
    at: result.error.issues.slice(0, 5).map((i) => i.path.join(".")) }));
  return null;
}

function fromRow(row: Row): TrainingSession {
  const session = parsed(row);
  if (!session) throw unreadable(row);
  return session;
}

function toRow(s: TrainingSession, now: Date): Record<string, unknown> {
  return { id: s.id, kind: s.kind, origin: s.origin, tz: s.tz, status: s.status,
    started_at: s.startedAt, ended_at: s.endedAt, title: s.details.title, notes: s.details.notes,
    rpe: s.details.rpe, active_kcal: s.details.activeKcal, distance_m: s.details.distanceM,
    details_rev: s.detailsRev, pauses: s.pauses, sets: s.sets, rest: s.rest, history: s.history,
    exercise_keys: performedKeys(s), rev: s.rev, updated_at: now.toISOString() };
}

async function readRow(client: SupabaseClient, userId: string, id: string): Promise<Row | null> {
  const { data, error } = await client.from(TABLE).select(COLUMNS)
    .eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) failed("training_sessions read", error);
  return data as unknown as Row | null;
}

/**
 * One transaction: the session as `after`, and what that changes in its workout. `before` is the copy
 * the change was made on, null for a new session. `moved`: another device wrote first. `taken`: the id
 * or the account's live slot is in use. `workout_window`, `workout_taken`: its workout refused the
 * change. Nothing is stored unless the answer is `stored`.
 */
async function store(client: SupabaseClient, userId: string, before: TrainingSession | null, after: TrainingSession,
  now: Date): Promise<"stored" | "moved" | "taken" | "workout_window" | "workout_taken"> {
  const correction = before?.status === "finished" ? landedCorrection(before, after) : {};
  const { data, error } = await client.rpc("store_training_session", {
    p_session: { user_id: userId, ...toRow(after, now) },
    p_base_rev: before?.rev,
    p_workout: after.status === "finished" && before?.status !== "finished" ? landedWorkout(after) : undefined,
    p_correction: Object.keys(correction).length > 0 ? correction : undefined,
  });
  if (before === null && error?.code === "23505") return "taken";
  if (error?.message === "workout_window" || error?.message === "workout_taken") return error.message;
  if (error) failed("training_sessions store", error);
  return data === true ? "stored" : "moved";
}

/** 404 for an unknown id and for another account's: the two look the same. 409 when it cannot be read. */
export async function getSession(client: SupabaseClient, userId: string, id: string): Promise<TrainingSession> {
  const row = await readRow(client, userId, id);
  if (!row) throw notFound();
  return fromRow(row);
}

/**
 * The live session, if any, and the newest finished ones (enough to open one and correct it). When
 * the live one cannot be read, `unreadable` is its id, so the person can discard it.
 */
export async function listSessions(client: SupabaseClient, userId: string):
    Promise<{ active: TrainingSession | null; unreadable: string | null; recent: TrainingSummary[] }> {
  const [live, done] = await Promise.all([
    client.from(TABLE).select(COLUMNS).eq("user_id", userId).in("status", ["active", "paused"]).maybeSingle(),
    client.from(TABLE).select("id, kind, title, started_at, ended_at, tz").eq("user_id", userId)
      .eq("status", "finished").order("started_at", { ascending: false }).limit(RECENT),
  ]);
  if (live.error) failed("training_sessions read", live.error);
  if (done.error) failed("training_sessions read", done.error);
  const rows = (done.data ?? []) as Pick<Row, "id" | "kind" | "title" | "started_at" | "ended_at" | "tz">[];
  const row = live.data as unknown as Row | null;
  const active = row && parsed(row);
  return {
    active, unreadable: row && !active ? row.id : null,
    recent: rows.filter((r) => isZone(r.tz) && isTime(r.started_at) && (r.ended_at === null || isTime(r.ended_at)))
      .map((r) => ({ id: r.id, kind: r.kind as TrainingSummary["kind"], title: r.title, tz: r.tz,
        startedAt: utc(r.started_at), endedAt: r.ended_at === null ? null : utc(r.ended_at) })),
  };
}

/**
 * Every live or finished session that started on `date` in its own zone, the day `listWorkouts` gives
 * its workout, oldest first. Never cut short: `listSessions` holds only the newest few. `unreadable`
 * names the rows that do not parse, also one whose zone cannot be read: it may belong to the date.
 */
export async function sessionsOnDate(client: SupabaseClient, userId: string, date: string):
    Promise<{ sessions: TrainingSession[]; unreadable: { id: string; status: string; rev: number }[] }> {
  // A day either side in UTC covers every zone; the exact day is each row's own.
  const rows = await fetchAllRows<Row>(async (from, to) => {
    const { data, error } = await client.from(TABLE).select(COLUMNS).eq("user_id", userId)
      .in("status", ["active", "paused", "finished"])
      .gte("started_at", `${addIsoDays(date, -1)}T00:00:00Z`).lt("started_at", `${addIsoDays(date, 2)}T00:00:00Z`)
      .order("started_at").order("id").range(from, to);
    if (error) failed("training_sessions read", error);
    return { data: data as unknown as Row[] | null, error: null };
  });
  const sessions: TrainingSession[] = [];
  const unreadable: { id: string; status: string; rev: number }[] = [];
  for (const row of rows) {
    if (isZone(row.tz) && localDateOf(row.started_at, row.tz) !== date) continue;
    const session = parsed(row);
    if (session) sessions.push(session);
    else unreadable.push({ id: row.id, status: row.status, rev: row.rev });
  }
  return { sessions, unreadable };
}

/**
 * One text value as a Postgres array literal. The client library joins an array filter with commas and
 * quotes nothing, and an exercise name is free text ("Press, overhead").
 */
const arrayOf = (value: string) => `{"${value.replace(/["\\]/g, "\\$&")}"}`;

/** The last finished session with a completed set of this exercise: what was done, no suggestion. */
export async function priorPerformance(client: SupabaseClient, userId: string, exercise: string,
  exceptId: string | null): Promise<PriorPerformance | null> {
  let query = client.from(TABLE).select(COLUMNS).eq("user_id", userId).eq("status", "finished")
    .contains("exercise_keys", arrayOf(exerciseKey(exercise)));
  if (exceptId !== null) query = query.neq("id", exceptId);
  const { data, error } = await query.order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (error) failed("training_sessions prior", error);
  return data ? priorFrom(fromRow(data as unknown as Row), exercise) : null;
}

/**
 * Starts a session, with any operations the phone already queued for it. The row is inserted in the
 * state those operations lead to, so a session started and finished offline lands even while another
 * one is live. A retry finds its own row and only adds what is new. 409 `active_session` when the
 * account has another live session: resume, finish or discard that one first. Nothing else is refused
 * here: an operation that is not possible stops the run, and `applied` (0 included) says how many were
 * stored, so a phone that never saw the first answer still learns that its start went through. The one
 * exception is 409 `workout_taken`: the session ends in these operations and its workout cannot land.
 */
export async function createSession(client: SupabaseClient, userId: string, start: TrainingStart,
  ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  if (start.kind === "ride") {
    try {
      requireDemo();
    } catch (e) {
      if (e instanceof HttpError) throw new HttpError(400, "bad_request", "Body does not match the expected shape.");
      throw e;
    }
  }
  const run = applyOps(startSession(start, now), ops, now);
  const outcome = await store(client, userId, null, run.session, now);
  if (outcome === "stored") return { session: run.session, applied: run.applied };
  if (outcome === "workout_taken") throw refused(REFUSED_BY_WORKOUT.workout_taken);
  if (await readRow(client, userId, start.id)) {
    const { session, applied } = await storeOps(client, userId, start.id, ops, now);
    return { session, applied };
  }
  throw new HttpError(409, "active_session", "Another session is in progress. Resume, finish or discard it first.");
}

/**
 * Applies operations in order and stores them. The first refused one stops the run: the ones before it
 * stay stored and `applied` says how many. When nothing came before it, its own error is thrown (409
 * `stale`, `session_closed`, `already_finished`, `workout_taken`, `unreadable`, `unreadable_ended`; 404
 * `session_not_found`, or `not_found` for a set; 422). Details a finish could not bring along are no
 * refusal: its history entry carries `refused`.
 */
export async function applySessionOps(client: SupabaseClient, userId: string, id: string,
  ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const { session, applied, rejection } = await storeOps(client, userId, id, ops, now);
  if (rejection && applied === 0) throw refused(rejection);
  return { session, applied };
}

const namesTime = (op: TrainingOp) => op.type === "details"
  && (op.patch.startedAt !== undefined || op.patch.endedAt !== undefined);

/**
 * One write takes as many operations as it can. A new time correction goes alone: the workout decides
 * whether it fits, as that row is at that moment, so a batch gets the answer its operations would get
 * one by one. So does a finish whose workout could not land, to name the operation that was refused.
 */
async function storeOps(client: SupabaseClient, userId: string, id: string, ops: TrainingOp[], now: Date):
    Promise<StoreOutcome> {
  let applied = 0;
  let finishAlone = false;
  for (let misses = 0; misses < WRITE_TRIES;) {
    const row = await readRow(client, userId, id);
    if (!row) throw notFound();
    const current = parsed(row);
    if (!current) {
      const discard = ops.findIndex((op, i) => i >= applied && op.type === "discard");
      if (discard < 0) throw unreadable(row);
      const session = await discardUnreadable(client, userId, row, now);
      // What came before the discard went with the session. What comes after it did not run.
      if (session) return { session, applied: discard + 1, rejection: null };
      misses += 1;
      continue;
    }
    const known = new Set(current.history.map((h) => h.op.opId));
    const rest = ops.slice(applied);
    const single = rest.findIndex((op) => !known.has(op.opId) && (namesTime(op) || (finishAlone && op.type === "finish")));
    const run = applyOps(current, single < 0 ? rest : rest.slice(0, Math.max(single, 1)), now);
    const outcome = run.session.rev === current.rev ? "stored" : await store(client, userId, current, run.session, now);
    if (outcome === "stored") {
      applied += run.applied;
      if (run.rejection || applied === ops.length) return { session: run.session, applied, rejection: run.rejection };
    } else if (outcome === "workout_window" || (outcome === "workout_taken" && single === 0)) {
      return { session: current, applied, rejection: REFUSED_BY_WORKOUT[outcome] };
    } else if (outcome === "workout_taken") {
      finishAlone = true;
    } else {
      misses += 1;
    }
  }
  throw busy();
}

/**
 * Ends a live session without reading its JSON, which stays as it was stored. The answer is the plain
 * columns with empty detail. Null when another write came first.
 */
async function discardUnreadable(client: SupabaseClient, userId: string, row: Row, now: Date):
    Promise<TrainingSession | null> {
  if (row.status === "finished") throw unreadable(row);
  const rev = row.status === "discarded" ? row.rev : row.rev + 1;
  if (row.status !== "discarded") {
    const { data, error } = await client.from(TABLE)
      .update({ status: "discarded", rest: null, rev, updated_at: now.toISOString() })
      .eq("user_id", userId).eq("id", row.id).eq("rev", row.rev).select("id").maybeSingle();
    if (error) failed("training_sessions update", error);
    if (!data) return null;
  }
  const blank = startSession({ id: row.id, kind: row.kind as TrainingSession["kind"], tz: isZone(row.tz) ? row.tz : "UTC",
    origin: row.origin as TrainingSession["origin"],
    startedAt: isTime(row.started_at) ? row.started_at : now.toISOString() }, now);
  return { ...blank, status: "discarded", detailsRev: row.details_rev, rev };
}
