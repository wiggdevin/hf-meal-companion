/** Single-read lookup of a food ref's active revision id and product identity under RLS. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { browserClient } from "@/lib/supabase/client";

type FoodRefRow = { kind: "catalog" | "user"; catalog_food_id: number | null; user_food_id: string | null };
export type ProductIdentity = { description: string; brand: string | null };
export type CurrentRevision = { revisionId: number; identity: ProductIdentity };

export async function currentRevisionAndIdentityFor(
  foodRefId: string, supabase: SupabaseClient = browserClient(),
): Promise<CurrentRevision | null> {
  const h = accountHandle();
  const { data: refData } = await withAccount(h, () =>
    supabase.from("food_refs").select("kind, catalog_food_id, user_food_id").eq("id", foodRefId).maybeSingle());
  const ref = refData as FoodRefRow | null;
  if (!ref) return null;
  if (ref.kind === "catalog" && ref.catalog_food_id !== null) {
    const { data } = await withAccount(h, () => supabase.from("catalog_food_revisions")
      .select("id, description, brand").eq("catalog_food_id", ref.catalog_food_id).eq("is_active", true).maybeSingle());
    const row = data as { id: number; description: string; brand: string | null } | null;
    return row ? { revisionId: row.id, identity: { description: row.description, brand: row.brand } } : null;
  }
  if (ref.kind === "user" && ref.user_food_id !== null) {
    const { data } = await withAccount(h, () =>
      supabase.from("user_foods").select("rev, name, brand").eq("id", ref.user_food_id).maybeSingle());
    const row = data as { rev: number; name: string; brand: string | null } | null;
    return row ? { revisionId: row.rev, identity: { description: row.name, brand: row.brand } } : null;
  }
  return null;
}
