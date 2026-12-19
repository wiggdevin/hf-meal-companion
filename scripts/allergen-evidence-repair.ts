// Read-only report of Jev-sourced allergen rows contradicting current deterministic checks (writes retired by W2a).
import type { SupabaseClient } from "@supabase/supabase-js";
import { allergenKey, allergenRule, textNames } from "@/lib/policy/allergens";
import { adminClient } from "@/lib/server/admin";
import { fetchAllChunked, fetchAllRows } from "@/lib/server/paged-read";
import { assertWriteTarget, projectRef, runCli } from "./_root-a-cli";
export { fetchAllRows, PAGE_SIZE } from "@/lib/server/paged-read";
export { assertWriteTarget, projectRef };

export const JEV_ALLERGEN_EVIDENCE_MIN_P = 0.5;
export const REPAIR_RETIRED = "allergen-evidence-repair --fix is retired by Phase 18 W2a: a Jev row is a hold, "
  + "and deleting it could release it. Use scripts/allergen-jev-holds.ts --review.";
export type EvidenceRow = { food_key: string; allergen: string; level: string; label_complete: boolean;
  source: string; user_id: string | null; updated_at: string };
export type FoodInfo = { foodName: string | null; foodBrand?: string | null;
  ingredientsText?: string | null; tags?: readonly string[] | null };
export type Contradiction = { foodKey: string; allergen: string; maxP: number | null;
  foodName: string | null; userId: string | null; updatedAt: string };
export const userFoodInfoKey = (fk: string): string | null => {
  const m = /^user_food:([0-9a-f-]+):[0-9]+$/i.exec(fk);
  return m ? `user_food:${m[1]}` : null;
};
export const infoLookupKey = (fk: string): string => userFoodInfoKey(fk) ?? fk;
export const redactedFoodKey = (fk: string): string => (fk.startsWith("user_food:") ? "user_food:<redacted>" : fk);
export const finiteProbability = (raw: unknown): number | null =>
  raw === null || raw === undefined || !Number.isFinite(Number(raw)) ? null : Number(raw);

export function findContradictions(rows: readonly EvidenceRow[],
  facetMaxP: (fk: string, facets: readonly string[]) => number | null,
  foodInfo: (fk: string) => FoodInfo | undefined): Contradiction[] {
  const out: Contradiction[] = [];
  for (const r of rows) {
    if (r.level !== "listed" || r.source !== "jev") continue;
    const key = allergenKey(r.allergen);
    const { facets } = allergenRule(key);
    const info = facets.length ? foodInfo(r.food_key) : undefined;
    if (!info || (info.tags ?? []).some((t) => allergenKey(t) === key || textNames(key, t))
      || textNames(key, info.ingredientsText) || textNames(key, info.foodName) || textNames(key, info.foodBrand)) continue;
    const maxP = facetMaxP(r.food_key, facets);
    if (maxP === null || maxP >= JEV_ALLERGEN_EVIDENCE_MIN_P) continue;
    out.push({ foodKey: r.food_key, allergen: key, maxP, userId: r.user_id, updatedAt: r.updated_at,
      foodName: r.food_key.startsWith("user_food:") ? null : info.foodName });
  }
  return out;
}
export const loadJevListedRows = (admin: SupabaseClient): Promise<EvidenceRow[]> =>
  fetchAllRows((f, t) => admin.from("food_allergen_evidence")
    .select("food_key,allergen,level,label_complete,source,user_id,updated_at")
    .eq("level", "listed").eq("source", "jev").order("food_key").order("allergen").range(f, t)) as Promise<EvidenceRow[]>;
type CatRow = { id: number; description: string; brand: string | null;
  catalog_ingredients: { seq: number; name: string; raw_text: string | null; allergen_tags: string[] | null }[] | null };
