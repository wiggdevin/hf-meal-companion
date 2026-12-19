import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { NAME_KEY_MAX, normalizedNameKey } from "@/lib/shopping/name-key";

export type AisleOverride = { nameKey: string; section: Aisle };
const nameKey = z.string().min(1).max(NAME_KEY_MAX).refine((k) => normalizedNameKey(k) === k, "name key is not normalized");
export const PutOverride = z.strictObject({ nameKey, section: z.enum(AISLES.map((r) => r.id) as [Aisle, ...Aisle[]]) });
export const DeleteOverride = z.strictObject({ nameKey });

const unavailable = (cause: unknown): never => {
  throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", { cause });
};

export async function listOverrides(client: SupabaseClient, userId: string): Promise<AisleOverride[]> {
  try {
    const rows = await fetchAllRows<{ name_key: string; section: Aisle }>((from, to) =>
      client.from("user_aisle_overrides").select("name_key,section").eq("user_id", userId).order("name_key").range(from, to));
    return rows.map((r) => ({ nameKey: r.name_key, section: r.section }));
  } catch (error) { return unavailable(error); }
}

export async function putOverride(client: SupabaseClient, userId: string, override: AisleOverride): Promise<AisleOverride> {
  const { error } = await client.from("user_aisle_overrides").upsert(
    { user_id: userId, name_key: override.nameKey, section: override.section, updated_at: new Date().toISOString() },
    { onConflict: "user_id,name_key" },
  );
  if (error) return unavailable(error);
  return override;
}

export async function deleteOverride(client: SupabaseClient, userId: string, key: string): Promise<void> {
  const { error } = await client.from("user_aisle_overrides").delete().eq("user_id", userId).eq("name_key", key);
  if (error) unavailable(error);
}
