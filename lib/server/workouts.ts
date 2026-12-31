/** Workouts and manual sleep store (caller RLS + explicit user_id; soft deletes via `deleted_at`). */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkoutModality } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { MAX_WORKOUT_MINUTES, VENDOR_EDITABLE_FIELDS, withoutManualCopies, type ManualSleep, type SleepCreate, type SleepPatch, type Workout, type WorkoutCreate, type WorkoutPatch } from "@/lib/health/workouts";
import { addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { failDb, finiteNum, isMissingSchema, ok, toIso } from "@/lib/server/training-shared";

export const MAX_RANGE_DAYS = 92;
const HALF_DAY_MS = 12 * 3_600_000;
const UNAVAILABLE = "Workouts are not available yet.", TRAINING_REQ_PREFIX = "training:";
const WORKOUT_COLS = "id, source_id, request_id, modality, title, start_time, end_time, tz, active_kcal, distance_m, avg_hr_bpm, rpe, notes, rev, vendor_workout_id, created_at, health_sources(kind)";
const SLEEP_COLS = "id, local_date, start_time, end_time, duration_minutes, quality, notes, rev, updated_at";
const PATCH_COLS = { modality: "modality", title: "title", start: "start_time", end: "end_time", activeKcal: "active_kcal", rpe: "rpe", notes: "notes" } as const;
type WorkoutRow = {
  id: string; source_id: string | null; request_id?: string | null; modality: string; title: string | null;
  start_time: string; end_time: string; tz: string; active_kcal: number | string | null; distance_m: number | string | null;
  avg_hr_bpm: number | string | null; rpe: number | null; notes: string | null; rev: number; health_sources: { kind: string } | null;
  vendor_workout_id?: string | null; created_at?: string; copyIds?: string[];
};
type LinkRow = { session_id: string; workout_id: string; status: "linked" | "unlinked" };
type SleepRow = { id: string; local_date: string; start_time: string; end_time: string; duration_minutes: number; quality: number | null; notes: string | null; rev: number; updated_at: string; deleted_at?: string | null };
const q = <T,>(res: { data: T; error: { code?: string; message?: string } | null }, what: string) => ok(res, what, UNAVAILABLE);
const fail = (what: string, error: { code?: string; message: string }): never => failDb(what, error, UNAVAILABLE);
const stale = (what = "workout") => new HttpError(409, "stale", `This ${what} changed. Refresh and try again.`);
const chunksOf = <T,>(items: T[], size = 150) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
const sessionIdOf = (r: Pick<WorkoutRow, "source_id" | "request_id">) =>
  r.source_id === null && typeof r.request_id === "string" && r.request_id.startsWith(TRAINING_REQ_PREFIX) ? r.request_id.slice(TRAINING_REQ_PREFIX.length) : null;
const isLinkRow = (r: unknown): r is LinkRow => typeof r === "object" && r !== null
  && typeof (r as Record<string, unknown>).session_id === "string" && typeof (r as Record<string, unknown>).workout_id === "string"
  && ((r as Record<string, unknown>).status === "linked" || (r as Record<string, unknown>).status === "unlinked");
const toWorkout = (r: WorkoutRow, sessionId?: string | null): Workout => ({
  id: r.id, modality: r.modality as WorkoutModality, title: r.title, start: toIso(r.start_time), end: toIso(r.end_time), tz: r.tz,
  activeKcal: finiteNum(r.active_kcal), distanceM: finiteNum(r.distance_m), avgHrBpm: finiteNum(r.avg_hr_bpm),
  rpe: r.rpe, notes: r.notes, source: r.source_id === null ? "manual" : r.health_sources?.kind ?? "unknown", rev: r.rev, ...(sessionId ? { sessionId } : {}),
});
const toSleep = (r: SleepRow): ManualSleep => ({
  id: r.id, localDate: String(r.local_date).slice(0, 10), start: toIso(r.start_time), end: toIso(r.end_time),
  minutes: r.duration_minutes, quality: r.quality, notes: r.notes, savedAt: toIso(r.updated_at), rev: r.rev,
});
export function checkRange(from: string, to: string): void {
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!(span >= 0) || span > MAX_RANGE_DAYS) throw new HttpError(400, "bad_request", `from..to must be 0 to ${MAX_RANGE_DAYS} days.`);
}
/** Refuse reusing a request id for a different entry while still at rev 1 (JG-011). */
async function replayByRequestId<R extends { start_time: string; end_time: string; rev: number }>(
  client: SupabaseClient, table: string, cols: string, userId: string, requestId: string, input: { start: string; end: string }, sameKind: (row: R) => boolean,
): Promise<R> {
  const { data, error } = await client.from(table).select(cols).eq("user_id", userId).eq("request_id", requestId).maybeSingle();
  if (error || !data) fail(`${table} replay`, error ?? { message: "no row" });
  const row = data as unknown as R;
  const same = sameKind(row) && Date.parse(row.start_time) === Date.parse(input.start) && Date.parse(row.end_time) === Date.parse(input.end);
  if (row.rev === 1 && !same) throw new HttpError(409, "idempotency_conflict", "This request id was already used for another entry. Use a new one.");
  return row;
}
/** A phone that connects again is a new source and sends its workouts again, so one Apple Health workout can have a row per source.
 *  Its vendor id says so, never similar times. The row with the person's effort or notes counts, else the first stored. */
