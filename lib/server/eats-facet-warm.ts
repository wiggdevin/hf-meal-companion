import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureCatalogRevisionFacets, ensureUserFoodFacets, type EnsureFacetsResult } from "@/lib/foods/facet-warm";
import { facetRubricVersion, rubricVersionsFor, type Facet } from "@/lib/foods/facets";
import { OCCASION_FACETS } from "@/lib/foods/facet-vocabulary";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { normalizeInputHash, warmFoodCacheKey } from "@/lib/foods/facet-keys";
import { activeRevisionsByFood } from "@/lib/server/log-evidence";
import { fetchAllChunked } from "@/lib/server/paged-read";
import { readFoodRefsChunked, readPrefRefIds } from "@/lib/server/query-helpers";

export type WarmEatsFacetsOptions = { maxFoods?: number; deadlineMs?: number; now?: () => number };
export type WarmEatsFacetsResult = { foods: number; warmed: number; skipped: number; errors: number; stoppedEarly: boolean };
const SENTINELS: readonly Facet[] = ["human_food", ...OCCASION_FACETS];
const EMPTY: WarmEatsFacetsResult = { foods: 0, warmed: 0, skipped: 0, errors: 0, stoppedEarly: false };
const REVISION_SELECT = "id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default)";
const isProviderTrouble = (r: EnsureFacetsResult) => r.errors > 0 || r.retryableUnknown > 0;
type Candidate = { kind: "catalog"; key: string; revisionId: number } | { kind: "user"; key: string; userFoodId: string };
type UserFoodRow = { id: string; rev: number; name: string; brand: string | null; ingredients_text: string | null };

async function expectedHashes(client: SupabaseClient, candidates: readonly Candidate[], userFoods: readonly UserFoodRow[]) {
  const out = new Map<string, string>();
  const ownById = new Map(userFoods.map((r) => [r.id, r]));
  for (const c of candidates) {
    if (c.kind !== "user") continue;
    const row = ownById.get(c.userFoodId);
    if (!row) continue;
    const key = warmFoodCacheKey({ identity: { kind: "user_food", id: row.id, rev: row.rev }, name: row.name, brand: row.brand, ingredientsText: row.ingredients_text });
    if (key.foodKey === c.key) out.set(c.key, key.inputHash);
  }
  const revIds = candidates.flatMap((c) => (c.kind === "catalog" ? [c.revisionId] : []));
  const revs = await fetchAllChunked<number, CatalogWarmRow>(revIds, (ids, from, to) =>
    client.from("catalog_food_revisions").select(REVISION_SELECT).in("id", ids).order("id").range(from, to) as
      unknown as PromiseLike<{ data: CatalogWarmRow[] | null; error: { message: string } | null }>);
  for (const rev of revs) { const k = warmFoodCacheKey(catalogWarmFood(rev)); out.set(k.foodKey, k.inputHash); }
  return out;
}

export async function warmEatsFacets(client: SupabaseClient, userId: string, opts: WarmEatsFacetsOptions = {}): Promise<WarmEatsFacetsResult> {
  try {
    const refIds = await readPrefRefIds(client, userId, "eats");
    if (refIds.length === 0) return EMPTY;
    const refRows = await readFoodRefsChunked<{ id: string; kind: string; user_food_id: string | null; catalog_food_id: number | null }>(
      client, refIds, "id,kind,user_food_id,catalog_food_id");
    const catalogIds = [...new Set(refRows.flatMap((r) => (r.kind === "catalog" && r.catalog_food_id != null ? [r.catalog_food_id] : [])))];
    const userFoodIds = [...new Set(refRows.flatMap((r) => (r.kind === "user" && r.user_food_id != null ? [r.user_food_id] : [])))];
    const revisionIds = catalogIds.length === 0 ? [] : [...new Set([...(await activeRevisionsByFood(client, catalogIds)).values()].flat())];
    const userFoodRows = await fetchAllChunked<string, UserFoodRow>(userFoodIds, (ids, from, to) =>
      client.from("user_foods").select("id,rev,name,brand,ingredients_text").in("id", ids).eq("user_id", userId).is("deleted_at", null).order("id").range(from, to));
    const revById = new Map(userFoodRows.map((r) => [r.id, r.rev]));
    const ownedIds = userFoodIds.filter((id) => revById.has(id));
    const foods = catalogIds.length + ownedIds.length;
    if (revisionIds.length === 0 && ownedIds.length === 0) return { ...EMPTY, foods };
    const all: Candidate[] = [
      ...revisionIds.map((revisionId): Candidate => ({ kind: "catalog", key: `catalog_revision:${revisionId}`, revisionId })),
      ...ownedIds.map((userFoodId): Candidate => ({ kind: "user", key: `user_food:${userFoodId}:${revById.get(userFoodId)}`, userFoodId })),
    ].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    let expected: Map<string, string>;
    let cached: { food_key: unknown; input_hash: unknown; facet: unknown; rubric_version: unknown }[];
    try {
      expected = await expectedHashes(client, all, userFoodRows);
      cached = await fetchAllChunked(all.map((c) => c.key), (keys, from, to) =>
        client.from("food_facets").select("food_key,input_hash,facet,rubric_version")
          .in("rubric_version", rubricVersionsFor(SENTINELS)).in("facet", [...SENTINELS]).in("food_key", keys)
          .order("food_key").order("input_hash").order("facet").order("rubric_version").range(from, to));
    } catch { return { ...EMPTY, foods, errors: 1 }; }
    const held = new Map<string, Set<string>>();
    for (const r of cached) {
      if (typeof r.food_key !== "string" || !SENTINELS.includes(r.facet as Facet) || Number(r.rubric_version) !== facetRubricVersion(r.facet as Facet)) continue;
      const want = expected.get(r.food_key);
      if (want && normalizeInputHash(r.input_hash) === want) (held.get(r.food_key) ?? held.set(r.food_key, new Set()).get(r.food_key)!).add(r.facet as string);
    }
    const count = (k: string) => held.get(k)?.size ?? 0;
    const selected = all.filter((c) => count(c.key) < SENTINELS.length).sort((a, b) => count(a.key) - count(b.key)).slice(0, opts.maxFoods ?? 40);
    const catalogToWarm = selected.flatMap((c) => (c.kind === "catalog" ? [c.revisionId] : []));
    const userToWarm = selected.flatMap((c) => (c.kind === "user" ? [c.userFoodId] : []));
    let warmed = 0; let errors = 0; let stoppedEarly = false; let skippedByStop = 0;
    if (catalogToWarm.length > 0) {
      const r = await ensureCatalogRevisionFacets(catalogToWarm, { admin: client, userId, deadlineMs: opts.deadlineMs });
      warmed += r.judged; errors += r.errors; stoppedEarly = isProviderTrouble(r);
    }
    if (userToWarm.length > 0) {
      if (stoppedEarly) skippedByStop += userToWarm.length;
      else {
        const r = await ensureUserFoodFacets(userToWarm, { admin: client, userId, deadlineMs: opts.deadlineMs });
        warmed += r.judged; errors += r.errors; stoppedEarly = isProviderTrouble(r);
      }
    }
    console.info("[eats-facet-warm]", JSON.stringify({ userId, at: (opts.now ?? Date.now)(), foods, warmed, stoppedEarly }));
    return { foods, warmed, skipped: (all.length - selected.length) + skippedByStop, errors, stoppedEarly };
  } catch { return { ...EMPTY, errors: 1 }; }
}
