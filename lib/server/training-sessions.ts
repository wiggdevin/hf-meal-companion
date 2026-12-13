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
 * and the workout is written second, so a lost race with a discard leaves no orphan. When the second
 * write fails, the missing row is written by the phone's retry, by any other change sent for the
 * session, or when the session is opened (`getSession`): the finish keeps a note (`landing`, below)
 * until its workout is there. The list does not repair, it reads no history. A row the person removed
 * stays removed.
 *
 * **Correcting a landed workout.** The workout can also be edited on its own, so a change of a
 * finished session is stored with the values it may replace there (`landing` in its history entry,
 * lib/training/schema.ts), and the note is taken out once the workout is written. A retry that finds
 * no note has nothing to land. One that finds it (the workout write failed) writes a column only
 * while it still has such a value: any other value is a newer edit and stays.
 *
 * **Unreadable rows.** A row whose JSON this code cannot parse answers 409 `unreadable`. The only
 * change it takes is `discard`, which frees the account's one live slot and keeps the stored detail.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import {
  trainingSessionSchema,
  type HistoryEntry, type PriorPerformance, type TrainingOp, type TrainingSession, type TrainingStart, type TrainingSummary,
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

type WorkoutRow = LandedWorkout & { id: string; rev: number; deleted_at: string | null };
const WORKOUT_COLUMNS = "id, rev, deleted_at, modality, title, start_time, end_time, tz, active_kcal, "
  + "distance_m, rpe, notes";

export type OpsOutcome = { session: TrainingSession; applied: number };
type StoreOutcome = OpsOutcome & { rejection: Rejection | null };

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
const notFound = () => new HttpError(404, "not_found", "Session not found.");
const unreadable = () => new HttpError(409, "unreadable",
  "This session was saved in a form that cannot be read. Discard it to start another one.");
const utc = (t: string) => new Date(t).toISOString();

/** Null when the stored detail does not parse. The log names the places, never a value. */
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
  if (!session) throw unreadable();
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
 * 404 for an unknown id and for another account's: the two look the same. 409 `unreadable`. Writes the
 * workout of a finish that never got one; only such a session costs more than the one read.
 */
export async function getSession(client: SupabaseClient, userId: string, id: string): Promise<TrainingSession> {
  const row = await readRow(client, userId, id);
  if (!row) throw notFound();
  const session = fromRow(row);
  const unlanded = session.history.filter((h) => h.op.type === "finish" && h.landing !== undefined);
  if (unlanded.length === 0) return session;
  try {
    return await landIfFinished(client, userId, session, unlanded.map((h) => h.op));
  } catch (e) {
    // The session itself was read. The note is still there, so the next opening tries again.
    console.error("training_sessions workout still missing:", e instanceof Error ? e.message : "unknown");
    return session;
  }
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
  const first = startSession(start, now);
  const run = applyOps(first, ops, now);
  const session = await withLanding(client, userId, first, run.session);
  const { error } = await client.from(TABLE).insert({ user_id: userId, ...toRow(session, now) });
  if (error?.code === "23505") {
    if (await readRow(client, userId, start.id)) {
      const { session, applied } = await storeOps(client, userId, start.id, ops, now);
      return { session, applied };
    }
    throw new HttpError(409, "active_session", "Another session is in progress. Resume, finish or discard it first.");
  }
  if (error) failed("training_sessions insert", error);
  return { session: await landIfFinished(client, userId, session, ops), applied: run.applied };
}

/**
 * Applies operations in order and stores them in one write. The first refused one stops the run: the
 * ones before it stay stored and `applied` says how many. When nothing came before it, its own
 * error is thrown (409 `stale`, `session_closed`, `already_finished`, `unreadable`; 404; 422). Details
 * a finish could not bring along are no refusal: its history entry carries `refused`.
 */
export async function applySessionOps(client: SupabaseClient, userId: string, id: string,
  ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const { session, applied, rejection } = await storeOps(client, userId, id, ops, now);
  if (rejection && applied === 0) throw refused(rejection);
  return { session, applied };
}

async function storeOps(client: SupabaseClient, userId: string, id: string, ops: TrainingOp[], now: Date):
    Promise<StoreOutcome> {
  for (let i = 0; i < WRITE_TRIES; i += 1) {
    const row = await readRow(client, userId, id);
    if (!row) throw notFound();
    const current = parsed(row);
    if (!current) {
      if (!ops.some((op) => op.type === "discard")) throw unreadable();
      const session = await discardUnreadable(client, userId, row, now);
      if (session) return { session, applied: ops.length, rejection: null };
      continue;
    }
    const run = applyOps(current, ops, now);
    let { session } = run;
    if (session.rev !== current.rev) {
      session = await withLanding(client, userId, current, session);
      const { data, error } = await client.from(TABLE).update(toRow(session, now))
        .eq("user_id", userId).eq("id", id).eq("rev", current.rev).select("id").maybeSingle();
      if (error) failed("training_sessions update", error);
      if (!data) continue; // another device wrote first: run the operations on its result
    }
    const landed = await landIfFinished(client, userId, session, ops.slice(0, run.applied));
    return { session: landed, applied: run.applied, rejection: run.rejection };
  }
  throw busy();
}

/**
 * Ends a live session without reading its JSON, which stays as it was stored. The answer is the plain
 * columns with empty detail. Null when another write came first.
 */
