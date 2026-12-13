/**
 * The training session store (JADOS 05a). The caller's RLS client does every read and write, and
 * every query names the user id as well.
 *
 * The state machine is lib/training/session.ts. A write here is one conditional update on `rev`:
 * when another device wrote first, the operations run again on its result. Only an operation that
 * truly disagrees (the same set edited from an older copy) is refused.
 *
 * **Landing.** A finished session owns one `health_workouts` row, found by `request_id`
 * `training:<id>` (unique per account, removed rows included). The session is marked finished first
 * and the workout is written second, so a lost race with a discard leaves no orphan; every later
 * request for that session, the client's retry included, writes the row if it is missing. A row the
 * person removed stays removed.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import {
  trainingSessionSchema,
  type PriorPerformance, type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
} from "@/lib/training/schema";
import {
  applyOps, exerciseKey, landedColumns, landedWorkout, performedKeys, priorFrom, startSession,
  type LandedWorkout, type Rejection,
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

/** 503 until the migration reaches this database; any other failure is a plain error. */
function failed(what: string, error: { message: string; code?: string }): never {
  if (error.code === "42P01" || error.code === "PGRST205") {
    throw new HttpError(503, "unavailable", "Training sessions are not available yet.");
  }
  throw new Error(`${what}: ${error.message}`);
}

function refused(r: Rejection): HttpError {
  const status = r.code === "stale" || r.code === "session_closed" || r.code === "already_finished" ? 409
    : r.code === "not_found" ? 404 : 422;
  return new HttpError(status, r.code, r.message);
}

const busy = () => new HttpError(503, "busy", "This session is changing. Try again.");
const utc = (t: string) => new Date(t).toISOString();

function fromRow(row: Row): TrainingSession {
  return trainingSessionSchema.parse({
    id: row.id, kind: row.kind, origin: row.origin, tz: row.tz, status: row.status,
    startedAt: utc(row.started_at), endedAt: row.ended_at === null ? null : utc(row.ended_at),
    pauses: row.pauses,
    details: { title: row.title, notes: row.notes, rpe: row.rpe, activeKcal: row.active_kcal,
      distanceM: row.distance_m },
    detailsRev: row.details_rev, sets: row.sets, rest: row.rest, imports: row.imports,
    history: row.history, rev: row.rev,
  });
}

function toRow(s: TrainingSession, now: Date): Record<string, unknown> {
  return { id: s.id, kind: s.kind, origin: s.origin, tz: s.tz, status: s.status,
    started_at: s.startedAt, ended_at: s.endedAt, title: s.details.title, notes: s.details.notes,
    rpe: s.details.rpe, active_kcal: s.details.activeKcal, distance_m: s.details.distanceM,
    details_rev: s.detailsRev, pauses: s.pauses, sets: s.sets, rest: s.rest, imports: s.imports,
    history: s.history, exercise_keys: performedKeys(s), rev: s.rev, updated_at: now.toISOString() };
}

async function readSession(client: SupabaseClient, userId: string, id: string): Promise<TrainingSession | null> {
  const { data, error } = await client.from(TABLE).select(COLUMNS)
    .eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) failed("training_sessions read", error);
  return data ? fromRow(data as unknown as Row) : null;
}

/** 404 for an unknown id and for another account's: the two look the same. */
export async function getSession(client: SupabaseClient, userId: string, id: string): Promise<TrainingSession> {
  const session = await readSession(client, userId, id);
  if (!session) throw new HttpError(404, "not_found", "Session not found.");
  return session;
}

