// Mints account catalog food_refs and active revision ids for `universe:<id>` pool items; never throws.
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbFood } from "@/lib/food-db";
import { universeIdOf } from "@/lib/foods/universe/food";

export type UniverseRef = { foodRefId: string; catalogFoodRevisionId: number };
export const UNIVERSE_REF_LIMIT = 60;

export async function universeFoodRefs(
  admin: SupabaseClient, userId: string, poolIds: readonly string[],
): Promise<Record<string, UniverseRef>> {
  const bySource = new Map<string, string>();
  for (const poolId of new Set(poolIds)) {
    const fdcId = dbFood(universeIdOf(poolId) ?? "")?.fdcId;
    if (fdcId !== undefined && Number.isInteger(fdcId) && fdcId > 0) bySource.set(String(fdcId), poolId);
    if (bySource.size >= UNIVERSE_REF_LIMIT) break;
  }
  if (bySource.size === 0) return {};
  try {
    const cat = await admin.from("catalog_foods").select("id,source_id").eq("source", "fdc_sr_legacy").in("source_id", [...bySource.keys()]);
    if (cat.error) throw cat.error;
    const poolIdOf = new Map(((cat.data ?? []) as { id: number; source_id: string }[])
      .flatMap((r) => { const p = bySource.get(r.source_id); return p ? [[r.id, p] as const] : []; }));
    if (poolIdOf.size === 0) return {};
    const rev = await admin.from("catalog_food_revisions").select("id,catalog_food_id").eq("is_active", true).in("catalog_food_id", [...poolIdOf.keys()]);
    if (rev.error) throw rev.error;
    const active = new Map(((rev.data ?? []) as { id: number; catalog_food_id: number }[]).map((r) => [r.catalog_food_id, r.id]));
    const minted = await Promise.all([...poolIdOf.entries()].map(async ([catalogFoodId, poolId]) => {
      const revisionId = active.get(catalogFoodId);
      if (revisionId === undefined) return null;
      const { data, error } = await admin.rpc("get_or_create_food_ref", {
        p_user_id: userId, p_kind: "catalog", p_catalog_food_id: catalogFoodId, p_user_food_id: null,
      });
      return error || typeof data !== "string" ? null : [poolId, { foodRefId: data, catalogFoodRevisionId: revisionId }] as const;
    }));
    return Object.fromEntries(minted.filter((row): row is NonNullable<typeof row> => row !== null));
  } catch (error) {
    console.warn("[universe-refs] lookup failed; universe rows stay unresolved",
      { code: (error as { code?: string } | null)?.code ?? "unknown", requested: bySource.size });
    return {};
  }
}