function oneRowPerWorkout(rows: WorkoutRow[]): WorkoutRow[] {
  const kept = new Map<string, WorkoutRow>(), own = (r: WorkoutRow) => Number(r.rpe !== null || r.notes !== null);
  const age = (r: WorkoutRow) => Date.parse(r.created_at ?? "");
  for (const r of [...rows].sort((a, b) => own(b) - own(a) || age(a) - age(b) || (a.id < b.id ? -1 : 1))) {
    const key = r.vendor_workout_id ?? r.id, first = kept.get(key);
    kept.set(key, first ? { ...first, active_kcal: first.active_kcal ?? r.active_kcal, copyIds: [...(first.copyIds ?? []), r.id] } : r);
  }
  return rows.flatMap((r) => { const k = kept.get(r.vendor_workout_id ?? r.id); return k?.id === r.id ? [k] : []; });
}
async function readImportLinks(client: SupabaseClient, userId: string, rows: WorkoutRow[]): Promise<LinkRow[]> {
  const sessionIds = [...new Set(rows.map(sessionIdOf).filter((id): id is string => id !== null))];
  const importIds = [...new Set(rows.filter((r) => r.source_id !== null).flatMap((r) => [r.id, ...(r.copyIds ?? [])]))];
  const keptId = new Map(rows.flatMap((r) => (r.copyIds ?? []).map((id) => [id, r.id] as const))); // A link to a copy is a link to its workout.
  if (!sessionIds.length && !importIds.length) return [];
  const fetchLinks = (col: "session_id" | "workout_id", ids: string[]) => chunksOf(ids).map((b) =>
    client.from("training_import_links").select("session_id, workout_id, status").eq("user_id", userId).in(col, b));
  const seen = new Map<string, LinkRow>();
  for (const { data, error } of await Promise.all([...fetchLinks("session_id", sessionIds), ...fetchLinks("workout_id", importIds)])) {
    if (error) { if (isMissingSchema(error.code)) return []; fail("training_import_links read", error); }
    for (const item of data ?? []) if (isLinkRow(item)) seen.set(`${item.session_id}:${item.workout_id}`, { ...item, workout_id: keptId.get(item.workout_id) ?? item.workout_id });
  }
  return [...seen.values()];
}
/** One zone can have two names: a browser says Asia/Calcutta where the phone says Asia/Kolkata. */
const zoneName = (tz: string) => new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
/** The rows of a range. A hand-logged copy whose synced session began on the other side of midnight counts with that session, on
 *  its day, and hands it its effort and energy. Rows that name different zones are not matched here (JE-015). */
