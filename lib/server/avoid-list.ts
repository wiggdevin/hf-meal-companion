import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { fetchAllChunked, fetchUpTo } from "@/lib/server/paged-read";
import { fetchActiveRevisions, readFoodRefsChunked, readPrefRefIds } from "@/lib/server/query-helpers";

export type AvoidList = { refIds: string[]; names: string[] };
/** The names behind avoided food refs, own foods and active catalog foods only. */
export async function avoidRefNames(client: SupabaseClient, userId: string, refIds: readonly string[]): Promise<string[]> {
  const refs = await readFoodRefsChunked<{ id: string; kind: "catalog" | "user"; catalog_food_id: number | null; user_food_id: string | null }>(
    client, refIds, "id,kind,catalog_food_id,user_food_id");
  const userFoodIds = refs.flatMap((r) => (r.kind === "user" && r.user_food_id ? [r.user_food_id] : []));
  const catalogIds = refs.flatMap((r) => (r.kind === "catalog" && r.catalog_food_id ? [r.catalog_food_id] : []));
  const [mine, catalog] = await Promise.all([
    fetchAllChunked<string, { name: string }>(userFoodIds, (ids, from, to) =>
      client.from("user_foods").select("name").eq("user_id", userId).in("id", ids).order("id").range(from, to)),
    fetchActiveRevisions<{ description: string }>(client, catalogIds, "description"),
  ]);
  return [...new Set([...mine.map((r) => r.name), ...catalog.map((r) => r.description)])];
}
export async function readAvoidList(client: SupabaseClient, userId: string): Promise<AvoidList> {
  const refIds = await readPrefRefIds(client, userId, "avoid");
  return { refIds, names: await avoidRefNames(client, userId, refIds) };
}
export async function readAvoidMarks(client: SupabaseClient, userId: string): Promise<string[]> {
  const marks = await fetchUpTo<{ name_norm: string }>(Infinity, (after, size) => {
    const q = client.from("food_membership_revisions").select("name_norm").eq("user_id", userId).eq("status", "avoid");
    return (after ? q.gt("name_norm", after.name_norm) : q).order("name_norm").range(0, size - 1);
  });
  return marks.map((r) => r.name_norm);
}
export const readAvoidNames = async (client: SupabaseClient, userId: string): Promise<string[]> => {
  const [list, marks] = await Promise.all([readAvoidList(client, userId), readAvoidMarks(client, userId)]);
  return [...list.names, ...marks];
};
let recipeNames: Map<string, Set<string>> | undefined;
export function avoidedFoodDbIds(names: readonly string[]): string[] {
  if (!recipeNames) {
    recipeNames = new Map();
    for (const line of pilotRecipes().flatMap((r) => r.ingredients)) {
      if (!line.foodDbId) continue;
      const name = baseFoodName(line.name);
      recipeNames.set(name, (recipeNames.get(name) ?? new Set()).add(line.foodDbId));
    }
  }
  const authored = recipeNames;
  return [...new Set([...avoidFoodDbIds(names), ...names.flatMap((n) => [...(authored.get(baseFoodName(n)) ?? [])])])].sort();
}
