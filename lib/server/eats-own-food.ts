import type { SupabaseClient } from "@supabase/supabase-js";
import type { FoodHit } from "@/lib/coach/executors";
import { getFoodDetail, type FoodSearchHit } from "@/lib/server/catalog";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import { foodNamesFor } from "@/lib/server/day-context";
import { readPrefRefIds } from "@/lib/server/query-helpers";

type CatalogRef = { refId: string; catalogFoodId: number };
const norm = (name: string) => name.trim().toLocaleLowerCase().replace(/\s+/g, " ");
export function eatsOwnFood(
  client: SupabaseClient,
  exactUserFood: (userId: string, name: string, signal?: AbortSignal) => Promise<FoodHit | null>,
) {
  const refs = new Map<string, Promise<Map<string, CatalogRef>>>();
  const readCatalogRefs = async (userId: string) => {
    const ids = await readPrefRefIds(client, userId, "eats");
    if (ids.length === 0) return new Map<string, CatalogRef>();
    const rows = await client.from("food_refs").select("id, catalog_food_id").in("id", ids).eq("kind", "catalog");
    if (rows.error) throw rows.error;
    const catalog = ((rows.data ?? []) as { id: string; catalog_food_id: number | null }[])
      .filter((r): r is { id: string; catalog_food_id: number } => r.catalog_food_id !== null);
    const names = await foodNamesFor(client, catalog.map((r) => r.id));
    const byName = new Map<string, CatalogRef>();
    for (const r of catalog) {
      const name = names.get(r.id);
      if (name && !byName.has(norm(name))) byName.set(norm(name), { refId: r.id, catalogFoodId: r.catalog_food_id });
    }
    return byName;
  };
  return async (userId: string, name: string, signal?: AbortSignal): Promise<FoodHit | null> => {
    const own = await exactUserFood(userId, name, signal);
    if (own) return own;
    signal?.throwIfAborted();
    let read = refs.get(userId);
    if (!read) { read = readCatalogRefs(userId); refs.set(userId, read); read.catch(() => refs.delete(userId)); }
    const ref = (await read.catch((error: unknown) => { if (signal?.aborted) throw error; return new Map<string, CatalogRef>(); })).get(norm(name));
    if (!ref) return null;
    signal?.throwIfAborted();
    const detail = await getFoodDetail(client, ref.catalogFoodId, userId).catch(() => null);
    return detail ? mapCatalogFoodHit(detail as unknown as FoodSearchHit, detail, ref.refId) : null;
  };
}
