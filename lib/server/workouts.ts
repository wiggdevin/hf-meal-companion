/**
 * Workouts and hand-logged sleep on the server (Lane 4). Every call takes the caller's RLS client
 * and filters on the owner's `user_id` as well, so a row from another account is never read or
 * changed even if a policy were wrong. Nothing here deletes a row: removal stamps `deleted_at`.
 *
 * A HealthKit workout's time, modality and energy belong to HealthKit; an edit may only set its
 * RPE or note (VENDOR_EDITABLE_FIELDS). An edit or delete names the `rev` it saw and loses to a
 * newer one (409 `stale`), the same rule the sync op log uses.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { addIsoDays } from "@/lib/server/account-day";
import { localDateOf } from "@/lib/health/daily";
import {
  MAX_WORKOUT_MINUTES, VENDOR_EDITABLE_FIELDS, type ManualSleep, type SleepCreate, type Workout,
  type WorkoutCreate, type WorkoutPatch,
} from "@/lib/health/workouts";
import type { WorkoutModality } from "@/lib/health/contract";

export const MAX_RANGE_DAYS = 92;
const WORKOUT_COLUMNS = "id, source_id, request_id, modality, title, start_time, end_time, tz, active_kcal, "
  + "distance_m, avg_hr_bpm, rpe, notes, rev, health_sources(kind)";
const SLEEP_COLUMNS = "id, local_date, start_time, end_time, duration_minutes, quality, notes, rev";
const TRAINING_REQ_PREFIX = "training:";

type WorkoutRow = { id: string; source_id: string | null; request_id?: string | null; modality: string;
  title: string | null; start_time: string; end_time: string; tz: string; active_kcal: number | string | null;
  distance_m: number | string | null; avg_hr_bpm: number | string | null; rpe: number | null;
  notes: string | null; rev: number; health_sources: { kind: string } | null };
type LinkRow = { session_id: string; workout_id: string; status: "linked" | "unlinked" };
type SleepRow = { id: string; local_date: string; start_time: string; end_time: string;
  duration_minutes: number; quality: number | null; notes: string | null; rev: number };

/**
 * JG-011: a request id belongs to one entry. A retry gets the stored row back; another entry under
 * the same id is refused, because answering with the first one would lose the second silently. A row
 * changed since it was saved (`rev` above 1) no longer shows what was asked, so it replays.
 */
function refuseReusedId(row: { start_time: string; end_time: string; rev: number },
  input: { start: string; end: string }, sameKind: boolean): void {
  const same = sameKind && Date.parse(row.start_time) === Date.parse(input.start)
    && Date.parse(row.end_time) === Date.parse(input.end);
  if (row.rev === 1 && !same) {
    throw new HttpError(409, "idempotency_conflict", "This request id was already used for another entry. Use a new one.");
  }
}

const num = (v: number | string | null): number | null => {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function toWorkout(row: WorkoutRow): Workout {
  return { id: row.id, modality: row.modality as WorkoutModality, title: row.title,
    start: new Date(row.start_time).toISOString(), end: new Date(row.end_time).toISOString(),
    tz: row.tz, activeKcal: num(row.active_kcal), distanceM: num(row.distance_m),
    avgHrBpm: num(row.avg_hr_bpm), rpe: row.rpe, notes: row.notes,
    source: row.source_id === null ? "manual" : row.health_sources?.kind ?? "unknown", rev: row.rev };
}

function toSleep(row: SleepRow): ManualSleep {
  return { id: row.id, localDate: String(row.local_date).slice(0, 10),
    start: new Date(row.start_time).toISOString(), end: new Date(row.end_time).toISOString(),
    minutes: row.duration_minutes, quality: row.quality, notes: row.notes };
}

/** A missing table (the migration has not reached this database) is a 503, never a 500 leak. */
function failed(what: string, error: { code?: string; message: string }): never {
  if (error.code === "42P01" || error.code === "PGRST205") {
    throw new HttpError(503, "unavailable", "Workouts are not available yet.");
  }
  throw new Error(`${what}: ${error.message}`);
}

export function checkRange(from: string, to: string): void {
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!(span >= 0) || span > MAX_RANGE_DAYS) {
    throw new HttpError(400, "bad_request", `from..to must be 0 to ${MAX_RANGE_DAYS} days.`);
  }
}

