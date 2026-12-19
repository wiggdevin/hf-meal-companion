import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, accountDay, readAccountZone } from "@/lib/server/account-day";

export async function resolveCareDay(
  client: SupabaseClient, userId: string, purpose: string, clientDay: unknown,
): Promise<{ date: string; zone: string }> {
  const day = await accountDay(client, userId, { purpose, clientDay });
  const zone = day.zone ?? await readAccountZone(client, userId) ?? ACCOUNT_DAY_LAST_RESORT_ZONE;
  return { date: day.date, zone };
}
