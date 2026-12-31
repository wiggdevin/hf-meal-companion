/** Training session store (caller RLS + explicit user_id). Conditional `rev` writes via `store_training_session`. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ianaTimeZoneSchema } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { failDb, logUnreadable, ok, toIso } from "@/lib/server/training-shared";
import { pauseSchema, setSchema, trainingSessionSchema, type LiftedExercise, type PriorPerformance, type SessionDetail, type TrainingOp,
  type TrainingSession, type TrainingStart, type TrainingSummary } from "@/lib/training/schema";
import { applyOps, exerciseKey, landedCorrection, landedWorkout, performedKeys, priorFrom, startSession, type Rejection } from "@/lib/training/session";
import { activeMs, liftedOf } from "@/lib/training/shared";

/** With its detail the list is what Train draws a whole program from: four weeks of it, whatever else was done in them. */
const TABLE = "training_sessions", WRITE_TRIES = 6, RECENT = 20, RECENT_WITH_DETAIL = 40;
const COLS = "id, kind, origin, tz, status, started_at, ended_at, title, notes, rpe, active_kcal, distance_m, details_rev, pauses, sets, rest, history, rev";
const UNAVAILABLE = "Training sessions are not available yet.";
type Row = {
  id: string; kind: string; origin: string; tz: string; status: string; started_at: string; ended_at: string | null;
  title: string | null; notes: string | null; rpe: number | null; active_kcal: number | null; distance_m: number | null;
  details_rev: number; pauses: unknown; sets: unknown; rest: unknown; history: unknown; rev: number;
};
type OpsOutcome = { session: TrainingSession; applied: number };
const q = <T,>(res: { data: T; error: { code?: string; message?: string } | null }, what: string) => ok(res, what, UNAVAILABLE, true);
const refused = (r: Rejection) => new HttpError(
  ["stale", "session_closed", "already_finished", "workout_taken"].includes(r.code) ? 409 : r.code === "not_found" ? 404 : 422, r.code, r.message);
const REFUSED_BY_WORKOUT: Record<"workout_window" | "workout_taken", Rejection> = {
  workout_window: { code: "workout_window",
    message: "The workout of this session was edited on its own, and this time would leave it no length or more than a day. Correct the workout first." },
  workout_taken: { code: "workout_taken", message: "Another workout is stored in the place of this session's workout." },
};
const notFound = () => new HttpError(404, "session_not_found", "Session not found."); // Distinct from set `not_found`.
const unreadable = (r: Row) => r.status === "active" || r.status === "paused"
  ? new HttpError(409, "unreadable", "This session was saved in a form that cannot be read. Discard it to start another one.")
  : new HttpError(409, "unreadable_ended", "This session has ended, and it was saved in a form that cannot be read.");
const isZone = (tz: string) => ianaTimeZoneSchema.safeParse(tz).success, isTime = (t: string) => !Number.isNaN(Date.parse(t));
const utc = (t: string) => (isTime(t) ? toIso(t) : t); // Keep `infinity` as-is so schema rejects it.
const arrayOf = (...names: string[]) => `{${names.map((v) => `"${v.replace(/["\\]/g, "\\$&")}"`).join(",")}}`; // Quote free-text names for Postgres array filter.
const namesTime = (op: TrainingOp) => op.type === "details" && (op.patch.startedAt !== undefined || op.patch.endedAt !== undefined);
function parsed(r: Row): TrainingSession | null {
  const res = trainingSessionSchema.safeParse({
    id: r.id, kind: r.kind, origin: r.origin, tz: r.tz, status: r.status, startedAt: utc(r.started_at), endedAt: r.ended_at === null ? null : utc(r.ended_at),
    pauses: r.pauses, details: { title: r.title, notes: r.notes, rpe: r.rpe, activeKcal: r.active_kcal, distanceM: r.distance_m },
    detailsRev: r.details_rev, sets: r.sets, rest: r.rest, history: r.history, rev: r.rev,
  });
  if (res.success) return res.data;
  logUnreadable(TABLE, "id", r.id, res.error.issues); return null;
}
const fromRow = (r: Row): TrainingSession => parsed(r) ?? (() => { throw unreadable(r); })();
const toRow = (s: TrainingSession, now: Date): Record<string, unknown> => {
  const { title, notes, rpe, activeKcal, distanceM } = s.details;
  return {
    id: s.id, kind: s.kind, origin: s.origin, tz: s.tz, status: s.status, started_at: s.startedAt, ended_at: s.endedAt,
    title, notes, rpe, active_kcal: activeKcal, distance_m: distanceM, details_rev: s.detailsRev,
    pauses: s.pauses, sets: s.sets, rest: s.rest, history: s.history, exercise_keys: performedKeys(s), rev: s.rev, updated_at: now.toISOString(),
  };
};
const readRow = async (client: SupabaseClient, userId: string, id: string) =>
  q(await client.from(TABLE).select(COLS).eq("user_id", userId).eq("id", id).maybeSingle(), "training_sessions read") as unknown as Row | null;
