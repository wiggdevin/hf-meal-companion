import { requestIp } from "@/lib/server/request-ip";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPackagedCatalogSource, policyCategoriesFor, type CategorizableRevision } from "@/lib/catalog/category-map";
import { completenessText, statedTags, type CatalogIngredientRow } from "@/lib/foods/catalog-ingredients";
import { buildPortions, type Portion, type RealPortionInput } from "@/lib/foods/portions";
import type { QualityClass } from "@/lib/search/features";
import { classifyQuery, parseQuery, type PrepState } from "@/lib/search/query";
import { rerankedSearch, searchRerankEnabled } from "@/lib/search/rerank";
import { shouldAutoResolve } from "@/lib/search/thresholds";
import { HttpError } from "@/lib/server/auth";
import { namedAllergenHints, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { heldAllergenKeys } from "@/lib/policy/held-allergens";
import type { PolicyVerdict } from "@/lib/policy/constraints";
import { readAllergenChecks, readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { fetchAllChunked } from "@/lib/server/paged-read";
import { judgeFood, readVerdictProfile, type VerdictProfile } from "@/lib/server/policy-profile";
import { readKeysetPages, sortBySeq } from "@/lib/server/query-helpers";

if (typeof window !== "undefined") throw new Error("lib/server/catalog.ts is server-only and must never reach the browser bundle.");

export type CatalogSource = "fdc_foundation" | "fdc_sr_legacy" | "fdc_fndds" | "fdc_branded" | "off";
export type FoodSearchRequest = { q: string; brand?: string; prep?: PrepState; limit?: number };
type SimpleMacros = { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };
export type FoodSearchHit = {
  catalogFoodId: number; revisionId: number; description: string; brand: string | null;
  source: CatalogSource; qualityClass: QualityClass; qualityFlags: string[]; prepState: PrepState | null;
  score: number; prefStatus: "eats" | "avoid" | null; policyCategories: string[] | null; policy: PolicyVerdict;
  kcalPer100g: number | null; per100g: SimpleMacros | null; portions: Portion[]; defaultPortion: Portion | null;
};
export type FoodSearchResponse = {
  hits: FoodSearchHit[]; queryClass: "branded" | "generic";
  autoResolve: { revisionId: number; score: number; margin: number } | null; catalogVersion: string;
  /** The person avoids foods, and whether these hits are among them could not be read in full. */
  avoidUnread?: true;
};
export type FoodDetail = Omit<FoodSearchHit, "per100g" | "portions"> & {
  category: string | null; catalogVersion: string; attribution: string;
  per100g: Record<string, { amount: number | null; unit: string }>;
  portions: { id: number; description: string; gramWeight: number; isDefault: boolean }[];
  simplePer100g: SimpleMacros | null; servingPortions: Portion[];
  ingredients: { seq: number; name: string; allergenTags: string[] }[];
  allergenEvidence?: Record<string, StoredAllergenEvidence>; checkedAllergens?: string[]; heldAllergens?: string[];
  ingredientsText: string | null; ingredientsTextIsLabel: boolean; nameOnlyAllergenHints: string[];
};
export class NoActiveCatalogVersion extends HttpError {
  constructor() { super(503, "catalog_unavailable", "The food catalog is not available right now."); }
}

const SOURCE_LABEL: Record<CatalogSource, string> = {
  fdc_foundation: "Foundation Foods", fdc_sr_legacy: "SR Legacy", fdc_fndds: "FNDDS",
  fdc_branded: "Branded Foods", off: "Open Food Facts",
};
export const attributionFor = (source: CatalogSource, versionLabel: string): string =>
  source === "off" ? "Data from Open Food Facts (ODbL)" : `USDA FoodData Central — ${SOURCE_LABEL[source]} (${versionLabel})`;
export const clientIp = (req: Request): string => requestIp(req);
export function withRetryAfter(res: Response, seconds: number): Response {
  const headers = new Headers(res.headers);
  headers.set("retry-after", String(seconds));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
/** NULL = un-annotated (derive; empty stays null/undetermined), '{}' or non-empty = trust stored. A row that only the
 * pea wording knows stays null: its name still blocks a beans ban, and it says nothing about the other bans. */
export const policyCategoriesOf = (stored: string[] | null | undefined, row: CategorizableRevision): string[] | null =>
  stored ?? (policyCategoriesFor(row, false).length > 0 ? policyCategoriesFor(row) : null);
const settle = <T>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
export function refsOfEmbed(embed: unknown): string[] {
  return (Array.isArray(embed) ? embed : embed ? [embed] : [])
    .map((r) => (r as { id?: string }).id).filter((id): id is string => !!id);
}

type SearchRow = {
  catalog_food_id: number; revision_id: number; description: string; brand: string | null;
  source: CatalogSource; quality_class: QualityClass; quality_flags: string[]; prep_state: PrepState | null;
  score: number; pref_status: "eats" | "avoid" | null; category: string | null; policy_categories: string[] | null;
};
const toHit = (row: SearchRow): FoodSearchHit => ({
  catalogFoodId: row.catalog_food_id, revisionId: row.revision_id, description: row.description,
  brand: row.brand, source: row.source, qualityClass: row.quality_class, qualityFlags: row.quality_flags ?? [],
  prepState: row.prep_state, score: Number(Number(row.score).toFixed(4)), prefStatus: row.pref_status,
  policyCategories: policyCategoriesOf(row.policy_categories, { description: row.description, category: row.category }),
  policy: { verdict: "unverified" }, kcalPer100g: null, per100g: null, portions: [], defaultPortion: null,
});

/** Keyset-paged by (food_revision_id, seq) so PostgREST max_rows never truncates a split label. */
export async function allergenTagsByRevision(client: SupabaseClient, revisionIds: number[]) {
  const tags = new Map<number, string[]>();
  const rowsByRev = new Map<number, CatalogIngredientRow[]>();
  const names = new Map<number, string[]>();
  const ingredientsText = new Map<number, string>();
  const ingredientsVerbatim = new Map<number, boolean>();
  if (revisionIds.length === 0) return { tags, ingredientsText, ingredientsVerbatim, names };
  let after: { revisionId: number; seq: number } | null = null;
  type Row = { food_revision_id: number; allergen_tags: string[] | null; seq?: number | null; raw_text?: string | null; name?: string | null };
  await readKeysetPages<Row>(1000, (limit) => {
    let q = client.from("catalog_ingredients").select("food_revision_id, allergen_tags, seq, raw_text, name")
      .in("food_revision_id", revisionIds).order("food_revision_id", { ascending: true }).order("seq", { ascending: true });
    if (after) q = q.or(`food_revision_id.gt.${after.revisionId},and(food_revision_id.eq.${after.revisionId},seq.gt.${after.seq})`);
    return q.limit(limit);
  }, (page) => {
    for (const r of page) {
      tags.set(r.food_revision_id, [...(tags.get(r.food_revision_id) ?? []), ...(r.allergen_tags ?? [])]);
      if (r.seq != null && r.seq >= 1) {
        rowsByRev.set(r.food_revision_id, [...(rowsByRev.get(r.food_revision_id) ?? []),
          { seq: r.seq, name: r.name ?? "", raw_text: r.raw_text, allergen_tags: r.allergen_tags }]);
      }
      if (r.name) names.set(r.food_revision_id, [...(names.get(r.food_revision_id) ?? []), r.name]);
    }
    const last = page.at(-1);
    if (last) after = { revisionId: last.food_revision_id, seq: last.seq ?? 0 };
  }, () => { throw new HttpError(500, "policy_failed", "Ingredients could not be read."); });
  for (const [revId, rows] of rowsByRev) {
    const list = completenessText(rows);
    tags.set(revId, [...(tags.get(revId) ?? []), ...statedTags(list)]);
    if (list.text) { ingredientsText.set(revId, list.text); ingredientsVerbatim.set(revId, list.verbatim); }
  }
  return { tags, ingredientsText, ingredientsVerbatim, names };
}

const SIMPLE_CODES = ["energy_kcal", "energy_kcal_calc", "protein", "carbohydrate", "fat_total"];
type PortionNutrients = { realPortions: RealPortionInput[]; kcalPer100g: number | null; per100g: Omit<SimpleMacros, "kcal"> };

async function portionsAndNutrientsByRevision(client: SupabaseClient, revisionIds: number[]) {
  const out = new Map<number, PortionNutrients>();
  if (revisionIds.length === 0) return out;
  const [pRes, nRes] = await Promise.all([
    client.from("catalog_portions").select("food_revision_id, id, description, gram_weight, is_default, seq").in("food_revision_id", revisionIds),
    client.from("catalog_food_nutrients").select("food_revision_id, nutrient_code, amount_per_100g").in("food_revision_id", revisionIds),
  ]);
  if (pRes.error || nRes.error) throw new HttpError(500, "search_failed", "Search is unavailable right now.");
  type PRow = { food_revision_id: number; id: number; description: string | null; gram_weight: number; is_default: boolean; seq: number };
  const byP = new Map<number, PRow[]>();
  for (const r of (pRes.data ?? []) as PRow[]) byP.set(r.food_revision_id, [...(byP.get(r.food_revision_id) ?? []), r]);
  const byN = new Map<number, Record<string, number | null>>();
  for (const r of (nRes.data ?? []) as { food_revision_id: number; nutrient_code: string; amount_per_100g: number | null }[]) {
    if (!SIMPLE_CODES.includes(r.nutrient_code)) continue;
    const m = byN.get(r.food_revision_id) ?? {}; m[r.nutrient_code] = r.amount_per_100g; byN.set(r.food_revision_id, m);
  }
  for (const revId of revisionIds) {
    const n = byN.get(revId) ?? {};
    out.set(revId, {
      realPortions: sortBySeq(byP.get(revId) ?? []).map((p) => ({
        id: String(p.id), label: p.description ?? "", grams: Number(p.gram_weight), isDefault: p.is_default,
      })),
      kcalPer100g: n.energy_kcal ?? n.energy_kcal_calc ?? null,
      per100g: { protein: n.protein ?? null, carbs: n.carbohydrate ?? null, fat: n.fat_total ?? null },
    });
  }
  return out;
}

export async function refIdsByCatalogFood(client: SupabaseClient, catalogFoodIds: number[]): Promise<{ byFood: Map<number, string[]>; failed: boolean }> {
  const byFood = new Map<number, string[]>();
  if (catalogFoodIds.length === 0) return { byFood, failed: false };
  const add = (id: number, refId: string) => byFood.set(id, [...(byFood.get(id) ?? []), refId]);
  // Each page is kept as it arrives, so a failed later page does not drop an Avoid ref already read.
  const own: { catalog_food_id: number; id: string }[] = [];
  const mapped: { catalog_food_id: number; food_refs: unknown }[] = [];
  const keep = <T>(into: T[]) => (res: { data: unknown; error: { message: string } | null }) => {
    into.push(...((res.data ?? []) as T[]));
    return { data: res.data as T[] | null, error: res.error };
  };
  const [catalog, mine] = await Promise.all([
    settle(fetchAllChunked(catalogFoodIds, (ids, from, to) =>
      client.from("food_refs").select("id, catalog_food_id").eq("kind", "catalog").in("catalog_food_id", ids).order("id").range(from, to)
        .then(keep(own)))),
    settle(fetchAllChunked(catalogFoodIds, (ids, from, to) =>
      client.from("user_foods").select("catalog_food_id, food_refs ( id )").is("deleted_at", null).in("catalog_food_id", ids)
        .order("id").range(from, to).then(keep(mapped)))),
  ]);
  if (!catalog.ok) console.error("food_refs lookup for the policy failed", { error: catalog.error });
  for (const r of own) add(r.catalog_food_id, r.id);
  if (!mine.ok) console.error("mapped user_foods lookup for the policy failed", { error: mine.error });
  for (const r of mapped) {
    for (const refId of refsOfEmbed(r.food_refs)) add(r.catalog_food_id, refId);
  }
  return { byFood, failed: !catalog.ok || !mine.ok };
}

/** The refs that carry an Avoid mark, read in chunks and pages: one product can map to more own foods than one request holds. */
export async function avoidMarkedRefs(client: SupabaseClient, refIds: string[], userId?: string): Promise<Set<string>> {
  const rows = await fetchAllChunked<string, { food_ref_id: string }>(refIds, (ids, from, to) => {
    const marks = client.from("user_food_prefs").select("food_ref_id").eq("status", "avoid").in("food_ref_id", ids);
    return (userId ? marks.eq("user_id", userId) : marks).order("food_ref_id").range(from, to);
  });
  return new Set(rows.map((row) => row.food_ref_id));
}
/**
 * Avoid marks that reach a catalog food other than through its own ref: a mapped own food, or a family-wide mark by name.
 * The caller holds `refIds` against the profile's avoid list, so these reads need not wait for the profile.
 */
export async function otherAvoidMarks(
  client: SupabaseClient, userId: string, catalogFoodId: number, description: string,
): Promise<{ refIds: string[]; avoid: boolean; unread: boolean }> {
  try {
    const [mapped, family] = await Promise.all([
      (async () => {
        const refs = await refIdsByCatalogFood(client, [catalogFoodId]);
        const ids = refs.byFood.get(catalogFoodId) ?? [];
        const marked = await avoidMarkedRefs(client, ids, userId).catch(() => null);
        return { ids, avoid: Boolean(marked?.size), unread: refs.failed || marked === null };
      })(),
      (async () => {
        const norm = await client.rpc("food_name_norm", { p_name: description });
        if (norm.error || typeof norm.data !== "string" || !norm.data) return { avoid: false, unread: Boolean(norm.error) };
        const mark = await client.from("food_membership_revisions").select("status")
          .eq("user_id", userId).eq("name_norm", norm.data).maybeSingle();
        return { avoid: (mark.data as { status?: string } | null)?.status === "avoid", unread: Boolean(mark.error) };
      })(),
    ]);
    return { refIds: mapped.ids, avoid: mapped.avoid || family.avoid, unread: mapped.unread || family.unread };
  } catch (error) {
    console.error("avoid mark lookup failed", { error });
    return { refIds: [], avoid: false, unread: true };
  }
}

export async function activeVersionLabel(client: SupabaseClient): Promise<string> {
  const { data, error } = await client.from("catalog_versions").select("version_label")
    .eq("is_active", true).order("imported_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !data) throw new NoActiveCatalogVersion();
  return (data as { version_label: string }).version_label;
}

const judgeCatalogFood = (
  profile: VerdictProfile, refIds: string[], avoidUnread: boolean, hasTags: boolean, tags: string[], nameHints: string[],
  allergenEvidence: Record<string, StoredAllergenEvidence>, checkedAllergens: string[],
  ingredientsText: string | null, ingredientsTextIsLabel: boolean,
  row: { description: string; brand: string | null; source: CatalogSource; policyCategories: string[] | null; prefStatus: "eats" | "avoid" | null },
): PolicyVerdict => {
  const policy = judgeFood(profile, {
    foodRefId: refIds.find((id) => profile.avoid_food_ref_ids.includes(id)) ?? refIds[0] ?? null,
    allergenTags: hasTags || nameHints.length > 0 ? [...tags, ...nameHints] : null,
    allergenEvidence, checkedAllergens, ingredientsText, ingredientsTextIsLabel,
    foodName: row.description, foodBrand: row.brand, packaged: isPackagedCatalogSource(row.source),
    category: row.policyCategories, rowRead: true,
    onEatsList: row.prefStatus === "eats", onAvoidList: row.prefStatus === "avoid",
  });
  return avoidUnread && policy.verdict === "allowed" ? { ...policy, verdict: "unverified" } : policy;
};

export async function searchFoods(
  client: SupabaseClient, req: FoodSearchRequest, userId: string, opts: { profile?: VerdictProfile } = {},
): Promise<FoodSearchResponse> {
  const parsed = parseQuery(req.q);
  const brand = req.brand ?? parsed.brand;
  const prep = req.prep && req.prep !== "unknown" ? req.prep : parsed.prep;
  const limit = Math.min(25, Math.max(1, req.limit ?? 25));
  const runSearch = async (q: string) => {
    const { data, error } = await client.rpc("catalog_search", { p_q: q, p_brand: brand ?? null, p_prep: prep ?? null, p_limit: limit });
    if (error) throw new HttpError(500, "search_failed", "Search is unavailable right now.");
    return (data ?? []) as SearchRow[];
  };
  const [version, searched] = await Promise.all([settle(activeVersionLabel(client)), settle(rerankedSearch(parsed.raw, runSearch, searchRerankEnabled()))]);
  if (!version.ok) throw version.error;
  if (!searched.ok) throw searched.error;
  const hits = searched.value.rows.map(toHit);
  const revIds = hits.map((h) => h.revisionId);
  const revKeys = revIds.map((id) => `catalog_revision:${id}`);
  const [profile, ingredients, refs, evidence, checks, servings] = await Promise.all([
    opts.profile ?? readVerdictProfile(client, userId), allergenTagsByRevision(client, revIds),
    refIdsByCatalogFood(client, hits.map((h) => h.catalogFoodId)),
    readAllergenEvidence(client, revKeys), readAllergenChecks(client, null, revKeys),
    portionsAndNutrientsByRevision(client, revIds),
  ]);
  const avoidUnread = refs.failed && profile.avoid_food_ref_ids.length > 0;
  for (const hit of hits) {
    const key = `catalog_revision:${hit.revisionId}`;
    const serving = servings.get(hit.revisionId);
    const kcalPer100g = serving?.kcalPer100g ?? null;
    Object.assign(hit, buildPortions(serving?.realPortions ?? [], kcalPer100g),
      { kcalPer100g, per100g: serving ? { kcal: kcalPer100g, ...serving.per100g } : null });
    const nameHints = namedAllergenHints((ingredients.names.get(hit.revisionId) ?? []).join(", "), profile.avoid_allergens);
    hit.policy = judgeCatalogFood(profile, refs.byFood.get(hit.catalogFoodId) ?? [], avoidUnread, ingredients.tags.has(hit.revisionId),
      ingredients.tags.get(hit.revisionId) ?? [], nameHints, evidence.get(key) ?? {}, checks.get(key) ?? [],
      ingredients.ingredientsText.get(hit.revisionId) ?? null, ingredients.ingredientsVerbatim.get(hit.revisionId) ?? true, hit);
  }
  const queryClass = classifyQuery({ ...parsed, brand: brand ?? null });
  const autoResolve = shouldAutoResolve(hits, queryClass)
    ? { revisionId: hits[0].revisionId, score: hits[0].score, margin: Number((hits[0].score - hits[1].score).toFixed(4)) } : null;
  return { hits, queryClass, autoResolve, catalogVersion: version.value, ...(avoidUnread ? { avoidUnread } : {}) };
}

const DETAIL_SELECT = `id, catalog_food_id, description, brand, category, policy_categories, prep_state, quality_class, quality_flags,
  catalog_foods!inner ( source ), catalog_food_nutrients ( nutrient_code, amount_per_100g, catalog_nutrients ( unit ) ),
  catalog_portions ( id, description, gram_weight, is_default, seq ), catalog_ingredients ( seq, name, allergen_tags, raw_text )`;
type DetailRow = {
  id: number; catalog_food_id: number; description: string; brand: string | null; category: string | null;
  policy_categories: string[] | null; prep_state: PrepState | null; quality_class: QualityClass; quality_flags: string[];
  catalog_foods: { source: CatalogSource };
  catalog_food_nutrients: { nutrient_code: string; amount_per_100g: number | null; catalog_nutrients: { unit: string } | null }[];
  catalog_portions: { id: number; description: string; gram_weight: number; is_default: boolean; seq: number }[];
  catalog_ingredients: { seq: number; name: string; allergen_tags: string[]; raw_text: string | null }[];
};

/** Throws on read failure so Avoid marks never vanish; family Avoid wins and favor_rev is not inherited. */
async function prefStatusFor(client: SupabaseClient, catalogFoodId: number, description: string): Promise<"eats" | "avoid" | null> {
  const failed = () => new HttpError(500, "detail_failed", "That food could not be read right now.");
  const [ref, norm] = await Promise.all([
    client.from("food_refs").select("user_food_prefs ( status )").eq("kind", "catalog").eq("catalog_food_id", catalogFoodId).maybeSingle(),
    client.rpc("food_name_norm", { p_name: description }),
  ]);
  if (ref.error || norm.error) throw failed();
  const prefs = (ref.data as { user_food_prefs?: { status: "eats" | "avoid" }[] } | null)?.user_food_prefs;
  const own = prefs?.length ? prefs[0].status : null;
  if (own === "avoid" || typeof norm.data !== "string" || !norm.data) return own;
  const family = await client.from("food_membership_revisions").select("status, rev, favor_rev").eq("name_norm", norm.data).maybeSingle();
  if (family.error) throw failed();
  const mark = family.data as { status: string | null; rev: number; favor_rev: number | null } | null;
  if (mark?.status === "avoid") return "avoid";
  return own === "eats" || (mark?.status === "eats" && mark.favor_rev !== mark.rev) ? "eats" : null;
}

export async function getFoodDetail(
  client: SupabaseClient, id: number, userId: string, opts: { catalogVersion?: string; profile?: VerdictProfile } = {},
): Promise<FoodDetail> {
  const [version, { data, error }] = await Promise.all([
    opts.catalogVersion === undefined ? settle(activeVersionLabel(client)) : Promise.resolve({ ok: true as const, value: opts.catalogVersion }),
    client.from("catalog_food_revisions").select(DETAIL_SELECT).eq("catalog_food_id", id).eq("is_active", true).maybeSingle(),
  ]);
  if (!version.ok) throw version.error;
  if (error) throw new HttpError(500, "detail_failed", "That food could not be read right now.");
  if (!data) throw new HttpError(404, "not_found", "No active revision for that food.");
  const row = data as unknown as DetailRow;
  const per100g: FoodDetail["per100g"] = Object.fromEntries((row.catalog_food_nutrients ?? [])
    .map((n) => [n.nutrient_code, { amount: n.amount_per_100g, unit: n.catalog_nutrients?.unit ?? "" }]));
  const kcalPer100g = per100g.energy_kcal?.amount ?? per100g.energy_kcal_calc?.amount ?? null;
  const simplePer100g: SimpleMacros = {
    kcal: kcalPer100g, protein: per100g.protein?.amount ?? null,
    carbs: per100g.carbohydrate?.amount ?? null, fat: per100g.fat_total?.amount ?? null,
  };
  const portions = sortBySeq(row.catalog_portions ?? []).map((p) => ({
    id: p.id, description: p.description, gramWeight: p.gram_weight, isDefault: p.is_default,
  }));
  const { portions: servingPortions, defaultPortion } = buildPortions(
    portions.map((p) => ({ id: String(p.id), label: p.description ?? "", grams: p.gramWeight, isDefault: p.isDefault })), kcalPer100g);
  const revKey = `catalog_revision:${row.id}`;
  const [prefStatus, profile, refs, evidence, checks] = await Promise.all([
    prefStatusFor(client, row.catalog_food_id, row.description), opts.profile ?? readVerdictProfile(client, userId),
    refIdsByCatalogFood(client, [row.catalog_food_id]), readAllergenEvidence(client, [revKey]), readAllergenChecks(client, null, [revKey]),
  ]);
  const allergenEvidence = evidence.get(revKey) ?? {};
  const checkedAllergens = checks.get(revKey) ?? [];
  const ingredients = sortBySeq(row.catalog_ingredients ?? []).map((i) => ({ seq: i.seq, name: i.name, allergenTags: i.allergen_tags ?? [] }));
  const list = completenessText((row.catalog_ingredients ?? []).filter((i) => i.seq >= 1));
  const nameHints = namedAllergenHints(ingredients.map((i) => i.name).join(", "), profile.avoid_allergens);
  const policyCategories = policyCategoriesOf(row.policy_categories, { description: row.description, category: row.category });
  const source = row.catalog_foods.source;
  return {
    catalogFoodId: row.catalog_food_id, revisionId: row.id, description: row.description, brand: row.brand,
    source, qualityClass: row.quality_class, qualityFlags: row.quality_flags ?? [], prepState: row.prep_state,
    score: 0, prefStatus, allergenEvidence, checkedAllergens, heldAllergens: heldAllergenKeys(allergenEvidence),
    policy: judgeCatalogFood(profile, refs.byFood.get(row.catalog_food_id) ?? [],
      refs.failed && profile.avoid_food_ref_ids.length > 0, ingredients.length > 0,
      [...ingredients.flatMap((i) => i.allergenTags), ...statedTags(list)], nameHints, allergenEvidence, checkedAllergens,
      list.text, list.verbatim, { description: row.description, brand: row.brand, source, policyCategories, prefStatus }),
    ingredientsText: list.text, ingredientsTextIsLabel: list.verbatim, nameOnlyAllergenHints: nameHints,
    category: row.category, policyCategories, catalogVersion: version.value,
    attribution: attributionFor(source, version.value),
    per100g, simplePer100g, kcalPer100g, portions, servingPortions, defaultPortion, ingredients,
  };
}
