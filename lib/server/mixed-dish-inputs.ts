/** Expands FNDDS catalog dishes into leaf shares; dishes with fewer than MIN_MIXED_LEAVES count as themselves. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { universeBySrCode } from "@/lib/meals/taste-identity";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { pushMap } from "@/lib/server/log-shared";
import type { MixedDishInput } from "@/lib/server/taste-history";

export const MAX_DEPTH = 4;
export const MIN_MIXED_LEAVES = 2;
type Input = { food: number; grams: number };
type Food = { source: string; source_id: string };
async function select<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error instanceof Error ? error : new Error(String((error as { message?: unknown }).message));
  return (data ?? []) as T[];
}
async function loadTree(client: SupabaseClient, dishIds: readonly number[]) {
  const inputsOf = new Map<number, Input[]>();
  const foods = new Map<number, Food>();
  let pending = [...new Set(dishIds)];
  for (let depth = 0; depth <= MAX_DEPTH && pending.length; depth += 1) {
    for (const id of pending) inputsOf.set(id, []);
    const revisions = await readByIdBatches(pending, (batch) => select<{ id: number; catalog_food_id: number }>(
      client.from("catalog_food_revisions").select("id,catalog_food_id").eq("is_active", true).in("catalog_food_id", batch)));
    const dishOf = new Map(revisions.map((r) => [Number(r.id), Number(r.catalog_food_id)]));
    const rows = await readByIdBatches([...dishOf.keys()], (batch) => select<{ food_revision_id: number; seq: number;
      input_catalog_food_id: number; grams: unknown }>(client.from("catalog_food_inputs")
      .select("food_revision_id,seq,input_catalog_food_id,grams").in("food_revision_id", batch)));
    for (const row of [...rows].sort((a, b) => Number(a.food_revision_id) - Number(b.food_revision_id) || a.seq - b.seq)) {
      const [grams, dish] = [Number(row.grams), dishOf.get(Number(row.food_revision_id))];
      if (dish !== undefined && grams > 0) pushMap(inputsOf, dish, { food: Number(row.input_catalog_food_id), grams });
    }
    const unseen = [...new Set(rows.map((r) => Number(r.input_catalog_food_id)))].filter((id) => !foods.has(id));
    for (const row of await readByIdBatches(unseen, (batch) => select<{ id: number } & Food>(
      client.from("catalog_foods").select("id,source,source_id").in("id", batch)))) foods.set(Number(row.id), row);
    pending = unseen.filter((id) => foods.get(id)?.source === "fdc_fndds" && !inputsOf.has(id));
  }
  return { inputsOf, foods };
}
function leavesOf(dish: number, inputsOf: ReadonlyMap<number, Input[]>): Map<number, number> {
  const out = new Map<number, number>();
  const walk = (food: number, share: number, path: ReadonlySet<number>, depth: number) => {
    const inputs = inputsOf.get(food);
    const total = inputs?.reduce((sum, input) => sum + input.grams, 0) ?? 0;
    if (!inputs?.length || total <= 0 || path.has(food) || depth > MAX_DEPTH) { out.set(food, (out.get(food) ?? 0) + share); return; }
    const next = new Set(path).add(food);
    for (const input of inputs) walk(input.food, share * (input.grams / total), next, depth + 1);
  };
  if (inputsOf.get(dish)?.length) walk(dish, 1, new Set(), 0);
  return out;
}
export async function readMixedDishInputs(catalogFoodIds: number[], client: SupabaseClient): Promise<Map<number, MixedDishInput[]>> {
  const out = new Map<number, MixedDishInput[]>();
  if (!catalogFoodIds.length) return out;
  const { inputsOf, foods } = await loadTree(client, catalogFoodIds);
  const mixed = catalogFoodIds.map((dish) => [dish, leavesOf(dish, inputsOf)] as const).filter(([, s]) => s.size >= MIN_MIXED_LEAVES);
  const leafIds = [...new Set(mixed.flatMap(([, shares]) => [...shares.keys()]))];
  const refOf = new Map((await readByIdBatches(leafIds, (batch) => select<{ id: string; catalog_food_id: number }>(
    client.from("food_refs").select("id,catalog_food_id").eq("kind", "catalog").in("catalog_food_id", batch))))
    .map((r) => [Number(r.catalog_food_id), r.id]));
  for (const [dish, shares] of mixed) {
    out.set(dish, [...shares].sort(([a], [b]) => a - b).map(([leaf, gramsPerGram]): MixedDishInput => {
      const ref = refOf.get(leaf);
      if (ref) return { foodRefId: ref, gramsPerGram };
      const food = foods.get(leaf);
      const universe = food?.source === "fdc_sr_legacy" && /^\d+$/.test(food.source_id) ? universeBySrCode(Number(food.source_id)) : null;
      return universe ? { foodDbId: universe.key.slice(2), gramsPerGram } : { catalogFoodId: leaf, gramsPerGram }; // Unresolved stays fail-closed.
    }));
  }
  return out;
}
