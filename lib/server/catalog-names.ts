import type { SupabaseClient } from "@supabase/supabase-js";
import { SAME_NAME_CAP, baseFoodName, sameBaseName } from "@/lib/foods/base-name";
import { mintCatalogFoodRef } from "@/lib/server/query-helpers";

if (typeof window !== "undefined") {
  throw new Error("lib/server/catalog-names.ts is server-only and must never reach the browser.");
}

export type NamedRevision = { catalog_food_id: number; description: string };

export const sameBaseNameFoodIds = (rows: NamedRevision[], name: string): number[] =>
  [...new Set(rows.filter((r) => sameBaseName(name, r.description)).map((r) => r.catalog_food_id))].sort((a, b) => a - b);

export const likeEscape = (base: string): string | null =>
  base.includes("*") ? null : base.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Returns all matching catalog refs or [] if widening cannot be completed honestly. */
export async function sameNameRefIds(
  client: SupabaseClient, admin: SupabaseClient, userId: string, name: string,
): Promise<string[]> {
  const base = baseFoodName(name);
  const pattern = base.length === 0 ? null : likeEscape(base);
  if (pattern === null) return [];
  const read = (like: string) => client.from("catalog_food_revisions")
    .select("catalog_food_id, description").eq("is_active", true).ilike("description", like)
    .order("catalog_food_id", { ascending: true }).limit(SAME_NAME_CAP + 1);
  const [bare, qualified] = await Promise.all([read(pattern), read(`${pattern},%`)]);
  if (bare.error || qualified.error) {
    console.error("same-name revision lookup for an avoid mark failed", { error: bare.error ?? qualified.error });
    return [];
  }
  const foodIds = sameBaseNameFoodIds([...(bare.data ?? []), ...(qualified.data ?? [])] as NamedRevision[], name);
  if (foodIds.length > SAME_NAME_CAP) return [];
  const refs = await Promise.all(foodIds.map(async (catalogFoodId) => {
    const { data, error } = await mintCatalogFoodRef(admin, userId, catalogFoodId);
    if (error) console.error("minting a food_ref for a same-name mark failed", { error });
    return data;
  }));
  return refs.every((id) => id !== null) ? refs as string[] : [];
}
