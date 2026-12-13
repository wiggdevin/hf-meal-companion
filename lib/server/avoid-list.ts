import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { fetchAllChunked, fetchUpTo } from "@/lib/server/paged-read";

type Ref = { id: string; kind: "catalog" | "user"; catalog_food_id: number | null;
  user_food_id: string | null };

/** The account's Avoid list: every avoided food ref, and the names those refs carry. */
export type AvoidList = { refIds: string[]; names: string[] };

/**
 * The account's complete Avoid list, paged past the API row cap (t18, 2026-10-05). Shared by the
 * recipe policy (lib/server/recipe-candidates.ts) and shopping rule marks
 * (lib/server/shopping-rule-marks.ts), so both judge against the same list.
 *
 * Any failed page or chunk rejects: a partial list must never read as "no Avoid rules". The ref
 * ids come from this account's own prefs; its own foods are also filtered by owner. `food_refs`
 * and `catalog_food_revisions` carry no owner column (a catalog ref is shared). The marks are read
 * strictly after the last key, never by offset: a mark removed between two pages shifts every later
 * offset by one, and an offset read would then skip a live mark.
 */
export async function readAvoidList(client: SupabaseClient, userId: string): Promise<AvoidList> {
  const prefs = await fetchUpTo<{ food_ref_id: string }>(Infinity, (after, size) => {
    const marks = client.from("user_food_prefs").select("food_ref_id")
      .eq("user_id", userId).eq("status", "avoid");
    return (after ? marks.gt("food_ref_id", after.food_ref_id) : marks)
      .order("food_ref_id").range(0, size - 1);
  });
  const refIds = [...new Set(prefs.map((row) => String(row.food_ref_id)))];
  const refs = await fetchAllChunked<string, Ref>(refIds, (ids, from, to) =>
    client.from("food_refs").select("id,kind,catalog_food_id,user_food_id")
      .in("id", ids).order("id").range(from, to));
  const userFoodIds = refs.filter((ref) => ref.kind === "user" && ref.user_food_id)
    .map((ref) => ref.user_food_id as string);
  const catalogIds = refs.filter((ref) => ref.kind === "catalog" && ref.catalog_food_id)
    .map((ref) => ref.catalog_food_id as number);
  const [mine, catalog] = await Promise.all([
    fetchAllChunked<string, { name: string }>(userFoodIds, (ids, from, to) =>
      client.from("user_foods").select("name")
        .eq("user_id", userId).in("id", ids).order("id").range(from, to)),
    fetchAllChunked<number, { description: string }>(catalogIds, (ids, from, to) =>
      client.from("catalog_food_revisions").select("description")
        .in("catalog_food_id", ids).eq("is_active", true).order("id").range(from, to)),
  ]);
  const names = [...new Set([...mine.map((row) => row.name),
    ...catalog.map((row) => row.description)])];
  return { refIds, names };
}

/** Every family-level Avoid mark: it has no food ref, so `readAvoidList` cannot see it. */
export async function readAvoidMarks(client: SupabaseClient, userId: string): Promise<string[]> {
  const marks = await fetchUpTo<{ name_norm: string }>(Infinity, (after, size) => {
    const rows = client.from("food_membership_revisions")
      .select("name_norm").eq("user_id", userId).eq("status", "avoid");
    return (after ? rows.gt("name_norm", after.name_norm) : rows).order("name_norm").range(0, size - 1);
  });
  return marks.map((row) => row.name_norm);
}

/** Every Avoid family: the names of avoided refs and every family-level Avoid mark. */
export async function readAvoidNames(client: SupabaseClient, userId: string): Promise<string[]> {
  const [list, marks] = await Promise.all([readAvoidList(client, userId), readAvoidMarks(client, userId)]);
  return [...list.names, ...marks];
}

let recipeNames: Map<string, Set<string>> | undefined;

/**
 * The bundled foods these Avoid names mean. A mark put from an open recipe carries that recipe's own
 * wording ("ready-to-eat roasted chicken breast"), which the food database does not know, so the
 * catalog's authored names are matched too: the same food under another recipe's wording is avoided.
 */
export function avoidedFoodDbIds(names: readonly string[]): string[] {
  if (!recipeNames) {
    recipeNames = new Map();
    for (const line of pilotRecipes().flatMap((recipe) => recipe.ingredients)) {
      if (!line.foodDbId) continue;
      const name = baseFoodName(line.name);
      recipeNames.set(name, (recipeNames.get(name) ?? new Set()).add(line.foodDbId));
    }
  }
  const authored = recipeNames;
  return [...new Set([...avoidFoodDbIds(names),
    ...names.flatMap((name) => [...authored.get(baseFoodName(name)) ?? []])])].sort();
}