/** The live session, if any, and the newest finished ones (enough to open one and correct it). */
export async function listSessions(client: SupabaseClient, userId: string):
    Promise<{ active: TrainingSession | null; recent: TrainingSummary[] }> {
  const [live, done] = await Promise.all([
    client.from(TABLE).select(COLUMNS).eq("user_id", userId).in("status", ["active", "paused"]).maybeSingle(),
    client.from(TABLE).select("id, kind, title, started_at, ended_at, tz").eq("user_id", userId)
      .eq("status", "finished").order("started_at", { ascending: false }).limit(RECENT),
  ]);
  if (live.error) failed("training_sessions read", live.error);
  if (done.error) failed("training_sessions read", done.error);
  const rows = (done.data ?? []) as Pick<Row, "id" | "kind" | "title" | "started_at" | "ended_at" | "tz">[];
  return {
    active: live.data ? fromRow(live.data as unknown as Row) : null,
    recent: rows.map((r) => ({ id: r.id, kind: r.kind as TrainingSummary["kind"], title: r.title, tz: r.tz,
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
  const { error } = await client.from(TABLE).insert({ user_id: userId, ...toRow(run.session, now) });
  if (error?.code === "23505") {
    if (await readSession(client, userId, start.id)) {
      const { session, applied } = await storeOps(client, userId, start.id, ops, now);
      return { session, applied };
    }
    throw new HttpError(409, "active_session", "Another session is in progress. Resume, finish or discard it first.");
  }
  if (error) failed("training_sessions insert", error);
  return landIfFinished(client, userId, run.session, [], run.applied);
}

/**
 * Applies operations in order and stores them in one write. The first refused one stops the run: the
 * ones before it stay stored and `applied` says how many. When nothing came before it, its own
 * error is thrown (409 `stale`, `session_closed`, `already_finished`; 404; 422).
 */
export async function applySessionOps(client: SupabaseClient, userId: string, id: string,
  ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const { session, applied, rejection } = await storeOps(client, userId, id, ops, now);
  if (rejection && applied === 0) throw refused(rejection);
  return { session, applied };
}

async function storeOps(client: SupabaseClient, userId: string, id: string, ops: TrainingOp[], now: Date):
    Promise<OpsOutcome & { rejection: Rejection | null }> {
  for (let i = 0; i < WRITE_TRIES; i += 1) {
    const current = await getSession(client, userId, id);
    const run = applyOps(current, ops, now);
    if (run.session.rev !== current.rev) {
      const { data, error } = await client.from(TABLE).update(toRow(run.session, now))
        .eq("user_id", userId).eq("id", id).eq("rev", current.rev).select("id").maybeSingle();
      if (error) failed("training_sessions update", error);
      if (!data) continue; // another device wrote first: run the operations on its result
    }
    const landed = await landIfFinished(client, userId, run.session, ops.slice(0, run.applied), run.applied);
    return { ...landed, rejection: run.rejection };
  }
  throw busy();
}

async function landIfFinished(client: SupabaseClient, userId: string, session: TrainingSession,
  ops: TrainingOp[], applied: number): Promise<OpsOutcome> {
  if (session.status !== "finished") return { session, applied };
  const columns = landedColumns(ops);
  let latest = session;
  for (let i = 0; i < WRITE_TRIES; i += 1) {
    await land(client, userId, latest, columns);
    if (columns.length === 0) return { session, applied };
    // A second device may have corrected the session between the two writes: land what it says now.
    const after = await getSession(client, userId, session.id);
    if (after.rev === latest.rev) return { session: latest, applied };
    latest = after;
  }
  throw busy();
}

/** Writes the missing workout, or only the corrected columns of the one already there. */
async function land(client: SupabaseClient, userId: string, session: TrainingSession,
  columns: (keyof LandedWorkout)[]): Promise<void> {
  const requestId = `training:${session.id}`;
  const workout = landedWorkout(session);
  for (let i = 0; i < WRITE_TRIES; i += 1) {
    const found = await client.from("health_workouts").select("id, rev, deleted_at")
      .eq("user_id", userId).eq("request_id", requestId).maybeSingle();
    if (found.error) failed("health_workouts read", found.error);
    const row = found.data as { id: string; rev: number; deleted_at: string | null } | null;
    if (!row) {
      const { error } = await client.from("health_workouts")
        .insert({ user_id: userId, source_id: null, request_id: requestId, ...workout });
      if (!error) return;
      if (error.code !== "23505") failed("health_workouts insert", error);
      continue; // a retry landed it first
    }
    if (row.deleted_at !== null || columns.length === 0) return;
    const { data, error } = await client.from("health_workouts")
      .update({ ...Object.fromEntries(columns.map((c) => [c, workout[c]])), rev: row.rev + 1,
        updated_at: new Date().toISOString() })
      .eq("user_id", userId).eq("id", row.id).eq("rev", row.rev).select("id").maybeSingle();
    if (error) failed("health_workouts update", error);
    if (data) return;
  }
  throw busy();
}
