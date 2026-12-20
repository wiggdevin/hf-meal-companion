import type { SupabaseClient } from "@supabase/supabase-js";
import { withSignal } from "@/lib/server/coach-helpers";
import { localDateIn } from "@/lib/server/jobs";

export type LogEntryExistsPort = (client: SupabaseClient, userId: string, date: string, signal?: AbortSignal) => Promise<boolean>;

export const liveLogEntryExists: LogEntryExistsPort = async (client, userId, date, signal) => {
  const { data, error } = await withSignal(client.from("log_entries").select("id")
    .eq("user_id", userId).eq("local_date", date).is("deleted_at", null).limit(1), signal);
  if (error) throw error;
  return (data?.length ?? 0) > 0;
};

/** Never prompts to log on a future day. */
export async function hasUnloggedMeal(
  client: SupabaseClient, userId: string, clock: { now: string; tz: string; date: string },
  entryExists: LogEntryExistsPort = liveLogEntryExists, signal?: AbortSignal,
): Promise<boolean> {
  try {
    if (clock.date > localDateIn(clock.tz, new Date(clock.now)) || signal?.aborted) return false;
    return !(await entryExists(client, userId, clock.date, signal));
  } catch { if (!signal?.aborted) console.warn("coach log entry read failed", { userId }); return false; }
}