async function store(client: SupabaseClient, userId: string, before: TrainingSession | null, after: TrainingSession, now: Date) {
  const correction = before?.status === "finished" ? landedCorrection(before, after) : {};
  const { data, error } = await client.rpc("store_training_session", {
    p_session: { user_id: userId, ...toRow(after, now) }, p_base_rev: before?.rev,
    p_workout: after.status === "finished" && before?.status !== "finished" ? landedWorkout(after) : undefined,
    p_correction: Object.keys(correction).length > 0 ? correction : undefined,
  });
  if (before === null && error?.code === "23505") return "taken" as const;
  if (error?.message === "workout_window" || error?.message === "workout_taken") return error.message;
  if (error) failDb("training_sessions store", error, UNAVAILABLE, true);
  return data === true ? "stored" as const : "moved" as const;
}
export async function getSession(client: SupabaseClient, userId: string, id: string): Promise<TrainingSession> {
  const row = await readRow(client, userId, id);
  if (!row) throw notFound();
  return fromRow(row);
}
const workSchema = z.object({ sets: z.array(setSchema), pauses: z.array(pauseSchema) });
function detailOf(r: Pick<Row, "started_at" | "ended_at" | "distance_m" | "sets" | "pauses">): SessionDetail {
  const { data } = workSchema.safeParse({ sets: r.sets, pauses: r.pauses });
  const ran = data && r.ended_at !== null ? activeMs({ startedAt: r.started_at, endedAt: r.ended_at, pauses: data.pauses }, new Date(r.ended_at)) : null;
  return { minutes: ran === null ? null : Math.round(ran / 60_000), distanceM: r.distance_m, lifts: data ? liftedOf(data) : null };
}
const SUMMARY = "id, kind, title, started_at, ended_at, tz, rev";
/** `detail` adds what was done in each finished session, without its notes and history. */
export async function listSessions(
  client: SupabaseClient, userId: string, { detail = false }: { detail?: boolean } = {},
): Promise<{ active: TrainingSession | null; unreadable: string | null; recent: TrainingSummary[] }> {
  const [live, done] = await Promise.all([
    client.from(TABLE).select(COLS).eq("user_id", userId).in("status", ["active", "paused"]).maybeSingle(),
    client.from(TABLE).select(detail ? `${SUMMARY}, distance_m, sets, pauses` : SUMMARY).eq("user_id", userId).eq("status", "finished")
      .order("started_at", { ascending: false }).limit(detail ? RECENT_WITH_DETAIL : RECENT),
  ]);
  const row = q(live, "training_sessions read") as unknown as Row | null;
  const rows = (q(done, "training_sessions read") ?? []) as unknown as Row[];
  const active = row && parsed(row);
  return {
    active, unreadable: row && !active ? row.id : null,
    recent: rows.filter((r) => isZone(r.tz) && isTime(r.started_at) && (r.ended_at === null || isTime(r.ended_at)))
      .map((r) => ({ id: r.id, kind: r.kind as TrainingSummary["kind"], title: r.title, tz: r.tz, startedAt: utc(r.started_at),
        endedAt: r.ended_at === null ? null : utc(r.ended_at), rev: r.rev, ...(detail ? detailOf(r) : {}) })),
  };
}
/** All live/finished sessions starting on `date` in their own zone; unreadable zones stay in `unreadable`. */
export async function sessionsOnDate(
  client: SupabaseClient, userId: string, date: string,
): Promise<{ sessions: TrainingSession[]; unreadable: { id: string; status: string; rev: number }[] }> {
  const rows = await fetchAllRows<Row>(async (from, to) => ({
    data: q(await client.from(TABLE).select(COLS).eq("user_id", userId).in("status", ["active", "paused", "finished"])
      .gte("started_at", `${addIsoDays(date, -1)}T00:00:00Z`).lt("started_at", `${addIsoDays(date, 2)}T00:00:00Z`)
      .order("started_at").order("id").range(from, to), "training_sessions read") as unknown as Row[] | null,
    error: null,
  }));
  const sessions: TrainingSession[] = [], bad: { id: string; status: string; rev: number }[] = [];
  for (const row of rows) {
    if (isZone(row.tz) && localDateOf(row.started_at, row.tz) !== date) continue;
    const s = parsed(row);
    if (s) sessions.push(s); else bad.push({ id: row.id, status: row.status, rev: row.rev });
  }
  return { sessions, unreadable: bad };
}
/** The live sessions that began in a range of dates in their own zone, and the finished ones with these ids. A finished one is found by
 *  the id its workout carries: the person can move that workout to another time or day, or delete it. */