const sessionIdOf = (row: Pick<WorkoutRow, "source_id" | "request_id">): string | null =>
  row.source_id === null && typeof row.request_id === "string" && row.request_id.startsWith(TRAINING_REQ_PREFIX)
    ? row.request_id.slice(TRAINING_REQ_PREFIX.length) : null;

const isLinkRow = (r: unknown): r is LinkRow => typeof r === "object" && r !== null
  && typeof (r as Record<string, unknown>).session_id === "string"
  && typeof (r as Record<string, unknown>).workout_id === "string"
  && ((r as Record<string, unknown>).status === "linked" || (r as Record<string, unknown>).status === "unlinked");

function chunksOf<T>(items: T[], size = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function readImportLinks(client: SupabaseClient, userId: string, rows: WorkoutRow[]): Promise<LinkRow[]> {
  const sessionIds = [...new Set(rows.map(sessionIdOf).filter((id): id is string => id !== null))];
  const importIds = [...new Set(rows.filter((r) => r.source_id !== null).map((r) => r.id))];
  if (sessionIds.length === 0 && importIds.length === 0) return [];
  const queries = [
    ...chunksOf(sessionIds).map((ids) => client.from("training_import_links")
      .select("session_id, workout_id, status").eq("user_id", userId).in("session_id", ids)),
    ...chunksOf(importIds).map((ids) => client.from("training_import_links")
      .select("session_id, workout_id, status").eq("user_id", userId).in("workout_id", ids)),
  ];
  const results = await Promise.all(queries);
  const seen = new Map<string, LinkRow>();
  for (const { data, error } of results) {
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") return [];
      failed("training_import_links read", error);
    }
    for (const item of data ?? []) {
      if (isLinkRow(item)) seen.set(`${item.session_id}:${item.workout_id}`, item);
    }
  }
  return [...seen.values()];
}

/** Live workouts whose start falls on a local date in [from, to] (each row's own zone). */
export async function listWorkouts(client: SupabaseClient, userId: string, from: string, to: string):
    Promise<Workout[]> {
  const { data, error } = await client.from("health_workouts").select(WORKOUT_COLUMNS)
    .eq("user_id", userId).is("deleted_at", null)
    .gte("start_time", `${addIsoDays(from, -1)}T00:00:00Z`).lt("start_time", `${addIsoDays(to, 2)}T00:00:00Z`)
    .order("start_time", { ascending: false }).limit(1000);
  if (error) failed("health_workouts read", error);
  const rows = (data ?? []) as unknown as WorkoutRow[];
  const links = await readImportLinks(client, userId, rows);
  if (links.length === 0) {
    return rows.map(toWorkout).filter((w) => {
      const date = localDateOf(w.start, w.tz);
      return date >= from && date <= to;
    });
  }

  const liveImportIds = new Set(rows.filter((r) => r.source_id !== null).map((r) => r.id));
  const manualBySession = new Map<string, Pick<WorkoutRow, "rpe" | "active_kcal">>();
  for (const r of rows) {
    const sid = sessionIdOf(r);
    if (sid !== null) manualBySession.set(sid, r);
  }
  const activeLinks = links.filter((l) => l.status === "linked");
  const missingImports = [...new Set(activeLinks.map((l) => l.workout_id).filter((id) => !liveImportIds.has(id)))];
  if (missingImports.length > 0) {
    for (const ids of chunksOf(missingImports)) {
      const extra = await client.from("health_workouts").select("id, source_id")
        .eq("user_id", userId).in("id", ids).is("deleted_at", null);
      if (extra.error) failed("health_workouts link check", extra.error);
      for (const r of (extra.data ?? []) as { id: string; source_id: string | null }[]) {
        if (r.source_id !== null) liveImportIds.add(r.id);
      }
    }
  }
  const missingManuals = [...new Set(activeLinks
    .filter((l) => liveImportIds.has(l.workout_id) && !manualBySession.has(l.session_id))
    .map((l) => `${TRAINING_REQ_PREFIX}${l.session_id}`))];
  if (missingManuals.length > 0) {
    for (const reqIds of chunksOf(missingManuals)) {
      const extra = await client.from("health_workouts").select("request_id, source_id, rpe, active_kcal")
        .eq("user_id", userId).in("request_id", reqIds).is("deleted_at", null);
      if (extra.error) failed("health_workouts manual fallback", extra.error);
      for (const r of (extra.data ?? []) as Pick<WorkoutRow, "request_id" | "source_id" | "rpe" | "active_kcal">[]) {
        const sid = sessionIdOf(r);
        if (sid !== null) manualBySession.set(sid, r);
      }
    }
  }

  const suppressedSessions = new Set<string>();
  const linkedSessionByWorkout = new Map<string, string>();
  for (const l of activeLinks) {
    if (!liveImportIds.has(l.workout_id)) continue;
    suppressedSessions.add(l.session_id);
    linkedSessionByWorkout.set(l.workout_id, l.session_id);
  }
  const unlinkedBySession = new Map<string, string[]>();
  for (const l of links) {
    if (l.status !== "unlinked") continue;
    const list = unlinkedBySession.get(l.session_id) ?? [];
    list.push(l.workout_id);
    unlinkedBySession.set(l.session_id, list);
  }

  return rows.flatMap((row) => {
    const sid = sessionIdOf(row);
    if (sid !== null && suppressedSessions.has(sid)) return [];
    const workout = toWorkout(row);
    const linkedSession = row.source_id !== null ? linkedSessionByWorkout.get(row.id) : undefined;
    if (linkedSession !== undefined) {
      const manual = manualBySession.get(linkedSession);
      if (manual) {
        workout.rpe = workout.rpe ?? manual.rpe;
        workout.activeKcal = workout.activeKcal ?? num(manual.active_kcal);
      }
    }
    if (sid !== null) {
      const unlinked = unlinkedBySession.get(sid);
      if (unlinked && unlinked.length > 0) workout.unlinkedWorkoutIds = unlinked;
    }
    const date = localDateOf(workout.start, workout.tz);
    return date >= from && date <= to ? [workout] : [];
  });
}