function settledRange(all: Workout[], inRange: (w: Workout) => boolean): Workout[] {
  const hand = (w: Workout) => w.source === "manual", settled = new Map<string, Workout>();
  const names = new Map([...new Set(all.map((w) => w.tz))].map((tz) => [tz, zoneName(tz)]));
  for (const name of new Set(names.values())) {
    const zone = all.filter((w) => names.get(w.tz) === name);
    // Hand logs of the range that have no synced copy outside it. A pair inside the range stays two rows for the reader to match.
    for (const w of withoutManualCopies(zone.filter((o) => hand(o) === inRange(o)))) if (hand(w)) settled.set(w.id, w);
    // Every other hand log is not listed, so it hands over here.
    for (const w of withoutManualCopies(zone.filter((o) => !hand(o) || !settled.has(o.id)))) if (!hand(w)) settled.set(w.id, w);
  }
  return all.filter(inRange).flatMap((w) => settled.get(w.id) ?? []);
}
/** `sessions` adds the id of the training session behind a workout, from its own row or from the person's link, never from similar times. */
export async function listWorkouts(client: SupabaseClient, userId: string, from: string, to: string, { sessions = false }: { sessions?: boolean } = {}): Promise<Workout[]> {
  const rows = oneRowPerWorkout((q(await client.from("health_workouts").select(WORKOUT_COLS).eq("user_id", userId).is("deleted_at", null)
    .gte("start_time", `${addIsoDays(from, -1)}T00:00:00Z`).lt("start_time", `${addIsoDays(to, 2)}T00:00:00Z`)
    .order("start_time", { ascending: false }).limit(1000), "health_workouts read") ?? []) as unknown as WorkoutRow[]);
  const inRange = (w: Workout) => { const d = localDateOf(w.start, w.tz); return d >= from && d <= to; };
  const links = await readImportLinks(client, userId, rows);
  if (!links.length) return settledRange(rows.map((r) => toWorkout(r, sessions ? sessionIdOf(r) : null)), inRange);
  const liveImports = new Set(rows.filter((r) => r.source_id !== null).map((r) => r.id));
  const manualBySession = new Map<string, Pick<WorkoutRow, "rpe" | "active_kcal">>();
  for (const r of rows) { const sid = sessionIdOf(r); if (sid !== null) manualBySession.set(sid, r); }
  const fetchChunks = async <T,>(ids: string[], col: string, sel: string, what: string): Promise<T[]> => {
    const out: T[] = [];
    for (const b of chunksOf([...new Set(ids)])) {
      const res = q(await client.from("health_workouts").select(sel).eq("user_id", userId).in(col, b).is("deleted_at", null), what);
      out.push(...((res ?? []) as unknown as T[]));
    }
    return out;
  };
  const active = links.filter((l) => l.status === "linked");
  const missingImports = active.map((l) => l.workout_id).filter((id) => !liveImports.has(id));
  for (const r of await fetchChunks<{ id: string; source_id: string | null }>(missingImports, "id", "id, source_id", "health_workouts link check")) {
    if (r.source_id !== null) liveImports.add(r.id);
  }
  const missingManuals = active.filter((l) => liveImports.has(l.workout_id) && !manualBySession.has(l.session_id))
    .map((l) => `${TRAINING_REQ_PREFIX}${l.session_id}`);
  for (const r of await fetchChunks<Pick<WorkoutRow, "request_id" | "source_id" | "rpe" | "active_kcal">>(
    missingManuals, "request_id", "request_id, source_id, rpe, active_kcal", "health_workouts manual fallback",
  )) {
    const sid = sessionIdOf(r); if (sid !== null) manualBySession.set(sid, r);
  }
  const suppressed = new Set<string>(), linkedByWorkout = new Map<string, string>(), unlinkedBySession = new Map<string, string[]>();
  for (const l of links) {
    if (l.status === "linked" && liveImports.has(l.workout_id)) { suppressed.add(l.session_id); linkedByWorkout.set(l.workout_id, l.session_id); }
    else if (l.status === "unlinked") unlinkedBySession.set(l.session_id, [...(unlinkedBySession.get(l.session_id) ?? []), l.workout_id]);
  }
  return settledRange(rows.flatMap((row) => {
    const sid = sessionIdOf(row);
    if (sid !== null && suppressed.has(sid)) return [];
    const workout = toWorkout(row, sessions ? sid ?? linkedByWorkout.get(row.id) : null), manual = row.source_id !== null ? manualBySession.get(linkedByWorkout.get(row.id) ?? "") : undefined;
    if (manual) { workout.rpe = workout.rpe ?? manual.rpe; workout.activeKcal = workout.activeKcal ?? finiteNum(manual.active_kcal); }
    const unlinked = sid !== null ? unlinkedBySession.get(sid) : undefined;
    if (unlinked?.length) workout.unlinkedWorkoutIds = unlinked;
    return [workout];
  }), inRange);
}
export async function createWorkout(client: SupabaseClient, userId: string, input: WorkoutCreate): Promise<Workout> {
  const { data, error } = await client.from("health_workouts").insert({
    user_id: userId, source_id: null, modality: input.modality, title: input.title ?? null, start_time: input.start, end_time: input.end,
    tz: input.tz, active_kcal: input.activeKcal ?? null, distance_m: input.distanceM ?? null, rpe: input.rpe ?? null, notes: input.notes ?? null, ...(input.requestId !== undefined ? { request_id: input.requestId } : {}),
  }).select(WORKOUT_COLS).single();
  if (error?.code === "23505" && input.requestId) {
    const row = await replayByRequestId<WorkoutRow & { deleted_at?: string | null }>(
      client, "health_workouts", `${WORKOUT_COLS}, deleted_at`, userId, input.requestId, input, (r) => r.modality === input.modality,
    );
    return { ...toWorkout(row), ...(row.deleted_at ? { removed: true } : {}) };
  }
  if (error) fail("health_workouts insert", error);
  return toWorkout(data as unknown as WorkoutRow);
}
async function liveWorkout(client: SupabaseClient, userId: string, id: string): Promise<WorkoutRow> {
  const data = q(await client.from("health_workouts").select(WORKOUT_COLS).eq("user_id", userId).eq("id", id).is("deleted_at", null).maybeSingle(), "health_workouts read");
  if (!data) throw new HttpError(404, "not_found", "Workout not found.");
  return data as unknown as WorkoutRow;
}
export async function updateWorkout(client: SupabaseClient, userId: string, id: string, patch: WorkoutPatch): Promise<Workout> {
  const row = await liveWorkout(client, userId, id);
  if (row.rev !== patch.rev) throw stale();
  const { rev: _rev, ...fields } = patch, named = Object.keys(fields).filter((k) => fields[k as keyof typeof fields] !== undefined);
  if (row.source_id !== null && named.some((k) => !(VENDOR_EDITABLE_FIELDS as readonly string[]).includes(k))) {
    throw new HttpError(422, "vendor_owned", "Only effort and notes can change on a synced workout.");
  }
  const start = fields.start ?? row.start_time, end = fields.end ?? row.end_time;
  if (!(Date.parse(end) > Date.parse(start))) throw new HttpError(422, "invalid", "End must be after start.");
  if ((fields.start !== undefined || fields.end !== undefined) && Date.parse(end) - Date.parse(start) > MAX_WORKOUT_MINUTES * 60_000) {
    throw new HttpError(422, "invalid", "Workout length must be 1,440 minutes or less.");
  }
  const update: Record<string, unknown> = { rev: row.rev + 1, updated_at: new Date().toISOString() };
  for (const [k, col] of Object.entries(PATCH_COLS)) if (fields[k as keyof typeof PATCH_COLS] !== undefined) update[col] = fields[k as keyof typeof PATCH_COLS];
  const data = q(await client.from("health_workouts").update(update).eq("user_id", userId).eq("id", id)
    .eq("rev", row.rev).is("deleted_at", null).select(WORKOUT_COLS).maybeSingle(), "health_workouts update");
  if (!data) throw stale();
  return toWorkout(data as unknown as WorkoutRow);
}
export async function deleteWorkout(client: SupabaseClient, userId: string, id: string, rev: number | null): Promise<void> {
  const row = await liveWorkout(client, userId, id);
  if (rev !== null && row.rev !== rev) throw stale();
  const now = new Date().toISOString();
  // Its copies from other sources go first: they are not listed, and one would take this row's place.
  if (row.vendor_workout_id) q(await client.from("health_workouts").update({ deleted_at: now, updated_at: now }).eq("user_id", userId)
    .eq("vendor_workout_id", row.vendor_workout_id).neq("id", id).is("deleted_at", null).select("id"), "health_workouts copies delete");
  const data = q(await client.from("health_workouts").update({ deleted_at: now, updated_at: now, rev: row.rev + 1 })
    .eq("user_id", userId).eq("id", id).eq("rev", row.rev).is("deleted_at", null).select("id"), "health_workouts delete");
  if (!data?.length) throw stale();
}
export const listManualSleep = async (client: SupabaseClient, userId: string, from: string, to: string): Promise<ManualSleep[]> =>
  ((q(await client.from("manual_sleep_logs").select(SLEEP_COLS).eq("user_id", userId).is("deleted_at", null)
    .gte("local_date", from).lte("local_date", to).order("local_date", { ascending: false }).order("created_at", { ascending: false }).limit(200), "manual_sleep_logs read") ?? []) as SleepRow[]).map(toSleep);
