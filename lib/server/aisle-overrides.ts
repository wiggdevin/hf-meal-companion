/**
 * Section overrides (Phase 20 1a, spec D9): the section a person moved a shopping line to, by its
 * normalized full name. Owner-only RLS for every operation, so the session client reads and writes.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { NAME_KEY_MAX, normalizedNameKey } from "@/lib/shopping/name-key";

export type AisleOverride = { nameKey: string; section: Aisle };

const SECTION_IDS = AISLES.map((row) => row.id) as [Aisle, ...Aisle[]];
/** A key the phone built with `normalizedNameKey`; one that is not already normalized is refused. */
const nameKey = z.string().min(1).max(NAME_KEY_MAX)
  .refine((key) => normalizedNameKey(key) === key, "name key is not normalized");
export const PutOverride = z.strictObject({ nameKey, section: z.enum(SECTION_IDS) });
export const DeleteOverride = z.strictObject({ nameKey });

function unavailable(error: unknown): never {
  throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.",
    { cause: error });
}

export async function listOverrides(client: SupabaseClient, userId: string): Promise<AisleOverride[]> {
  try {
    const rows = await fetchAllRows<{ name_key: string; section: Aisle }>((from, to) =>
      client.from("user_aisle_overrides").select("name_key,section").eq("user_id", userId)
        .order("name_key").range(from, to));
    return rows.map((row) => ({ nameKey: row.name_key, section: row.section }));
  } catch (error) { return unavailable(error); }
}

export async function putOverride(client: SupabaseClient, userId: string,
  override: AisleOverride): Promise<AisleOverride> {
  const { error } = await client.from("user_aisle_overrides").upsert({
    user_id: userId, name_key: override.nameKey, section: override.section,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,name_key" });
  if (error) return unavailable(error);
  return override;
}

export async function deleteOverride(client: SupabaseClient, userId: string, key: string): Promise<void> {
  const { error } = await client.from("user_aisle_overrides").delete()
    .eq("user_id", userId).eq("name_key", key);
  if (error) unavailable(error);
}