export async function createWorkout(client: SupabaseClient, userId: string, input: WorkoutCreate):
    Promise<Workout> {
  const { data, error } = await client.from("health_workouts").insert({
    user_id: userId, source_id: null, modality: input.modality, title: input.title ?? null,
    start_time: input.start, end_time: input.end, tz: input.tz, active_kcal: input.activeKcal ?? null,
    rpe: input.rpe ?? null, notes: input.notes ?? null,
    ...(input.requestId !== undefined ? { request_id: input.requestId } : {}),
  }).select(WORKOUT_COLUMNS).single();
  if (error?.code === "23505" && input.requestId) {
    const again = await client.from("health_workouts").select(WORKOUT_COLUMNS)
      .eq("user_id", userId).eq("request_id", input.requestId).maybeSingle();
    if (again.error || !again.data) failed("health_workouts replay", again.error ?? { message: "no row" });
    const stored = again.data as unknown as WorkoutRow;
    refuseReusedId(stored, input, stored.modality === input.modality);
    return toWorkout(stored);
  }
  if (error) failed("health_workouts insert", error);
  return toWorkout(data as unknown as WorkoutRow);
}

async function liveWorkout(client: SupabaseClient, userId: string, id: string): Promise<WorkoutRow> {
  const { data, error } = await client.from("health_workouts").select(WORKOUT_COLUMNS)
    .eq("user_id", userId).eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) failed("health_workouts read", error);
  if (!data) throw new HttpError(404, "not_found", "Workout not found.");
  return data as unknown as WorkoutRow;
}