export async function createManualSleep(client: SupabaseClient, userId: string, input: SleepCreate): Promise<ManualSleep> {
  const { data, error } = await client.from("manual_sleep_logs").insert({
    user_id: userId, local_date: localDateOf(input.start, input.tz), start_time: input.start, end_time: input.end,
    duration_minutes: Math.round((Date.parse(input.end) - Date.parse(input.start)) / 60_000), quality: input.quality ?? null, notes: input.notes ?? null, request_id: input.requestId,
  }).select(SLEEP_COLS).single();
  if (error?.code === "23505") {
    const row = await replayByRequestId<SleepRow>(client, "manual_sleep_logs", `${SLEEP_COLS}, deleted_at`, userId, input.requestId, input, () => true);
    return { ...toSleep(row), ...(row.deleted_at ? { removed: true } : {}) };
  }
  if (error) fail("manual_sleep_logs insert", error);
  return toSleep(data as SleepRow);
}
async function sleepRow(client: SupabaseClient, userId: string, id: string): Promise<SleepRow> {
  const data = q(await client.from("manual_sleep_logs").select(`${SLEEP_COLS}, deleted_at`).eq("user_id", userId).eq("id", id).maybeSingle(), "manual_sleep_logs read");
  if (!data) throw new HttpError(404, "not_found", "Night not found.");
  return data as unknown as SleepRow;
}
/** Other hours for a typed night: it keeps the time it ended, and stays the one entry of that night. A repeat whose first answer was lost changes nothing. */
export async function updateManualSleep(client: SupabaseClient, userId: string, id: string, { rev, minutes, quality, tz }: SleepPatch): Promise<ManualSleep> {
  const row = await sleepRow(client, userId, id);
  if (row.deleted_at) throw new HttpError(404, "not_found", "Night not found.");
  if (row.duration_minutes === minutes && row.quality === quality) return toSleep(row);
  if (row.rev !== rev) throw stale("night");
  const start = new Date(Date.parse(row.end_time) - minutes * 60_000).toISOString();
  const data = q(await client.from("manual_sleep_logs").update({
    start_time: start, local_date: localDateOf(start, tz), duration_minutes: minutes, quality, rev: row.rev + 1, updated_at: new Date().toISOString(),
  }).eq("user_id", userId).eq("id", id).eq("rev", row.rev).is("deleted_at", null).select(SLEEP_COLS).maybeSingle(), "manual_sleep_logs update");
  if (!data) throw stale("night");
  return toSleep(data as SleepRow);
}
export async function deleteManualSleep(client: SupabaseClient, userId: string, id: string, rev: number | null): Promise<void> {
  const row = await sleepRow(client, userId, id);
  if (row.deleted_at) return;
  if (rev !== null && row.rev !== rev) throw stale("night");
  const now = new Date().toISOString(), [start, end] = [row.start_time, row.end_time].map(Date.parse), at = (ms: number) => new Date(ms).toISOString();
  // Earlier saves of the same hours go first: they are not shown, and one would take this one's place. The night before or after ends 12 h away or more.
  q(await client.from("manual_sleep_logs").update({ deleted_at: now, updated_at: now }).eq("user_id", userId).neq("id", id).is("deleted_at", null)
    .lt("start_time", at(end)).gt("end_time", at(Math.max(start, end - HALF_DAY_MS))).lt("end_time", at(end + HALF_DAY_MS)).select("id"), "manual_sleep_logs copies delete");
  const data = q(await client.from("manual_sleep_logs").update({ deleted_at: now, updated_at: now, rev: row.rev + 1 })
    .eq("user_id", userId).eq("id", id).eq("rev", row.rev).is("deleted_at", null).select("id"), "manual_sleep_logs delete");
  if (!data?.length) throw stale("night");
}