type UserRow = { id: string; name: string; ingredients_text: string | null; allergen_tags: string[] | null };
export async function loadFoodInfo(admin: SupabaseClient, rows: readonly EvidenceRow[]): Promise<Map<string, FoodInfo>> {
  const out = new Map<string, FoodInfo>();
  const catIds = [...new Set(rows.map((r) => /^catalog_revision:([0-9]+)$/.exec(r.food_key)?.[1]).filter(Boolean))] as string[];
  const userIds = [...new Set(rows.map((r) => userFoodInfoKey(r.food_key)?.split(":")[1]).filter((id): id is string => !!id))];
  if (catIds.length) {
    const catRows = await fetchAllChunked(catIds, (b, f, t) => admin.from("catalog_food_revisions")
      .select("id,description,brand,catalog_ingredients(seq,name,raw_text,allergen_tags)")
      .in("id", b.map(Number)).order("id").range(f, t)) as CatRow[];
    for (const r of catRows) {
      const ings = r.catalog_ingredients ?? [];
      const ingredientsText = [...ings].sort((a, b) => a.seq - b.seq)
        .flatMap((i) => [i.raw_text?.trim(), i.name.trim()]).filter(Boolean).join(", ") || null;
      out.set(`catalog_revision:${r.id}`, { foodName: r.description, foodBrand: r.brand, ingredientsText,
        tags: [...new Set(ings.flatMap((i) => i.allergen_tags ?? []))] });
    }
  }
  if (userIds.length) {
    const userRows = await fetchAllChunked(userIds, (b, f, t) => admin.from("user_foods")
      .select("id,name,ingredients_text,allergen_tags").in("id", b).order("id").range(f, t)) as UserRow[];
    for (const r of userRows) out.set(`user_food:${r.id}`, {
      foodName: r.name, ingredientsText: r.ingredients_text, tags: r.allergen_tags });
  }
  return out;
}
export async function loadContradictions(admin: SupabaseClient): Promise<Contradiction[]> {
  const rows = await loadJevListedRows(admin);
  const foodKeys = [...new Set(rows.map((r) => r.food_key))];
  const [facetRows, foodInfo] = await Promise.all([
    foodKeys.length ? fetchAllChunked(foodKeys, (b, f, t) => admin.from("food_facets").select("food_key,facet,p")
      .in("food_key", b).order("food_key").order("facet").order("input_hash").order("rubric_version").range(f, t)) : [],
    loadFoodInfo(admin, rows),
  ]);
  const facetMax = new Map<string, Map<string, number>>();
  for (const r of facetRows as { food_key: string; facet: string; p: unknown }[]) {
    const p = finiteProbability(r.p);
    if (p === null) continue;
    const byF = facetMax.get(r.food_key) ?? new Map<string, number>();
    facetMax.set(r.food_key, byF.set(r.facet, Math.max(byF.get(r.facet) ?? 0, p)));
  }
  return findContradictions(rows, (fk, facets) => {
    const byF = facetMax.get(fk);
    const vals = byF ? facets.map((f) => byF.get(f)) : [];
    return !byF || vals.some((v) => v === undefined) ? null : Math.max(...(vals as number[]));
  }, (fk) => foodInfo.get(infoLookupKey(fk)));
}
export async function main(argv: string[]): Promise<void> {
  const unknown = argv.filter((a) => !["--fix", "--branch-check", "--production"].includes(a));
  if (unknown.length) throw new Error(`unknown argument: ${unknown.join(", ")}`);
  assertWriteTarget(argv, process.env.SUPABASE_URL);
  if (argv.includes("--fix") || argv.includes("--branch-check")) throw new Error(REPAIR_RETIRED);
  const rows = await loadContradictions(adminClient());
  for (const r of rows) console.log(JSON.stringify({ foodKey: redactedFoodKey(r.foodKey), foodName: r.foodName,
    allergen: r.allergen, storedLevel: "listed", maxJevP: r.maxP }));
  console.log(`allergen evidence contradictions: ${rows.length}`);
}
runCli(import.meta.url, main);
