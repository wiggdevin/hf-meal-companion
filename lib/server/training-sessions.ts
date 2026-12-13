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
 * **Unreadable rows.** A row this code cannot parse answers 409. While it is live (`unreadable`) the
 * only change it takes is `discard`, which frees the account's one live slot and keeps the stored
 * detail. Once it has ended (`unreadable_ended`) it takes none.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import {
  trainingSessionSchema,
  type PriorPerformance, type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import {
  applyOps, exerciseKey, landedCorrection, landedWorkout, performedKeys, priorFrom, startSession, type Rejection,
} from "@/lib/training/session";

const TABLE = "training_sessions";
const COLUMNS = "id, kind, origin, tz, status, started_at, ended_at, title, notes, rpe, active_kcal, "
  + "distance_m, details_rev, pauses, sets, rest, imports, history, rev";
/** Tries of one conditional write before the caller is asked to come back. */
const WRITE_TRIES = 6;
const RECENT = 20;

type Row = {
  id: string; kind: string; origin: string; tz: string; status: string; started_at: string;
  ended_at: string | null; title: string | null; notes: string | null; rpe: number | null;
  active_kcal: number | null; distance_m: number | null; details_rev: number; pauses: unknown;
  sets: unknown; rest: unknown; imports: unknown; history: unknown; rev: number;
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
  const status = r.code === "stale" || r.code === "session_closed" || r.code === "already_finished" ? 409
    : r.code === "not_found" ? 404 : 422;
  return new HttpError(status, r.code, r.message);
}

const WINDOW: Rejection = { code: "workout_window",
  message: "The workout of this session was edited to start later than this end. Correct the workout first." };
const busy = () => new HttpError(503, "busy", "This session is changing. Try again.");
const notFound = () => new HttpError(404, "not_found", "Session not found.");
const isLive = (row: Row) => row.status === "active" || row.status === "paused";
const unreadable = (row: Row) => (isLive(row)
  ? new HttpError(409, "unreadable", "This session was saved in a form that cannot be read. Discard it to start another one.")
  : new HttpError(409, "unreadable_ended", "This session has ended, and it was saved in a form that cannot be read."));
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
    detailsRev: row.details_rev, sets: row.sets, rest: row.rest, imports: row.imports,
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
    details_rev: s.detailsRev, pauses: s.pauses, sets: s.sets, rest: s.rest, imports: s.imports,
    history: s.history, exercise_keys: performedKeys(s), rev: s.rev, updated_at: now.toISOString() };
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
 * or the account's live slot is in use. Nothing is stored unless the answer is `stored`.
 */
async function store(client: SupabaseClient, userId: string, before: TrainingSession | null, after: TrainingSession,
  now: Date): Promise<"stored" | "moved" | "taken" | "workout_window"> {
  const correction = before?.status === "finished" ? landedCorrection(before, after) : {};
  const { data, error } = await client.rpc("store_training_session", {
    p_session: { user_id: userId, ...toRow(after, now) },
    p_base_rev: before?.rev,
    p_workout: after.status === "finished" && before?.status !== "finished" ? landedWorkout(after) : undefined,
    p_correction: Object.keys(correction).length > 0 ? correction : undefined,
  });
  if (before === null && error?.code === "23505") return "taken";
  if (error?.message === "workout_window") return "workout_window";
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
    recent: rows.filter((r) => isTime(r.started_at) && (r.ended_at === null || isTime(r.ended_at)))
      .map((r) => ({ id: r.id, kind: r.kind as TrainingSummary["kind"], title: r.title, tz: r.tz,
        startedAt: utc(r.started_at), endedAt: r.ended_at === null ? null : utc(r.ended_at) })),
  };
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
 * stored, so a phone that never saw the first answer still learns that its start went through.
 */
export async function createSession(client: SupabaseClient, userId: string, start: TrainingStart,
  ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const run = applyOps(startSession(start, now), ops, now);
  if (await store(client, userId, null, run.session, now) === "stored") {
    return { session: run.session, applied: run.applied };
  }
  if (await readRow(client, userId, start.id)) {
    const { session, applied } = await storeOps(client, userId, start.id, ops, now);
    return { session, applied };
  }
  throw new HttpError(409, "active_session", "Another session is in progress. Resume, finish or discard it first.");
}

/**
 * Applies operations in order and stores them in one write. The first refused one stops the run: the
 * ones before it stay stored and `applied` says how many. When nothing came before it, its own
 * error is thrown (409 `stale`, `session_closed`, `already_finished`, `unreadable`, `unreadable_ended`;
 * 404; 422). Details a finish could not bring along are no refusal: its history entry carries `refused`.
 */
export async function applySessionOps(client: SupabaseClient, userId: string, id: string,
  ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const { session, applied, rejection } = await storeOps(client, userId, id, ops, now);
  if (rejection && applied === 0) throw refused(rejection);
  return { session, applied };
}

const namesTime = (op: TrainingOp) => op.type === "details"
  && (op.patch.startedAt !== undefined || op.patch.endedAt !== undefined);

async function storeOps(client: SupabaseClient, userId: string, id: string, sent: TrainingOp[], now: Date):
    Promise<StoreOutcome> {
  let ops = sent;
  for (let i = 0; i < WRITE_TRIES; i += 1) {
    const row = await readRow(client, userId, id);
    if (!row) throw notFound();
    const current = parsed(row);
    if (!current) {
      if (!ops.some((op) => op.type === "discard")) throw unreadable(row);
      const session = await discardUnreadable(client, userId, row, now);
      if (session) return { session, applied: ops.length, rejection: null };
      continue;
    }
    const run = applyOps(current, ops, now);
    const outcome = run.session.rev === current.rev ? "stored" : await store(client, userId, current, run.session, now);
    if (outcome === "stored") return run;
    if (outcome === "workout_window") {
      // Only a new time correction can do this. Store what comes before the first one, or try that one
      // alone, so that the operation refused is the one that does not fit.
      const known = new Set(current.history.map((h) => h.op.opId));
      const first = ops.findIndex((op) => namesTime(op) && !known.has(op.opId));
      if (first === 0 && ops.length === 1) return { session: current, applied: 0, rejection: WINDOW };
      ops = ops.slice(0, Math.max(first, 1));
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
  const blank = startSession({ id: row.id, kind: row.kind as TrainingSession["kind"], tz: row.tz,
    origin: row.origin as TrainingSession["origin"],
    startedAt: isTime(row.started_at) ? row.started_at : now.toISOString() }, now);
  return { ...blank, status: "discarded", detailsRev: row.details_rev, rev };
}
