import type { SupabaseClient } from "@supabase/supabase-js";
import { pilotSrLegacySource } from "@/lib/recipe-catalog/pilot-sr-legacy";

export type PilotCatalogIdentity = { catalogFoodId: number; revisionId: number };

/** Resolve reviewed pilot ingredients via immutable USDA source keys, never description alone. */
export async function resolvePilotCatalogRevisions(
  client: SupabaseClient, foodDbIds: readonly string[],
): Promise<Map<string, PilotCatalogIdentity>> {
  const bySourceId = new Map<string, { foodDbId: string; description: string }>();
  for (const foodDbId of new Set(foodDbIds)) {
    const source = pilotSrLegacySource(foodDbId);
    if (source) bySourceId.set(source.sourceId, { foodDbId, description: source.description });
  }
  const result = new Map<string, PilotCatalogIdentity>();
  if (!bySourceId.size) return result;
  const catalog = await client.from("catalog_foods").select("id,source_id")
    .eq("source", "fdc_sr_legacy").in("source_id", [...bySourceId.keys()]);
  if (catalog.error) throw new Error(`Pilot catalog identity lookup failed: ${catalog.error.message}`);
  const byCatalogId = new Map<number, { foodDbId: string; description: string }>();
  for (const row of catalog.data ?? []) {
    const entry = bySourceId.get(row.source_id);
    if (!entry) continue;
    if (byCatalogId.has(row.id)) throw new Error("Duplicate pilot catalog identity");
    byCatalogId.set(row.id, entry);
  }
  if (!byCatalogId.size) return result;
  const revisions = await client.from("catalog_food_revisions")
    .select("id,catalog_food_id,description").eq("is_active", true).in("catalog_food_id", [...byCatalogId.keys()]);
  if (revisions.error) throw new Error(`Pilot active revision lookup failed: ${revisions.error.message}`);
  for (const row of revisions.data ?? []) {
    const entry = byCatalogId.get(row.catalog_food_id);
    if (!entry) continue;
    if (row.description !== entry.description) {
      throw new Error(`Pilot catalog description differs from reviewed USDA row for ${entry.foodDbId}`);
    }
    if (result.has(entry.foodDbId)) throw new Error("Duplicate active pilot revision");
    result.set(entry.foodDbId, { catalogFoodId: row.catalog_food_id, revisionId: row.id });
  }
  return result;
}
