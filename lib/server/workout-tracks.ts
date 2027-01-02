/** Private workout route tracks (`workout_tracks`, caller RLS + explicit user_id). Coordinates never enter summaries, errors, or logs. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { isMissingSchema, logUnreadable } from "@/lib/server/training-shared";
import { parseUuid } from "@/lib/server/validate";
import { trackSchema, type Track, type TrackSummary, trackSummary } from "@/lib/training/track";

const TABLE = "workout_tracks", MAX_RECENT_TRACKS = 30, READ_COLS = "workout_id, track, health_workouts!inner(id)";
type StoredTrackRow = { workout_id: string; track: unknown };
type SaveRpcRow = { saved_workout_id: unknown; saved_track: unknown };
const RPC_CONFLICTS: Record<string, string> = {
  workout_deleted: "This workout was deleted and cannot be restored.",
  track_conflict: "A different track is already saved for this activity.",
  workout_conflict: "Another workout is already saved for this recording.",
  workout_ambiguous: "More than one Apple Health workout matches this activity.",
  workout_mismatch: "This track does not match the existing Apple Health workout.",
  healthkit_source_missing: "Connect an active Apple Health source before saving this track.",
  healthkit_source_ambiguous: "More than one active Apple Health source is connected.",
};
const cleanId = (value: string, what: string) => parseUuid(value, what).toLowerCase();
/** Maps DB/RPC errors without echoing coordinates or track payloads. */
function handleDbError(what: string, error: { code?: string; message?: string }): never {
  const code = error.code ?? "", message = error.message ?? "";
  if (isMissingSchema(code, true)) throw new HttpError(503, "unavailable", "Private tracks are not available yet.");
  if (code === "P0001" && Object.prototype.hasOwnProperty.call(RPC_CONFLICTS, message)) throw new HttpError(409, message, RPC_CONFLICTS[message]);
  if (code === "23505") throw new HttpError(409, "track_conflict", "A track is already saved for this activity.");
  if (code === "42501") throw message === "not_authenticated" ? new HttpError(401, "unauthorized", "Sign in to continue.") : new HttpError(403, "forbidden", "You cannot access this track.");
  if (code === "22023" || code === "22P02" || code === "22007") throw new HttpError(400, "bad_request", "Track does not match the expected shape.");
  throw new Error(`${what}: database error (${code || "unknown"})`);
}
const q = <T,>(res: { data: T; error: { code?: string; message?: string } | null }, what: string): T => { if (res.error) handleDbError(what, res.error); return res.data; };
function fromStoredTrack(workoutId: unknown, raw: unknown): Track {
  const parsed = trackSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  logUnreadable(TABLE, "workoutId", workoutId, parsed.error.issues);
  throw new HttpError(409, "track_unreadable", "A saved track could not be read.");
}
/** The route of a recording was deleted and its workout stayed: saved again, it goes back to that one, unless that has other times by now. */
async function putBack(client: SupabaseClient, userId: string, track: Track): Promise<TrackSummary | null> {
  const workout = q(await client.from("health_workouts").select("id").eq("user_id", userId).eq("request_id", `workout-track:${track.id}`)
    .eq("start_time", track.start).eq("end_time", track.end).is("deleted_at", null).maybeSingle(), "workout_tracks put back");
  if (!workout) return null;
  q(await client.from(TABLE).insert({ user_id: userId, workout_id: workout.id, source: track.source, id: track.id, start_time: track.start, track }), "workout_tracks put back");
  return trackSummary(track, cleanId(workout.id, "workoutId"));
}
export async function saveWorkoutTrack(client: SupabaseClient, userId: string, track: Track): Promise<TrackSummary> {
  const parsed = trackSchema.safeParse(track);
  if (!parsed.success) throw new HttpError(400, "bad_request", "Track does not match the expected shape.");
  const clean = parsed.data, uid = cleanId(userId, "userId");
  const saved = await client.rpc("save_workout_track", {
    p_user_id: uid, p_source: clean.source, p_track_id: clean.id, p_sport: clean.sport,
    p_start_time: clean.start, p_end_time: clean.end, p_tz: clean.tz, p_distance_m: trackSummary(clean, clean.id).distanceM, p_track: clean,
  });
  const back = saved.error?.message === "workout_conflict" && clean.source === "recorder" ? await putBack(client, uid, clean) : null;
  if (back) return back;
  const data = q(saved, "workout_tracks save");
  const row = (Array.isArray(data) ? data[0] : data) as SaveRpcRow | null | undefined;
  if (!row || typeof row.saved_workout_id !== "string") throw new Error("workout_tracks save: missing result");
  const workoutId = cleanId(row.saved_workout_id, "workoutId");
  return trackSummary(fromStoredTrack(workoutId, row.saved_track), workoutId);
}
export async function listWorkoutTracks(client: SupabaseClient, userId: string): Promise<TrackSummary[]> {
  const cleanUserId = cleanId(userId, "userId");
  const rows = (q(await client.from(TABLE).select(READ_COLS).eq("user_id", cleanUserId)
    .eq("health_workouts.user_id", cleanUserId).is("health_workouts.deleted_at", null)
    .order("start_time", { ascending: false }).order("created_at", { ascending: false })
    .order("workout_id", { ascending: false }).limit(MAX_RECENT_TRACKS), "workout_tracks list") ?? []) as unknown as StoredTrackRow[];
  return rows.map((row) => { const id = cleanId(row.workout_id, "workoutId"); return trackSummary(fromStoredTrack(id, row.track), id); });
}
export async function readWorkoutTrack(client: SupabaseClient, userId: string, workoutId: string): Promise<Track> {
  const cleanUserId = cleanId(userId, "userId");
  const data = q(await client.from(TABLE).select(READ_COLS).eq("user_id", cleanUserId)
    .eq("workout_id", cleanId(workoutId, "workoutId")).eq("health_workouts.user_id", cleanUserId).is("health_workouts.deleted_at", null).maybeSingle(), "workout_tracks read");
  if (!data) throw new HttpError(404, "not_found", "Track not found.");
  const row = data as unknown as StoredTrackRow;
  return fromStoredTrack(row.workout_id, row.track);
}
