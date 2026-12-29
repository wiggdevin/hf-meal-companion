import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { fetchAllChunked, fetchUpTo } from "@/lib/server/paged-read";
import { fetchActiveRevisions, readFoodRefsChunked, readPrefRefIds } from "@/lib/server/query-helpers";

export type AvoidList = { refIds: string[]; names: string[] };
/** The names behind avoided food refs (own foods, active catalog foods) and the catalog refs of the
 *  products those own foods are mapped to, so a mapped product is avoided under either name. */
export async function avoidRefMatches(
  client: SupabaseClient, userId: string, refIds: readonly string[],
): Promise<{ names: string[]; catalogRefIds: string[] }> {
  const refs = await readFoodRefsChunked<{ id: string; kind: "catalog" | "user"; catalog_food_id: number | null; user_food_id: string | null }>(
    client, refIds, "id,kind,catalog_food_id,user_food_id");
  const userFoodIds = refs.flatMap((r) => (r.kind === "user" && r.user_food_id ? [r.user_food_id] : []));
  const mine = await fetchAllChunked<string, { name: string; catalog_food_id: number | null }>(userFoodIds, (ids, from, to) =>
    client.from("user_foods").select("name,catalog_food_id").eq("user_id", userId).in("id", ids).order("id").range(from, to));
  const mapped = [...new Set(mine.flatMap((r) => (r.catalog_food_id ? [r.catalog_food_id] : [])))];
  const catalogIds = refs.flatMap((r) => (r.kind === "catalog" && r.catalog_food_id ? [r.catalog_food_id] : []));
  const [catalog, mappedRefs] = await Promise.all([
    fetchActiveRevisions<{ description: string }>(client, [...new Set([...catalogIds, ...mapped])], "description"),
    fetchAllChunked<number, { id: string }>(mapped, (ids, from, to) =>
      client.from("food_refs").select("id").eq("kind", "catalog").in("catalog_food_id", ids).order("id").range(from, to))
      .catch((error: unknown) => ({ error })),
  ]);
  const names = [...new Set([...mine.map((r) => r.name), ...catalog.map((r) => r.description)])];
  // Still a failed read, but the names are known: a caller that may show blocks can keep using them.
  if (!Array.isArray(mappedRefs)) throw Object.assign(new Error("mapped products unreadable", { cause: mappedRefs.error }), { knownNames: names });
  return { names, catalogRefIds: mappedRefs.map((r) => r.id) };
}
export const knownNamesOf = (error: unknown): string[] => (error as { knownNames?: string[] } | null)?.knownNames ?? [];
export const avoidRefNames = async (client: SupabaseClient, userId: string, refIds: readonly string[]): Promise<string[]> =>
  avoidRefMatches(client, userId, refIds).then((found) => found.names, (error: unknown) => {
    const known = (error as { knownNames?: string[] }).knownNames;
    if (known) return known; // The names were read: only the catalog refs, which a caller of this never asks for, were not.
    throw error;
  });
export async function readAvoidList(client: SupabaseClient, userId: string): Promise<AvoidList> {
  const marked = await readPrefRefIds(client, userId, "avoid");
  const { names, catalogRefIds } = await avoidRefMatches(client, userId, marked);
  return { refIds: [...new Set([...marked, ...catalogRefIds])], names };
}
/** For callers that match by name only: the product refs are not asked of them. */
export const readAvoidListNames = async (client: SupabaseClient, userId: string): Promise<string[]> =>
  avoidRefNames(client, userId, await readPrefRefIds(client, userId, "avoid"));
export async function readAvoidMarks(client: SupabaseClient, userId: string): Promise<string[]> {
  const marks = await fetchUpTo<{ name_norm: string }>(Infinity, (after, size) => {
    const q = client.from("food_membership_revisions").select("name_norm").eq("user_id", userId).eq("status", "avoid");
    return (after ? q.gt("name_norm", after.name_norm) : q).order("name_norm").range(0, size - 1);
  });
  return marks.map((r) => r.name_norm);
}
export const readAvoidNames = async (client: SupabaseClient, userId: string): Promise<string[]> => {
  const [names, marks] = await Promise.all([readAvoidListNames(client, userId), readAvoidMarks(client, userId)]);
  return [...names, ...marks];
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