export async function sessionsBehind(
  client: SupabaseClient, userId: string, { from, to }: { from: string; to: string }, finishedIds: readonly string[],
): Promise<{ found: TrainingSession[]; unreadable: number }> {
  const [live, done] = await Promise.all([
    client.from(TABLE).select(COLS).eq("user_id", userId).in("status", ["active", "paused"]).order("started_at", { ascending: false }).limit(5),
    finishedIds.length ? client.from(TABLE).select(COLS).eq("user_id", userId).in("id", [...finishedIds]).eq("status", "finished") : { data: [], error: null },
  ]);
  const inRange = (r: Row) => { const day = isZone(r.tz) ? localDateOf(r.started_at, r.tz) : from; return day >= from && day <= to; };
  const rows = [...((q(live, "training_sessions live read") ?? []) as unknown as Row[]).filter(inRange), ...(q(done, "training_sessions finished read") ?? []) as unknown as Row[]];
  const found = rows.map(parsed).filter((s) => s !== null);
  return { found, unreadable: rows.length - found.length };
}
export function exerciseParam(params: URLSearchParams): string {
  const exercise = (params.get("exercise") ?? "").trim();
  if (exercise.length === 0 || exercise.length > 120 || /[\0\p{Cs}]/u.test(exercise)) throw new HttpError(400, "bad_request", "exercise must be 1 to 120 valid characters.");
  return exercise;
}
export async function priorPerformance(client: SupabaseClient, userId: string, exercise: string, exceptId: string | null): Promise<PriorPerformance | null> {
  let query = client.from(TABLE).select(COLS).eq("user_id", userId).eq("status", "finished").contains("exercise_keys", arrayOf(exerciseKey(exercise)));
  if (exceptId !== null) query = query.neq("id", exceptId);
  const data = q(await query.order("started_at", { ascending: false }).limit(1).maybeSingle(), "training_sessions prior");
  return data ? priorFrom(fromRow(data as unknown as Row), exercise) : null;
}
/** What a history is read from: a page at a time, and years of one exercise at most. */
const HISTORY_PAGE = 200, HISTORY_MOST = 1000;
export type FinishedWork = Pick<Row, "id" | "tz"> & { startedAt: string; metres: number | null; ms: number; lifts: LiftedExercise[] };
/** The finished lifts with one of these exercises, or every finished run, the newest first, and only those before a time if one is given. */
export async function finishedWork(client: SupabaseClient, userId: string, of: readonly string[] | "run", before?: string): Promise<{ work: FinishedWork[]; unread: number }> {
  const rows: Row[] = [];
  for (let read = HISTORY_PAGE; read === HISTORY_PAGE && rows.length < HISTORY_MOST;) {
    let query = client.from(TABLE).select("id, tz, started_at, ended_at, distance_m, sets, pauses").eq("user_id", userId).eq("status", "finished");
    query = of === "run" ? query.eq("kind", of) : query.overlaps("exercise_keys", arrayOf(...of.map(exerciseKey)));
    if (before !== undefined) query = query.lt("started_at", before);
    const page = (q(await query.order("started_at", { ascending: false }).order("id", { ascending: true })
      .range(rows.length, rows.length + HISTORY_PAGE - 1), "training_sessions history") ?? []) as unknown as Row[];
    rows.push(...page); read = page.length;
  }
  const work = rows.flatMap((r): FinishedWork[] => {
    const { data } = workSchema.safeParse({ sets: r.sets, pauses: r.pauses });
    if (!data || r.ended_at === null || !isZone(r.tz) || !isTime(r.started_at) || !isTime(r.ended_at)) return [];
    return [{ id: r.id, tz: r.tz, startedAt: utc(r.started_at), metres: r.distance_m, lifts: liftedOf(data),
      ms: activeMs({ startedAt: r.started_at, endedAt: r.ended_at, pauses: data.pauses }, new Date(r.ended_at)) }];
  });
  return { work, unread: rows.length - work.length };
}
export async function createSession(client: SupabaseClient, userId: string, start: TrainingStart, ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const run = applyOps(startSession(start, now), ops, now);
  const outcome = await store(client, userId, null, run.session, now);
  if (outcome === "stored") return { session: run.session, applied: run.applied };
  if (outcome === "workout_taken") throw refused(REFUSED_BY_WORKOUT.workout_taken);
  if (await readRow(client, userId, start.id)) { const { session, applied } = await storeOps(client, userId, start.id, ops, now); return { session, applied }; }
  throw new HttpError(409, "active_session", "Another session is in progress. Resume, finish or discard it first.");
}
export async function applySessionOps(client: SupabaseClient, userId: string, id: string, ops: TrainingOp[], now: Date): Promise<OpsOutcome> {
  const { session, applied, rejection } = await storeOps(client, userId, id, ops, now);
  if (rejection && applied === 0) throw refused(rejection);
  return { session, applied };
}
/** Isolates new time edits (and finish retries after `workout_taken`) so batch refusals match per-op results. */
async function storeOps(client: SupabaseClient, userId: string, id: string, ops: TrainingOp[], now: Date): Promise<OpsOutcome & { rejection: Rejection | null }> {
  let applied = 0, finishAlone = false;
  for (let misses = 0; misses < WRITE_TRIES;) {
    const row = await readRow(client, userId, id);
    if (!row) throw notFound();
    const current = parsed(row);
    if (!current) {
      const discard = ops.findIndex((op, i) => i >= applied && op.type === "discard");
      if (discard < 0) throw unreadable(row);
      const session = await discardUnreadable(client, userId, row, now);
      if (session) return { session, applied: discard + 1, rejection: null };
      misses += 1; continue;
    }
    const known = new Set(current.history.map((h) => h.op.opId)), rest = ops.slice(applied);
    const single = rest.findIndex((op) => !known.has(op.opId) && (namesTime(op) || (finishAlone && op.type === "finish")));
    const run = applyOps(current, single < 0 ? rest : rest.slice(0, Math.max(single, 1)), now);
    const outcome = run.session.rev === current.rev ? "stored" : await store(client, userId, current, run.session, now);
    if (outcome === "stored") {
      applied += run.applied;
      if (run.rejection || applied === ops.length) return { session: run.session, applied, rejection: run.rejection };
    } else if (outcome === "workout_window" || (outcome === "workout_taken" && single === 0)) return { session: current, applied, rejection: REFUSED_BY_WORKOUT[outcome] };
    else if (outcome === "workout_taken") finishAlone = true;
    else misses += 1;
  }
  throw new HttpError(503, "busy", "This session is changing. Try again.");
}
/** Discards an unreadable live session without touching its raw JSON payload. */
async function discardUnreadable(client: SupabaseClient, userId: string, row: Row, now: Date): Promise<TrainingSession | null> {
  if (row.status === "finished") throw unreadable(row);
  const rev = row.status === "discarded" ? row.rev : row.rev + 1;
  if (row.status !== "discarded") {
    const data = q(await client.from(TABLE).update({ status: "discarded", rest: null, rev, updated_at: now.toISOString() })
      .eq("user_id", userId).eq("id", row.id).eq("rev", row.rev).select("id").maybeSingle(), "training_sessions update");
    if (!data) return null;
  }
  const blank = startSession({
    id: row.id, kind: row.kind as TrainingSession["kind"], tz: isZone(row.tz) ? row.tz : "UTC",
    origin: row.origin as TrainingSession["origin"], startedAt: isTime(row.started_at) ? row.started_at : now.toISOString(),
  }, now);
  return { ...blank, status: "discarded", detailsRev: row.details_rev, rev };
}
