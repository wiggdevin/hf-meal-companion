/** Active target revision helpers for proposal tests (W20270110100000). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { activeProfile } from "@/lib/server/targets";
export const proposalBase = async (client: SupabaseClient, userId: string): Promise<string | null> =>
  (await activeProfile(client, userId, (await accountDay(client, userId, { purpose: "test proposal base" })).date))?.id ?? null;
export async function seedRevision(admin: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await admin.from("target_profiles").insert({
    user_id: userId, effective_from: "2026-09-01", kcal_train: 2200, kcal_rest: 1750, authored_by: "user",
    mode: "grams", protein_g: 135, fat_g: 85, carb_g: 200, protein_g_min: 135,
  }).select("id").single();
  if (error || !data) throw error ?? new Error("could not seed a revision");
  return (data as { id: string }).id;
}
