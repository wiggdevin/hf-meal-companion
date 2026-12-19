import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllChunked } from "@/lib/server/paged-read";
import {
  allergenKey, EVIDENCE_KEYS, evidenceFromInputs, mergeEvidence, withCrustaceanAllowance,
  type AllergenLevel, type StoredAllergenEvidence,
} from "@/lib/policy/allergens";
import { JEV_EVIDENCE_SOURCE, storedEvidenceFromRow } from "@/lib/policy/allergen-holds";

if (typeof window !== "undefined") throw new Error("lib/server/allergen-evidence.ts is server-only.");
export type EvidenceByFood = Map<string, Record<string, StoredAllergenEvidence>>;
export type AllergenChecks = Map<string, string[]> & { readonly failed: boolean };
export type EvidenceFood = {
  foodKey: string; userId: string | null; ingredientsText: string | null | undefined;
  labelComplete: boolean; tags?: readonly string[] | null; foodName?: string | null; foodBrand?: string | null;
};
const unique = (keys: readonly string[]) => [...new Set(keys)].filter(Boolean);
const errMsg = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "unknown");
const withFailed = (map: Map<string, string[]>, failed: boolean): AllergenChecks => Object.assign(map, { failed });

async function fetchEvidenceRows(client: SupabaseClient, keys: readonly string[]): Promise<EvidenceByFood> {
  const out: EvidenceByFood = new Map();
  if (keys.length === 0) return out;
  type Row = { food_key: string; allergen: string; level: AllergenLevel; label_complete: boolean; source: string | null };
  const rows = await fetchAllChunked<string, Row>(keys, (batch, from, to) =>
    client.from("food_allergen_evidence").select("food_key,allergen,level,label_complete,source")
      .in("food_key", batch).order("food_key").order("allergen").range(from, to));
  for (const row of rows) {
    const current = out.get(row.food_key) ?? {};
    const key = allergenKey(row.allergen);
    const value = storedEvidenceFromRow({ level: row.level, labelComplete: row.label_complete, source: row.source });
    current[key] = mergeEvidence(current[key], value) ?? value;
    out.set(row.food_key, current);
  }
  return out;
}
export const readAllergenEvidence = (client: SupabaseClient, foodKeys: readonly string[]) => fetchEvidenceRows(client, unique(foodKeys));
export async function readAllergenChecks(client: SupabaseClient, userId: string | null, foodKeys: readonly string[]): Promise<AllergenChecks> {
  const out = new Map<string, string[]>();
  const keys = unique(foodKeys);
  if (keys.length === 0) return withFailed(out, false);
  try {
    const rows = await fetchAllChunked<string, { food_key: string; allergen: string }>(keys, (batch, from, to) => {
      const base = client.from("user_allergen_checks").select("food_key,allergen");
      return (userId === null ? base : base.eq("user_id", userId)).in("food_key", batch).order("food_key").order("allergen").range(from, to);
    });
    for (const r of rows) out.set(r.food_key, [...(out.get(r.food_key) ?? []), allergenKey(r.allergen)]);
  } catch (e) { console.warn("[allergen-evidence] check read failed; treating as unchecked", { error: errMsg(e) }); return withFailed(new Map(), true); }
  return withFailed(out, false);
}
export async function avoidedAllergensFor(client: SupabaseClient, userId: string): Promise<string[]> {
  try {
    const { data, error } = await client.from("constraint_profiles").select("avoid_allergens").eq("user_id", userId);
    if (error) return [];
    return [...new Set((((data as { avoid_allergens?: string[] }[] | null)?.[0])?.avoid_allergens ?? []).map(allergenKey))];
  } catch { return []; }
}
export async function recordAllergenEvidence(writer: SupabaseClient, foods: readonly EvidenceFood[], avoidedFixed?: readonly string[]) {
  if (foods.length === 0) return { written: 0, errors: 0, withEvidence: 0 };
  let existing: EvidenceByFood;
  try { existing = await fetchEvidenceRows(writer, unique(foods.map((f) => f.foodKey))); }
  catch (e) { console.warn("[allergen-evidence] pre-write read failed; skipping warm", { error: errMsg(e) }); return { written: 0, errors: foods.length, withEvidence: 0 }; }
  const requireKeys = avoidedFixed === undefined ? null : [...new Set(avoidedFixed.map(allergenKey))].filter((k) => EVIDENCE_KEYS.includes(k));
  const rows: Record<string, unknown>[] = [];
  let withEvidence = 0;
  for (const food of foods) {
    const derived = evidenceFromInputs({ ingredientsText: food.ingredientsText, labelComplete: food.labelComplete, tags: food.tags, foodName: food.foodName });
    const stored = existing.get(food.foodKey) ?? {};
    const mergedByKey: Record<string, StoredAllergenEvidence> = {};
    for (const key of EVIDENCE_KEYS) {
      const stale = stored[key]?.level === "not_listed" && derived[key].level !== "not_listed" && (food.ingredientsText ?? "").trim() !== "";
      const merged = stored[key]?.held ? stored[key] : mergeEvidence(stale ? undefined : stored[key], derived[key]) ?? derived[key];
      mergedByKey[key] = merged;
      rows.push({ food_key: food.foodKey, allergen: key, level: merged.level, label_complete: merged.labelComplete,
        source: merged.held ? JEV_EVIDENCE_SOURCE : food.labelComplete ? "label" : "ingredients", user_id: food.userId, updated_at: new Date().toISOString() });
    }
    const covered = (k: string) => mergedByKey[k].level !== "no_evidence" && !mergedByKey[k].held;
    if (requireKeys === null ? EVIDENCE_KEYS.some(covered) : requireKeys.length === 0 ? avoidedFixed!.length === 0 : requireKeys.every(covered)) withEvidence += 1;
  }
  // Lock order: shared (catalog) rows before account rows.
  rows.sort((x, y) => Number(x.user_id != null) - Number(y.user_id != null));
  const { error } = await writer.from("food_allergen_evidence").upsert(rows, { onConflict: "food_key,allergen" });
  if (error) { console.warn("[allergen-evidence] write failed", { error: error.message.slice(0, 200) }); return { written: 0, errors: 1, withEvidence: 0 }; }
  return { written: rows.length, errors: 0, withEvidence };
}
function versionedKeys<T extends { id: string }, K extends string | number>(
  refs: readonly T[], keyOf: (r: T) => K | null, currentMap: ReadonlyMap<K, number>,
  expected: Readonly<Record<string, number>>, fmt: (r: T, v: number) => string, stale: string[],
) {
  return refs.flatMap((r) => {
    const id = keyOf(r); const cur = id === null ? undefined : currentMap.get(id);
    if (cur === undefined) return [];
    if (expected[r.id] !== undefined && expected[r.id] !== cur) { stale.push(r.id); return []; }
    return [fmt(r, cur)];
  });
}
export async function markLabelChecked(
  client: SupabaseClient, userId: string, foodRefIds: readonly string[], avoided: readonly string[],
  checked: boolean, expectedRevisions: Readonly<Record<string, number>> = {},
) {
  const allergens = withCrustaceanAllowance(avoided).filter(Boolean);
  const refs = await client.from("food_refs").select("id,kind,catalog_food_id,user_food_id").in("id", [...new Set(foodRefIds)]);
  if (refs.error) throw new Error(refs.error.message);
  type Ref = { id: string; kind: "catalog" | "user"; catalog_food_id: number | null; user_food_id: string | null };
  const rows = (refs.data ?? []) as Ref[];
  const catRefs = rows.filter((r) => r.kind === "catalog" && r.catalog_food_id !== null);
  const usrRefs = rows.filter((r) => r.kind === "user" && r.user_food_id !== null);
  const [revisions, userFoods] = await Promise.all([
    catRefs.length === 0 ? { data: [], error: null }
      : client.from("catalog_food_revisions").select("id,catalog_food_id").in("catalog_food_id", catRefs.map((r) => r.catalog_food_id!)).eq("is_active", true),
    usrRefs.length === 0 ? { data: [], error: null }
      : client.from("user_foods").select("id,rev").in("id", usrRefs.map((r) => r.user_food_id!)).eq("user_id", userId),
  ]);
  if (revisions.error || userFoods.error) throw new Error("food lookup failed");
  const activeByCat = new Map(((revisions.data ?? []) as { id: number; catalog_food_id: number }[]).map((r) => [r.catalog_food_id, r.id]));
  const revByUser = new Map(((userFoods.data ?? []) as { id: string; rev: number }[]).map((r) => [r.id, r.rev]));
  const stale: string[] = [];
  const foodKeys = [...new Set([
    ...versionedKeys(catRefs, (r) => r.catalog_food_id, activeByCat, expectedRevisions, (_r, id) => `catalog_revision:${id}`, stale),
    ...versionedKeys(usrRefs, (r) => r.user_food_id, revByUser, expectedRevisions, (r, rev) => `user_food:${r.user_food_id}:${rev}`, stale),
  ])];
  if (foodKeys.length === 0 || allergens.length === 0) return { foodKeys, allergens, stale };
  const { error } = checked
    ? await client.from("user_allergen_checks").upsert(
      foodKeys.flatMap((food_key) => allergens.map((allergen) => ({ user_id: userId, food_key, allergen }))),
      { onConflict: "user_id,food_key,allergen", ignoreDuplicates: true })
    : await client.from("user_allergen_checks").delete().eq("user_id", userId).in("food_key", foodKeys).in("allergen", allergens);
  if (error) throw new Error(error.message);
  return { foodKeys, allergens, stale };
}
