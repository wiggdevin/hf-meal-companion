import type { SupabaseClient } from "@supabase/supabase-js";
import type { ComposedItem } from "@/lib/coach/compose";
import type { SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import type { Facet } from "@/lib/foods/facet-vocabulary";
import type { StoredMealRole, SuggestionEvidence, SuggestionFoodEvidence } from "@/lib/coach/suggest-evidence-types";
import { facetRulesFor } from "@/lib/policy/facet-rules";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { suggestionFoodIdentity, suggestionItemsOutcome } from "@/lib/coach/suggest-verdict";
import { fetchByKeyChunks } from "@/lib/server/paged-read";

export { policyReasonWords, suggestionFoodIdentity, suggestionItemsOutcome, suggestionItemsVerdict, type CandidateOutcome } from "@/lib/coach/suggest-verdict";
export type { StoredMealRole, SuggestionEvidence, SuggestionFoodEvidence } from "@/lib/coach/suggest-evidence-types";
export { asksForNoCook } from "@/lib/coach/no-cook-wish";

export type SuggestionEvidenceOptions = { needsNoCook: boolean; facets?: readonly Facet[]; client?: SupabaseClient };
export type SuggestionEvidencePort = (userId: string, items: readonly ComposedItem[], options: SuggestionEvidenceOptions) => Promise<SuggestionEvidence>;
export type SuggestionFilterResult = { candidates: SuggestionCandidate[]; blocked: number; unverified: number; requiresPreparation: number };

export function filterSuggestionCandidates(
  candidates: readonly SuggestionCandidate[], evidence: SuggestionEvidence, profile: ConstraintProfile, needsNoCook: boolean,
): SuggestionFilterResult {
  const kept: SuggestionCandidate[] = [];
  let blocked = 0, unverified = 0, requiresPreparation = 0;
  for (const candidate of candidates) {
    const outcome = suggestionItemsOutcome(candidate.meal.items, evidence, profile, needsNoCook);
    if (outcome === "allowed") kept.push(candidate);
    else if (outcome === "requires_preparation") requiresPreparation += 1;
    else if (outcome === "unverified") unverified += 1;
    else blocked += 1;
  }
  return { candidates: kept, blocked, unverified, requiresPreparation };
}

export async function loadSuggestionEvidence(
  userId: string, items: readonly Pick<ComposedItem, "foodRefId" | "catalogFoodRevisionId">[], options: SuggestionEvidenceOptions,
): Promise<SuggestionEvidence> {
  const revisionIds = [...new Set(items.map((i) => i.catalogFoodRevisionId).filter((id): id is number => id !== null))];
  const refIds = [...new Set(items.map((i) => i.foodRefId))];
  try {
    const [adminMod, catalogMod, keyMod, facetsMod, profileMod, categoryMod, evidenceMod, starterMod, starterEvMod, logEvMod, serverCatalogMod] =
      await Promise.all([
        import("@/lib/server/admin"), import("@/lib/foods/catalog-ingredients"), import("@/lib/foods/facet-keys"),
        import("@/lib/foods/facets"), import("@/lib/profile/onboarding-state"), import("@/lib/catalog/category-map"),
        import("@/lib/server/allergen-evidence"), import("@/lib/foods/starter-attestation"),
        import("@/lib/foods/starter-evidence"), import("@/lib/server/log-evidence"), import("@/lib/server/catalog"),
      ]);
    const admin = options.client ?? adminMod.adminClient();
    const [settings, prefRows, revisionRows, refRows] = await Promise.all([
      admin.from("user_settings").select("diet_prefs").eq("user_id", userId).maybeSingle(),
      fetchByKeyChunks<string, PrefRow>(refIds, (batch) =>
        admin.from("user_food_prefs").select("food_ref_id,status,role,no_cook").eq("user_id", userId).in("food_ref_id", batch)),
      revisionsById(admin, revisionIds),
      fetchByKeyChunks<string, RefRow>(refIds, (batch) => admin.from("food_refs")
        .select("id,kind,user_food_id,catalog_food_id,user_foods(id,user_id,name,brand,ingredients_text,allergen_tags,rev,kind,catalog_food_id,deleted_at,per_100g)")
        .in("id", batch)),
    ]);
    if (settings.error) return unavailable();
    // Judge unpinned catalog items against their active revision, matching /api/log/commit.
    const unpinned = new Set(items.filter((i) => i.catalogFoodRevisionId === null).map((i) => i.foodRefId));
    const unpinnedCatalog = refRows.filter((r) => r.kind === "catalog" && r.catalog_food_id != null && unpinned.has(r.id));
    const activeByFood = await logEvMod.activeRevisionsByFood(admin, [...new Set(unpinnedCatalog.map((r) => r.catalog_food_id as number))]);
    const activeByRef = new Map(unpinnedCatalog.flatMap((r) => {
      const active = activeByFood.get(r.catalog_food_id as number)?.[0];
      return active === undefined ? [] : [[r.id, active] as const];
    }));
    const extra = await revisionsById(admin, [...new Set(activeByRef.values())].filter((id) => !revisionIds.includes(id)));
    const revisionFor = (food: (typeof items)[number]) => food.catalogFoodRevisionId ?? activeByRef.get(food.foodRefId) ?? null;
    const rawFlags = (settings.data as { diet_prefs?: { flags?: unknown } } | null)?.diet_prefs?.flags;
    const preferenceFlags = profileMod.normalizePreferenceFlags(Array.isArray(rawFlags) ? rawFlags.filter((f): f is string => typeof f === "string") : []);
    const neededFacets = [...new Set(["human_food" as const, ...(options.needsNoCook ? ["requires_preparation" as const] : []), ...facetRulesFor(preferenceFlags).map((r) => r.facet), ...(options.facets ?? [])])];
    const prefByRef = new Map(prefRows.map((row) => [row.food_ref_id, row]));
    const catalogPrepared = [...revisionRows, ...extra].map((row) => {
      const warm = catalogMod.catalogWarmFood(row);
      const key = { foodKey: keyMod.foodKey(warm.identity), inputHash: keyMod.inputHash({ name: warm.name, brand: warm.brand, description: warm.category, preparation: warm.serving, ingredientsText: warm.ingredientsText }) };
      return { row, key, cacheKey: facetsMod.facetCacheKey(key) };
    });
    const userPrepared = refRows.flatMap((ref) => {
      if (ref.kind !== "user") return [];
      const row = one(ref.user_foods);
      if (!row || row.user_id !== userId || row.id !== ref.user_food_id || row.deleted_at) return [];
      const key = { foodKey: keyMod.foodKey({ kind: "user_food" as const, id: row.id, rev: row.rev }), inputHash: keyMod.inputHash({ name: row.name, brand: row.brand, ingredientsText: row.ingredients_text }) };
      return [{ ref, row, key, cacheKey: facetsMod.facetCacheKey(key) }];
    });
    const prepared = [...catalogPrepared, ...userPrepared];
    const foodKeys = prepared.map((item) => item.key.foodKey);
    const [cached, storedEvidence, checks] = await Promise.all([
      facetsMod.readFacets(prepared.map((item) => item.key), neededFacets, admin),
      evidenceMod.readAllergenEvidence(admin, foodKeys),
      evidenceMod.readAllergenChecks(admin, userId, foodKeys),
    ]);
    if (cached.errors > 0 || checks.failed === true) return unavailable();

    const byIdentity: Record<string, SuggestionFoodEvidence> = {};
    const commonFacts = (foodKey: string, cacheKey: string, foodRefId: string) => {
      const pref = prefByRef.get(foodRefId);
      return {
        allergenEvidence: storedEvidence.get(foodKey) ?? {}, checkedAllergens: checks.get(foodKey) ?? [],
        facets: cached.get(cacheKey) ?? {}, noCook: typeof pref?.no_cook === "boolean" ? pref.no_cook : null,
        onEatsList: pref?.status === "eats", onAvoidList: pref?.status === "avoid",
        role: (pref?.role === "protein" || pref?.role === "carb" || pref?.role === "fat" ? pref.role : null) as StoredMealRole | null,
      };
    };
    for (const item of catalogPrepared) {
      const completeness = catalogMod.completenessText((item.row.catalog_ingredients ?? []).filter((i) => i.seq >= 1));
      const tags = item.row.catalog_ingredients ? [...new Set([...item.row.catalog_ingredients.flatMap((i) => i.allergen_tags ?? []), ...catalogMod.statedTags(completeness)])] : null;
      const packaged = categoryMod.isPackagedCatalogSource(one(item.row.catalog_foods)?.source ?? null);
      const policyCategories = serverCatalogMod.policyCategoriesOf(item.row.policy_categories, item.row);
      for (const matching of items.filter((food) => revisionFor(food) === item.row.id)) {
        if (userPrepared.some((u) => u.ref.id === matching.foodRefId)) continue;
        byIdentity[suggestionFoodIdentity(matching)] = {
          allergenTags: tags, ingredientsText: completeness.text, ingredientsTextIsLabel: completeness.verbatim,
          foodName: item.row.description, foodBrand: item.row.brand, packaged, policyCategories,
          ...commonFacts(item.key.foodKey, item.cacheKey, matching.foodRefId),
        };
      }
    }
    for (const item of userPrepared) {
      const matching = items.find((food) => food.foodRefId === item.ref.id);
      if (!matching) continue;
      const facts: SuggestionFoodEvidence = {
        allergenTags: item.row.allergen_tags ? [...item.row.allergen_tags, ...catalogMod.statedTags({ text: item.row.ingredients_text, verbatim: item.row.kind === "label_scan" })] : null,
        ingredientsText: item.row.ingredients_text,
        ingredientsTextIsLabel: item.row.kind === "label_scan", foodName: item.row.name, foodBrand: item.row.brand,
        packaged: item.row.kind === "label_scan", policyCategories: null,
        ...commonFacts(item.key.foodKey, item.cacheKey, matching.foodRefId),
      };
      const starter = await starterMod.verifiedStarterForUserFood(userId, item.row);
      byIdentity[suggestionFoodIdentity(matching)] = starter ? starterEvMod.starterSuggestionEvidence(starter, facts) : facts;
    }
    return { status: "ready", preferenceFlags, byIdentity };
  } catch { return unavailable(); }
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const REVISION_SELECT = "id,description,brand,category,policy_categories,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default),catalog_foods(source)";
const revisionsById = (admin: SupabaseClient, ids: readonly number[]) =>
  fetchByKeyChunks<number, RevisionRow>(ids, (batch) => admin.from("catalog_food_revisions").select(REVISION_SELECT).in("id", batch) as unknown as PromiseLike<{ data: RevisionRow[] | null; error: { message: string } | null }>);
const unavailable = (): SuggestionEvidence => ({ status: "unavailable", preferenceFlags: [], byIdentity: {} });

type PrefRow = { food_ref_id: string; status: "eats" | "avoid"; role: unknown; no_cook: unknown };
type RevisionRow = {
  id: number; description: string; brand: string | null; category: string | null;
  policy_categories: string[] | null; prep_state: string | null;
  catalog_ingredients: { seq: number; name: string; raw_text?: string | null; allergen_tags?: string[] | null }[];
  catalog_portions: { seq: number; description: string | null; is_default: boolean }[];
  catalog_foods?: { source: string } | { source: string }[] | null;
};
type UserFoodRow = {
  id: string; user_id: string; name: string; brand: string | null; ingredients_text: string | null;
  allergen_tags: string[] | null; catalog_food_id: number | null; deleted_at: string | null;
  per_100g: Record<string, unknown> | null; rev: number; kind: string;
};
type RefRow = { id: string; kind: "catalog" | "user"; user_food_id: string | null; catalog_food_id: number | null; user_foods: UserFoodRow | UserFoodRow[] | null };
