/** Bundled foods → deterministic `user_foods` rows + `food_refs` (direct upsert + outbox op). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbFood, type DbFood } from "@/lib/food-db";
import { isMissingPerUnitColumn, withoutPerUnit } from "@/lib/foods/per-unit-columns";
import { uuidV5 } from "@/lib/foods/uuid5";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { browserClient } from "@/lib/supabase/client";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { META_STORE, openAccountDb, putRow } from "@/lib/sync/idb";
import { enqueue } from "@/lib/sync/outbox";
import { withAccount } from "@/lib/device/account-supabase";

const BUNDLED_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const ADOPTED_INDEX_KEY = "adopted_foods";
export type AdoptedBundledFood = { foodRefId: string; per100g: Partial<Record<NutrientCode, number>> };
export type AdoptedSnapshot = { name: string; per100g: Partial<Record<NutrientCode, number | null>> };
export type AdoptableFood = { id: string; name: string; per100g: Partial<Record<NutrientCode, number>>; unit?: string; perUnit?: Partial<Record<NutrientCode, number>>; existing?: true };
type AdoptedIndex = Record<string, AdoptedSnapshot>;

export const per100gFromBundled = (food: DbFood): Partial<Record<NutrientCode, number>> => ({
  energy_kcal: food.per100g.kcal, protein: food.per100g.protein, carbohydrate: food.per100g.carbs, fat_total: food.per100g.fat, fiber_total: food.per100g.fiber,
});
export const numbersKey = (per100g: Partial<Record<NutrientCode, number | null>>) =>
  JSON.stringify(Object.keys(per100g).sort().map((code) => [code, per100g[code as NutrientCode] ?? null]));
export async function bundledFoodUserId(bundledId: string, userId?: string): Promise<string> {
  if (userId === undefined) return uuidV5(BUNDLED_NAMESPACE, `bundled:${bundledId}`);
  const food = dbFood(bundledId);
  return uuidV5(BUNDLED_NAMESPACE, `bundled:${userId}:${bundledId}:${food ? numbersKey(per100gFromBundled(food)) : "unknown"}`);
}
export async function rememberAdopted(h: AccountHandle, foodRefId: string, snapshot: AdoptedSnapshot): Promise<void> {
  try {
    const db = await openAccountDb(h), tx = db.transaction(META_STORE, "readwrite"), store = tx.objectStore(META_STORE);
    const index = ((await store.get(ADOPTED_INDEX_KEY)) as AdoptedIndex | undefined) ?? {};
    assertCurrent(h);
    await store.put({ ...index, [foodRefId]: snapshot }, ADOPTED_INDEX_KEY);
    await tx.done;
  } catch (e) { rethrowAccountChanged(e); }
}
export async function adoptedSnapshot(foodRefId: string, h: AccountHandle = accountHandle()): Promise<AdoptedSnapshot | undefined> {
  try {
    const index = ((await (await openAccountDb(h)).get(META_STORE, ADOPTED_INDEX_KEY)) as AdoptedIndex | undefined) ?? {};
    assertCurrent(h);
    return index[foodRefId];
  } catch (e) { rethrowAccountChanged(e); return undefined; }
}

async function upsertUserFood(h: AccountHandle, supabase: SupabaseClient, food: AdoptableFood): Promise<number | null> {
  let row: Record<string, unknown> = {
    id: food.id, user_id: h.userId, kind: "custom", name: food.name, per_100g: food.per100g,
    ...(food.unit === undefined ? {} : { unit: food.unit, per_unit: food.perUnit ?? null }),
  };
  const upsert = (values: Record<string, unknown>) => withAccount(h, () => supabase.from("user_foods").upsert(values, { onConflict: "id" }).select("rev").single());
  let written = await upsert(row);
  if (written.error && isMissingPerUnitColumn(written.error) && ("unit" in row || "per_unit" in row)) { row = withoutPerUnit(row); written = await upsert(row); }
  const rev = written.error ? null : (written.data as { rev?: unknown } | null)?.rev;
  if (typeof rev !== "number") return null;
  const now = new Date().toISOString();
  await putRow(h, "user_foods", String(row.id), { ...row, rev, deleted_at: null, updated_at: now });
  await enqueue(h, { op_id: crypto.randomUUID(), entity: "user_foods", entity_id: String(row.id), kind: "update", base_rev: rev, payload: row, client_ts: now });
  return rev;
}
async function foodRefFor(h: AccountHandle, supabase: SupabaseClient, id: string) {
  const ref = await withAccount(h, (userId) => supabase.rpc("get_or_create_food_ref", { p_user_id: userId, p_kind: "user", p_catalog_food_id: null, p_user_food_id: id }));
  return ref.error || typeof ref.data !== "string" ? null : ref.data;
}
export async function adoptUserFood(food: AdoptableFood, opts: { client?: SupabaseClient; account?: AccountHandle } = {}): Promise<string | null> {
  const h = opts.account ?? accountHandle();
  try {
    const supabase = opts.client ?? browserClient();
    let foodRefId = food.existing ? await foodRefFor(h, supabase, food.id) : null;
    if (!foodRefId) {
      if (await upsertUserFood(h, supabase, food) === null) return null;
      foodRefId = await foodRefFor(h, supabase, food.id);
    }
    if (!foodRefId) return null;
    await rememberAdopted(h, foodRefId, { name: food.name, per100g: food.per100g });
    return foodRefId;
  } catch (e) { rethrowAccountChanged(e); return null; }
}
export async function adoptBundledFood(bundledId: string, opts: { client?: SupabaseClient; account?: AccountHandle } = {}): Promise<AdoptedBundledFood | null> {
  const food = dbFood(bundledId);
  if (!food) return null;
  const per100g = per100gFromBundled(food), h = opts.account ?? accountHandle();
  const id = await bundledFoodUserId(bundledId, h.userId);
  try { const foodRefId = await adoptUserFood({ id, name: food.name, per100g }, { ...opts, account: h }); return foodRefId ? { foodRefId, per100g } : null; }
  catch { return null; }
}
