/**
 * Private route tracks for the local development prototype.
 *
 * Stored in `prototype_tracks` (local-only SQL: `scripts/readiness/craft-tracks.sql`). Every read
 * and write runs through the caller's authenticated RLS client with explicit `user_id` filters —
 * never the admin client. Soft-deleted workouts are never revived or shown, and coordinates never
 * appear in list responses, errors, or logs.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { parseUuid } from "@/lib/server/validate";
import { trackSchema, type Track, type TrackSummary, trackSummary } from "@/lib/training/track";

const TABLE = "prototype_tracks";
const MAX_RECENT_TRACKS = 30;
const READ_COLUMNS = "workout_id, track, health_workouts!inner(id)";

type StoredTrackRow = {
  workout_id: string;
  track: unknown;
};

type SaveRpcRow = {
  saved_workout_id: unknown;
  saved_track: unknown;
};

const RPC_CONFLICTS: Record<string, { code: string; message: string }> = {
  workout_deleted: {
    code: "workout_deleted",
    message: "This workout was deleted and cannot be restored.",
  },
  track_conflict: {
    code: "track_conflict",
    message: "A different track is already saved for this activity.",
  },
  workout_conflict: {
    code: "workout_conflict",
    message: "Another workout is already saved for this recording.",
  },
  workout_ambiguous: {
    code: "workout_ambiguous",
    message: "More than one Apple Health workout matches this activity.",
  },
  workout_mismatch: {
    code: "workout_mismatch",
    message: "This track does not match the existing Apple Health workout.",
  },
  healthkit_source_missing: {
    code: "healthkit_source_missing",
    message: "Connect an active Apple Health source before saving this track.",
  },
  healthkit_source_ambiguous: {
    code: "healthkit_source_ambiguous",
    message: "More than one active Apple Health source is connected.",
  },
};

/** Maps DB/RPC errors without ever echoing coordinates or track payloads. */
function handleDbError(what: string, error: { code?: string; message?: string }): never {
  const code = error.code ?? "";
  const message = error.message ?? "";

  if (code === "42P01" || code === "PGRST205" || code === "42883" || code === "PGRST202") {
    throw new HttpError(503, "unavailable", "Private tracks are not available yet.");
  }
  if (code === "P0001" && Object.prototype.hasOwnProperty.call(RPC_CONFLICTS, message)) {
    const conflict = RPC_CONFLICTS[message];
    throw new HttpError(409, conflict.code, conflict.message);
  }
  if (code === "23505") {
    throw new HttpError(409, "track_conflict", "A track is already saved for this activity.");
  }
  if (code === "42501") {
    if (message === "not_authenticated") {
      throw new HttpError(401, "unauthorized", "Sign in to continue.");
    }
    throw new HttpError(403, "forbidden", "You cannot access this track.");
  }
  if (code === "22023" || code === "22P02" || code === "22007") {
    throw new HttpError(400, "bad_request", "Track does not match the expected shape.");
  }

  throw new Error(`${what}: database error (${code || "unknown"})`);
}

function fromStoredTrack(workoutId: unknown, raw: unknown): Track {
  const parsed = trackSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  console.error(
    "prototype_tracks row unreadable:",
    JSON.stringify({
      workoutId: typeof workoutId === "string" ? workoutId : null,
      at: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
    }),
  );
  throw new HttpError(409, "track_unreadable", "A saved track could not be read.");
}

/**
 * Atomically saves a private track and creates or attaches its `health_workouts` row.
 * Returns only the coordinate-free `TrackSummary`.
 */
export async function savePrototypeTrack(
  client: SupabaseClient,
  userId: string,
  track: Track,
): Promise<TrackSummary> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const parsed = trackSchema.safeParse(track);
  if (!parsed.success) {
    throw new HttpError(400, "bad_request", "Track does not match the expected shape.");
  }
  const clean = parsed.data;
  const { distanceM } = trackSummary(clean, clean.id);

  const { data, error } = await client.rpc("save_prototype_track", {
    p_user_id: cleanUserId,
    p_source: clean.source,
    p_track_id: clean.id,
    p_sport: clean.sport,
    p_start_time: clean.start,
    p_end_time: clean.end,
    p_tz: clean.tz,
    p_distance_m: distanceM,
    p_track: clean,
  });

  if (error) handleDbError("prototype_tracks save", error);

  const row = (Array.isArray(data) ? data[0] : data) as SaveRpcRow | null | undefined;
  if (!row || typeof row.saved_workout_id !== "string") {
    throw new Error("prototype_tracks save: missing result");
  }
  const workoutId = parseUuid(row.saved_workout_id, "workoutId").toLowerCase();
  const storedTrack = fromStoredTrack(workoutId, row.saved_track);
  return trackSummary(storedTrack, workoutId);
}

/**
 * Lists the newest 30 live (non-deleted) tracks for `userId` as coordinate-free summaries.
 */
export async function listPrototypeTracks(
  client: SupabaseClient,
  userId: string,
): Promise<TrackSummary[]> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const { data, error } = await client
    .from(TABLE)
    .select(READ_COLUMNS)
    .eq("user_id", cleanUserId)
    .eq("health_workouts.user_id", cleanUserId)
    .is("health_workouts.deleted_at", null)
    .order("start_time", { ascending: false })
    .order("created_at", { ascending: false })
    .order("workout_id", { ascending: false })
    .limit(MAX_RECENT_TRACKS);

  if (error) handleDbError("prototype_tracks list", error);

  const rows = (data ?? []) as unknown as StoredTrackRow[];
  return rows.map((row) => {
    const workoutId = parseUuid(row.workout_id, "workoutId").toLowerCase();
    return trackSummary(fromStoredTrack(workoutId, row.track), workoutId);
  });
}

/**
 * Reads one live private track by `workoutId` for `userId`. Throws 404 when missing,
 * soft-deleted, or owned by another account.
 */
export async function readPrototypeTrack(
  client: SupabaseClient,
  userId: string,
  workoutId: string,
): Promise<Track> {
  const cleanUserId = parseUuid(userId, "userId").toLowerCase();
  const cleanWorkoutId = parseUuid(workoutId, "workoutId").toLowerCase();
  const { data, error } = await client
    .from(TABLE)
    .select(READ_COLUMNS)
    .eq("user_id", cleanUserId)
    .eq("workout_id", cleanWorkoutId)
    .eq("health_workouts.user_id", cleanUserId)
    .is("health_workouts.deleted_at", null)
    .maybeSingle();

  if (error) handleDbError("prototype_tracks read", error);
  if (!data) throw new HttpError(404, "not_found", "Track not found.");

  const row = data as unknown as StoredTrackRow;
  return fromStoredTrack(row.workout_id, row.track);
}