export async function updateWorkout(client: SupabaseClient, userId: string, id: string,
  patch: WorkoutPatch): Promise<Workout> {
  const row = await liveWorkout(client, userId, id);
  if (row.rev !== patch.rev) throw new HttpError(409, "stale", "This workout changed. Refresh and try again.");
  const { rev: _rev, ...fields } = patch;
  const named = Object.keys(fields).filter((k) => fields[k as keyof typeof fields] !== undefined);
  if (row.source_id !== null && named.some((k) => !(VENDOR_EDITABLE_FIELDS as readonly string[]).includes(k))) {
    throw new HttpError(422, "vendor_owned", "Only effort and notes can change on a synced workout.");
  }
  const start = fields.start ?? row.start_time;
  const end = fields.end ?? row.end_time;
  if (!(Date.parse(end) > Date.parse(start))) throw new HttpError(422, "invalid", "End must be after start.");
  if ((fields.start !== undefined || fields.end !== undefined)
    && Date.parse(end) - Date.parse(start) > MAX_WORKOUT_MINUTES * 60_000) {
    throw new HttpError(422, "invalid", "Workout length must be 1,440 minutes or less.");
  }
  const update: Record<string, unknown> = { rev: row.rev + 1, updated_at: new Date().toISOString() };
  if (fields.modality !== undefined) update.modality = fields.modality;
  if (fields.title !== undefined) update.title = fields.title;
  if (fields.start !== undefined) update.start_time = fields.start;
  if (fields.end !== undefined) update.end_time = fields.end;
  if (fields.activeKcal !== undefined) update.active_kcal = fields.activeKcal;
  if (fields.rpe !== undefined) update.rpe = fields.rpe;
  if (fields.notes !== undefined) update.notes = fields.notes;
  const { data, error } = await client.from("health_workouts").update(update)
    .eq("user_id", userId).eq("id", id).eq("rev", row.rev).is("deleted_at", null)
    .select(WORKOUT_COLUMNS).maybeSingle();
  if (error) failed("health_workouts update", error);
  if (!data) throw new HttpError(409, "stale", "This workout changed. Refresh and try again.");
  return toWorkout(data as unknown as WorkoutRow);
}

export async function deleteWorkout(client: SupabaseClient, userId: string, id: string, rev: number | null):
    Promise<void> {
  const row = await liveWorkout(client, userId, id);
  if (rev !== null && row.rev !== rev) throw new HttpError(409, "stale", "This workout changed. Refresh and try again.");
  const now = new Date().toISOString();
  const { data, error } = await client.from("health_workouts")
    .update({ deleted_at: now, updated_at: now, rev: row.rev + 1 })
    .eq("user_id", userId).eq("id", id).eq("rev", row.rev).is("deleted_at", null).select("id");
  if (error) failed("health_workouts delete", error);
  if (!data || data.length === 0) throw new HttpError(409, "stale", "This workout changed. Refresh and try again.");
}

/** Hand-logged nights filed under the local date each BEGAN, the rule every sleep source uses. */
export async function listManualSleep(client: SupabaseClient, userId: string, from: string, to: string):
    Promise<ManualSleep[]> {
  const { data, error } = await client.from("manual_sleep_logs").select(SLEEP_COLUMNS)
    .eq("user_id", userId).is("deleted_at", null).gte("local_date", from).lte("local_date", to)
    .order("local_date", { ascending: false }).limit(200);
  if (error) failed("manual_sleep_logs read", error);
  return ((data ?? []) as SleepRow[]).map(toSleep);
}

/** Idempotent on `requestId`: a retried save returns the row the first one wrote. */
export async function createManualSleep(client: SupabaseClient, userId: string, input: SleepCreate):
    Promise<ManualSleep> {
  const minutes = Math.round((Date.parse(input.end) - Date.parse(input.start)) / 60_000);
  const { data, error } = await client.from("manual_sleep_logs").insert({
    user_id: userId, local_date: localDateOf(input.start, input.tz), start_time: input.start,
    end_time: input.end, duration_minutes: minutes, quality: input.quality ?? null,
    notes: input.notes ?? null, request_id: input.requestId,
  }).select(SLEEP_COLUMNS).single();
  if (error?.code === "23505") {
    const again = await client.from("manual_sleep_logs").select(SLEEP_COLUMNS)
      .eq("user_id", userId).eq("request_id", input.requestId).maybeSingle();
    if (again.error || !again.data) failed("manual_sleep_logs replay", again.error ?? { message: "no row" });
    refuseReusedId(again.data as SleepRow, input, true);
    return toSleep(again.data as SleepRow);
  }
  if (error) failed("manual_sleep_logs insert", error);
  return toSleep(data as SleepRow);
}
