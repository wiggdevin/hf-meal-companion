/** What a person deletes for good on Train. Their own client may not delete from these tables, so this takes the server's, and names the owner in every query. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { ok } from "@/lib/server/training-shared";

const UNAVAILABLE = "This can't be deleted yet.";

/** Only the revision that the person saw. One that is gone already is fine: the first answer can get lost. */
export async function deleteTrainingRoutine(admin: SupabaseClient, userId: string, id: string, rev: number): Promise<void> {
  const own = { user_id: userId, id };
  const gone = ok(await admin.from("training_routines").delete().match(own).eq("rev", rev).select("id"), "training_routines delete", UNAVAILABLE);
  if (gone?.length) return;
  if (ok(await admin.from("training_routines").select("id").match(own).maybeSingle(), "training_routines read", UNAVAILABLE)) {
    throw new HttpError(409, "stale", "This routine changed since it was loaded.");
  }
}

/** Every point goes; the workout itself stays. The shared cards go first, because each holds the outline of the route: when the second step
 *  fails, the route is still in the list to be deleted again. */
export async function deleteWorkoutTrack(admin: SupabaseClient, userId: string, workoutId: string): Promise<void> {
  ok(await admin.schema("social").from("activity_shares").delete().match({ owner_id: userId, source_kind: "track", source_id: workoutId }), "activity_shares delete", UNAVAILABLE);
  ok(await admin.from("workout_tracks").delete().match({ user_id: userId, workout_id: workoutId }), "workout_tracks delete", UNAVAILABLE);
}
