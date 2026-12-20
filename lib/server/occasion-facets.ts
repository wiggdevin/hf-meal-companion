import "server-only";
/** Reads cached v2 occasion facets while the calibration gate is open; gate shut or read failures abstain. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { warmFoodCacheKey } from "@/lib/foods/facet-keys";
import { OCCASION_FACETS } from "@/lib/foods/facet-vocabulary";
import { facetCacheKey, readFacets, type FacetCacheKey } from "@/lib/foods/facets";
import { MEAL_OCCASIONS, OCCASION_FACET_OF, occasionFacetGate, type MealOccasion, type OccasionGate } from "@/lib/foods/occasion-gate";
import { facetOccasionScore } from "@/lib/meals/facet-affinity";
import { adminClient } from "@/lib/server/admin";
import { activeRevisionsByFood } from "@/lib/server/log-evidence";
import { fetchAllChunked } from "@/lib/server/paged-read";

export type OccasionFacetFood = { id: string; kind: "user_food"; userFoodId: string } | { id: string; kind: "catalog"; catalogFoodId: number };
export type OccasionFacetScores = Record<string, Partial<Record<MealOccasion, number>>>;
export type OccasionFacetEvidence = { status: "abstain" | "open"; reason?: string; hashPart: string; scores: OccasionFacetScores; errors: number };
export type OccasionFacetDeps = { gate?: OccasionGate; admin?: SupabaseClient; readFacets?: typeof readFacets;
  activeRevisionsByFood?: typeof activeRevisionsByFood };
type UserFoodRow = { id: string; rev: number; name: string; brand: string | null; ingredients_text: string | null };
const REVISION_SELECT = "id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default)";
async function resolveKeys(active: boolean, load: (keys: Map<string, FacetCacheKey>) => Promise<void>) {
  const keys = new Map<string, FacetCacheKey>();
  if (!active) return { keys, errors: 0 };
  try { await load(keys); return { keys, errors: 0 }; } catch { return { keys, errors: 1 }; }
}
export async function occasionFacetEvidence(
  admin: SupabaseClient | null, userId: string, foods: readonly OccasionFacetFood[], deps: OccasionFacetDeps = {},
): Promise<OccasionFacetEvidence> {
  const gate = deps.gate ?? occasionFacetGate();
  if (!gate.open) return { status: "abstain", reason: gate.reason, hashPart: "abstain", scores: {}, errors: 0 };
  const hashPart = `facets:${gate.calibrationId}`;
  if (!foods.length) return { status: "open", hashPart, scores: {}, errors: 0 };
  let db: SupabaseClient;
  try { db = admin ?? deps.admin ?? adminClient(); } catch { return { status: "open", hashPart, scores: {}, errors: 1 }; }
  const userFoods = foods.filter((f): f is Extract<OccasionFacetFood, { kind: "user_food" }> => f.kind === "user_food");
  const catalogFoods = foods.filter((f): f is Extract<OccasionFacetFood, { kind: "catalog" }> => f.kind === "catalog");
  const [own, catalog] = await Promise.all([
    resolveKeys(userFoods.length > 0, async (keys) => {
      // Explicit user_id filter because db is the service-role client.
      const data = await fetchAllChunked<string, UserFoodRow>([...new Set(userFoods.map((f) => f.userFoodId))], (ids, from, to) =>
        db.from("user_foods").select("id,rev,name,brand,ingredients_text").in("id", ids)
          .eq("user_id", userId).is("deleted_at", null).order("id").range(from, to));
      const rows = new Map(data.map((r) => [r.id, r]));
      for (const food of userFoods) {
        const r = rows.get(food.userFoodId);
        if (r) keys.set(food.id, warmFoodCacheKey({
          identity: { kind: "user_food", id: r.id, rev: r.rev }, name: r.name, brand: r.brand, ingredientsText: r.ingredients_text }));
      }
    }),
    resolveKeys(catalogFoods.length > 0, async (keys) => {
      const active = await (deps.activeRevisionsByFood ?? activeRevisionsByFood)(db, [...new Set(catalogFoods.map((f) => f.catalogFoodId))]);
      const revisionOf = new Map([...active].map(([foodId, ids]) => [foodId, Math.max(...ids)])); // Newest active revision only.
      const revisionIds = [...new Set(revisionOf.values())];
      if (!revisionIds.length) return;
      const data = await fetchAllChunked<number, CatalogWarmRow>(revisionIds, (ids, from, to) =>
        db.from("catalog_food_revisions").select(REVISION_SELECT).in("id", ids).order("id").range(from, to) as
          unknown as PromiseLike<{ data: CatalogWarmRow[] | null; error: { message: string } | null }>);
      const byRevision = new Map(data.map((r) => [r.id, warmFoodCacheKey(catalogWarmFood(r))]));
      for (const food of catalogFoods) {
        const key = byRevision.get(revisionOf.get(food.catalogFoodId) as number);
        if (key) keys.set(food.id, key);
      }
    }),
  ]);
  const keys = new Map([...own.keys, ...catalog.keys]);
  const cached = await (deps.readFacets ?? readFacets)(
    [...new Map([...keys.values()].map((key) => [facetCacheKey(key), key])).values()], OCCASION_FACETS, db);
  const scores: OccasionFacetScores = {};
  for (const food of foods) {
    const key = keys.get(food.id);
    const judgments = key ? cached.get(facetCacheKey(key)) : undefined;
    if (!judgments) continue;
    const ownScores: Partial<Record<MealOccasion, number>> = {};
    for (const occasion of MEAL_OCCASIONS) {
      const score = facetOccasionScore(judgments[OCCASION_FACET_OF[occasion]]?.p, gate.thresholds[occasion]);
      if (score !== null) ownScores[occasion] = score;
    }
    if (Object.keys(ownScores).length) scores[food.id] = ownScores;
  }
  return { status: "open", hashPart, scores, errors: own.errors + catalog.errors + cached.errors };
}
