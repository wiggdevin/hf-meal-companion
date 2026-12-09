/**
 * The revision a test proposal is built on: the one in force on the account's day, which the
 * weekly job records as `base_target_profile_id` (migration 20270110100000). The approval refuses a
 * proposal whose base is no longer the revision in force. Null when the account has no revision.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { activeProfile } from "@/lib/server/targets";

export async function proposalBase(client: SupabaseClient, userId: string): Promise<string | null> {
  const day = await accountDay(client, userId, { purpose: "test proposal base" });
  return (await activeProfile(client, userId, day.date))?.id ?? null;
}

/** A plain revision in force since 2026-09-01: the weekly job proposes only on a revision in force. */
export async function seedRevision(admin: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await admin.from("target_profiles").insert({ user_id: userId,
    effective_from: "2026-09-01", kcal_train: 2200, kcal_rest: 1750, authored_by: "user",
    mode: "grams", protein_g: 135, fat_g: 85, carb_g: 200, protein_g_min: 135 }).select("id").single();
  if (error || !data) throw error ?? new Error("could not seed a revision");
  return (data as { id: string }).id;
}
