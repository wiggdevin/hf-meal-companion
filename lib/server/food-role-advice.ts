import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { systemOne } from "@/lib/ai/typesafe";
import { adviseMealComponentRole, type MealComponentRoleAdvice, type RolePort, type StoredMealRole } from "@/lib/coach/role-advice";

export const MAX_ROLE_ADVICE_FOODS = 6;
export type FoodRoleAdviceDeps = { systemOne?: RolePort; deadlineMs?: number };
type PrefRow = { food_ref_id: string; status: string | null; role: string | null };
type RefRow = { id: string; catalog_food_id: number | null; user_foods: { name: string | null; per_100g: Record<string, unknown> | null } | null };
type RevRow = { catalog_food_id: number; description: string; prep_state: string | null; catalog_food_nutrients: { nutrient_code: string; amount_per_100g: number | null }[] | null };
const isRole = (v: unknown): v is StoredMealRole => v === "protein" || v === "carb" || v === "fat";
const amt = (v: unknown): number | null => { const n = typeof v === "number" ? v : Number(v); return v == null || !Number.isFinite(n) ? null : n; };

async function readSubjects(client: SupabaseClient, ids: string[]) {
  if (ids.length === 0) return [];
  const refs = await client.from("food_refs").select("id, catalog_food_id, user_food_id, user_foods(name, per_100g)").in("id", ids);
  if (refs.error) throw refs.error;
  const refRows = (refs.data ?? []) as unknown as RefRow[];
  const catalogIds = [...new Set(refRows.flatMap((r) => (r.catalog_food_id != null ? [r.catalog_food_id] : [])))];
  const revRes = catalogIds.length === 0 ? { data: [], error: null } : await client.from("catalog_food_revisions")
    .select("catalog_food_id, description, prep_state, catalog_food_nutrients(nutrient_code, amount_per_100g)")
    .in("catalog_food_id", catalogIds).eq("is_active", true);
  if (revRes.error) throw revRes.error;
  const revs = new Map(((revRes.data ?? []) as unknown as RevRow[]).map((r) => [r.catalog_food_id, r]));
  return refRows.flatMap((ref) => {
    const own = ref.user_foods;
    if (own?.name) {
      const p = own.per_100g ?? {};
      return [{ foodRefId: String(ref.id), name: own.name, prepState: null, proteinPer100g: amt(p.protein), carbsPer100g: amt(p.carbohydrate), fatPer100g: amt(p.fat_total) }];
    }
    const rev = ref.catalog_food_id === null ? undefined : revs.get(ref.catalog_food_id);
    if (!rev) return [];
    const n = (code: string) => amt(rev.catalog_food_nutrients?.find((r) => r.nutrient_code === code)?.amount_per_100g);
    return [{ foodRefId: String(ref.id), name: rev.description, prepState: rev.prep_state, proteinPer100g: n("protein"), carbsPer100g: n("carbohydrate"), fatPer100g: n("fat_total") }];
  });
}
async function adviseFiltered(
  client: SupabaseClient, userId: string, rawIds: readonly string[],
  keep: (pref: PrefRow | undefined) => boolean, where: string, deps: FoodRoleAdviceDeps,
): Promise<Map<string, MealComponentRoleAdvice>> {
  const ids = [...new Set(rawIds)].slice(0, MAX_ROLE_ADVICE_FOODS);
  if (ids.length === 0) return new Map();
  try {
    const rows = await client.from("user_food_prefs").select("food_ref_id,status,role").eq("user_id", userId).in("food_ref_id", ids);
    if (rows.error) throw rows.error;
    const prefs = new Map(((rows.data ?? []) as PrefRow[]).map((r) => [String(r.food_ref_id), r]));
    const subjects = await readSubjects(client, ids.filter((id) => keep(prefs.get(id))));
    const port = deps.systemOne ?? systemOne;
    const answers = await Promise.all(subjects.map((s) =>
      adviseMealComponentRole({ ...s, description: null, storedRole: null }, { userId, systemOne: port, deadlineMs: deps.deadlineMs ?? 2_500 }).catch(() => null)));
    return new Map(answers.flatMap((a) => (a ? [[a.foodRefId, a]] : [])));
  } catch (error) {
    console.warn(`[food-role-advice] ${where} failed; no advice`, { error: { name: error instanceof Error ? error.name : "UnknownError" } });
    return new Map();
  }
}
export const adviseMemberFoodRoles = (client: SupabaseClient, userId: string, ids: readonly string[], deps: FoodRoleAdviceDeps = {}) =>
  adviseFiltered(client, userId, ids, (p) => (p?.status === "eats" || p?.status === "avoid") && !isRole(p.role), "member advice", deps);
export const adviseDraftFoodRoles = (client: SupabaseClient, userId: string, ids: readonly (string | null)[], deps: FoodRoleAdviceDeps = {}) =>
  adviseFiltered(client, userId, ids.filter((id): id is string => typeof id === "string"), (p) => !isRole(p?.role), "draft advice", deps);