async function discardUnreadable(client: SupabaseClient, userId: string, row: Row, now: Date):
    Promise<TrainingSession | null> {
  if (row.status === "finished") throw unreadable();
  const rev = row.status === "discarded" ? row.rev : row.rev + 1;
  if (row.status !== "discarded") {
    const { data, error } = await client.from(TABLE)
      .update({ status: "discarded", rest: null, rev, updated_at: now.toISOString() })
      .eq("user_id", userId).eq("id", row.id).eq("rev", row.rev).select("id").maybeSingle();
    if (error) failed("training_sessions update", error);
    if (!data) return null;
  }
  const blank = startSession({ id: row.id, kind: row.kind as TrainingSession["kind"], tz: row.tz,
    origin: row.origin as TrainingSession["origin"], startedAt: utc(row.started_at) }, now);
  return { ...blank, status: "discarded", detailsRev: row.details_rev, rev };
}

async function readWorkout(client: SupabaseClient, userId: string, sessionId: string): Promise<WorkoutRow | null> {
  const { data, error } = await client.from("health_workouts").select(WORKOUT_COLUMNS)
    .eq("user_id", userId).eq("request_id", `training:${sessionId}`).maybeSingle();
  if (error) failed("health_workouts read", error);
  return data as unknown as WorkoutRow | null;
}

/** One column's value whatever the spelling: Postgres answers a time with `+00:00`, not with `Z`. */
function comparable(column: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (column === "start_time" || column === "end_time") return Date.parse(String(value));
  return ["active_kcal", "distance_m", "rpe"].includes(column) ? Number(value) : value;
}

/**
 * Adds the `landing` note to a new finish and to each new change of an already finished session. The
 * values such a change may replace in the workout: the one the row has now, the one the session gave
 * it until now (another device's change may be on its way), and those of earlier changes that have not
 * reached the row either.
 */
async function withLanding(client: SupabaseClient, userId: string, current: TrainingSession,
  next: TrainingSession): Promise<TrainingSession> {
  const isNew = (i: number) => i >= current.history.length;
  if (next.status !== "finished") return next;
  if (current.status !== "finished") {
    return { ...next, history: next.history.map((h, i) => (isNew(i) && h.op.type === "finish"
      ? { ...h, landing: { rev: 0, replaces: {} } } : h)) };
  }
  if (!next.history.some((h, i) => isNew(i) && landedColumns(h.op).length > 0)) return next;
  const row = await readWorkout(client, userId, current.id);
  const until = landedWorkout(current);
  const rev = row?.rev ?? 0;
  const replaces = (column: keyof LandedWorkout): unknown[] => {
    const waiting = current.history.filter((h) => h.landing?.rev === rev).flatMap((h) => h.landing?.replaces[column] ?? []);
    return [...new Set([until[column], ...(row ? [row[column]] : []), ...waiting].map((v) => comparable(column, v)))];
  };
  const noted = (h: HistoryEntry): HistoryEntry => {
    const columns = landedColumns(h.op);
    return columns.length === 0 ? h
      : { ...h, landing: { rev, replaces: Object.fromEntries(columns.map((c) => [c, replaces(c)])) } };
  };
  return { ...next, history: next.history.map((h, i) => (isNew(i) ? noted(h) : h)) };
}

/** Brings a finished session, and what `ops` changed in it, to its workout, then takes their notes out. */
async function landIfFinished(client: SupabaseClient, userId: string, session: TrainingSession,
  ops: TrainingOp[]): Promise<TrainingSession> {
  if (session.status !== "finished") return session;
  const sent = new Set(ops.map((op) => op.opId));
  const waiting = session.history.filter((h) => h.landing !== undefined && sent.has(h.op.opId));
  await writeWorkout(client, userId, session, Object.assign({}, ...waiting.map((h) => h.landing?.replaces)));
  if (waiting.length === 0) return session;
  const history = session.history.map((h) => (waiting.includes(h) ? { ...h, landing: undefined } : h));
  // `rev` stays: nothing a device shows has changed. When another write came first the note stays too,
  // and a retry goes by the values.
  const { error } = await client.from(TABLE).update({ history })
    .eq("user_id", userId).eq("id", session.id).eq("rev", session.rev);
  if (error) failed("training_sessions update", error);
  return { ...session, history };
}

/**
 * Writes the missing workout whole, or in the one already there the columns of `replaces` that still
 * have one of the values listed for them.
 */
async function writeWorkout(client: SupabaseClient, userId: string, session: TrainingSession,
  replaces: Record<string, unknown[]>): Promise<void> {
  const workout = landedWorkout(session);
  for (let i = 0; i < WRITE_TRIES; i += 1) {
    const row = await readWorkout(client, userId, session.id);
    if (!row) {
      const { error } = await client.from("health_workouts")
        .insert({ user_id: userId, source_id: null, request_id: `training:${session.id}`, ...workout });
      if (!error) return;
      if (error.code !== "23505") failed("health_workouts insert", error);
      continue; // a retry landed it first
    }
    if (row.deleted_at !== null) return;
    const due = (Object.keys(replaces) as (keyof LandedWorkout)[]).filter((c) => {
      const there = comparable(c, row[c]);
      return there !== comparable(c, workout[c]) && replaces[c].includes(there);
    });
    if (due.length === 0) return;
    const { data, error } = await client.from("health_workouts")
      .update({ ...Object.fromEntries(due.map((c) => [c, workout[c]])), rev: row.rev + 1,
        updated_at: new Date().toISOString() })
      .eq("user_id", userId).eq("id", row.id).eq("rev", row.rev).select("id").maybeSingle();
    if (error) failed("health_workouts update", error);
    if (data) return;
  }
  throw busy();
}
