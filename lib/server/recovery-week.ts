import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { combineNights } from "@/lib/health/combine-nights";
import { snapshotSchema, type Night } from "@/lib/health-week/schema";
import { nightReach } from "@/lib/health/night";
import { withRecovery } from "@/lib/health/recovery-days";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { healthIngestEnabled } from "@/lib/capabilities";
import { mergedDays } from "./health-daily";
import { listManualSleep } from "./workouts";

// The snapshot owns reviewed imports. Read only its measurements, so clearing
// or correcting an import works everywhere without copying a health record.
export async function readSavedNights(client: SupabaseClient, userId: string): Promise<Night[]> {
  const { data, error } = await client.from("health_routines")
    .select("nights:snapshot->nights").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Couldn't read saved mornings");
  return snapshotSchema.shape.nights.parse(data?.nights ?? []);
}

/** The caller supplies the authenticated account and its local date and zone. */
export async function readRecoveryWeek(client: SupabaseClient, userId: string, today: string, tz: string, nights?: Night[]) {
  const from = addDays(today, -28);
  const reach = nightReach(addDays(from, -1), addDays(today, -1));
  const enabled = healthIngestEnabled();
  const [days, typed, saved] = await Promise.all([
    enabled ? mergedDays(client, userId, reach.from, reach.to) : [],
    enabled ? listManualSleep(client, userId, reach.from, reach.to) : [],
    nights ?? readSavedNights(client, userId),
  ]);
  return recoveryWeek(combineNights(withRecovery(days, tz, typed), saved), today);
}
