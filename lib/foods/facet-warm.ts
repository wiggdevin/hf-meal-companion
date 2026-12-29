import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { JEV_MODEL } from "@/lib/ai/models";
import { facetPayload } from "@/lib/ai/payloads";
import { systemOne, type NoulAnswer } from "@/lib/ai/typesafe";
import { catalogWarmFood, type CatalogWarmRow, type FacetWarmFood, statedTags } from "@/lib/foods/catalog-ingredients";
import { FACETS, type Facet } from "@/lib/foods/facets";
import { looksLikeCompleteList } from "@/lib/policy/allergens";
import { avoidedAllergensFor, recordAllergenEvidence } from "@/lib/server/allergen-evidence";
import { foodKey, inputHash, warmFoodHashInput, type FacetFoodInput } from "@/lib/foods/facet-keys";
import { facetRubricVersion, rubricVersionsFor } from "@/lib/foods/facet-vocabulary";
import { adminClient } from "@/lib/server/admin";
import { fetchAllChunked } from "@/lib/server/paged-read";

export type { FacetWarmFood } from "@/lib/foods/catalog-ingredients";
export const FACET_PROVIDER_TOKEN_LIMIT = 32_000;
export const FACET_BATCH_TOKEN_LIMIT = FACET_PROVIDER_TOKEN_LIMIT / 2;
const DEFAULT_DEADLINE_MS = 3_000;
const USER_FIELD_MAX = { name: 160, brand: 120, ingredientsText: 4_000 } as const;

export type EnsureFacetsOptions = { admin?: SupabaseClient; userId?: string; deadlineMs?: number; dryRun?: boolean };
export type FacetBatchPlan = { foods: number; questions: number; estimatedTokens: number };
export type EnsureFacetsResult = {
  foods: number; judged: number; skipped: number; unknown: number; writes: number; errors: number;
  batches: FacetBatchPlan[]; retryableUnknown: number;
  nonRetryable: { foodKey: string; unknown: number; reason: "oversized" }[];
  allergenEvidence?: { written: number; errors: number; coverage: number };
};
type PreparedFood = { food: FacetWarmFood; foodKey: string; inputHash: string; missing: Facet[] };
type Batch = { foods: PreparedFood[]; payload: ReturnType<typeof facetPayload>; bindings: Record<string, { food: PreparedFood; facet: Facet }>; estimatedTokens: number };
type ExistingRow = { food_key: unknown; input_hash: unknown; facet: unknown; rubric_version: unknown };
type UserFoodWarmRow = { id: string; user_id: string; name: string; brand: string | null; ingredients_text: string | null; rev: number; kind?: string; allergen_tags?: string[] | null };

const rowKey = (food: PreparedFood, facet: Facet) => `${food.foodKey}\0${food.inputHash}\0${facet}`;
const normalHash = (v: string) => (v.startsWith("\\x") ? v.toLowerCase() : `\\x${v.toLowerCase()}`);
const emptyResult = (): EnsureFacetsResult => ({ foods: 0, judged: 0, skipped: 0, unknown: 0, writes: 0, errors: 0, batches: [], retryableUnknown: 0, nonRetryable: [] });
const finalResult = (r: EnsureFacetsResult): EnsureFacetsResult => {
  r.retryableUnknown = Math.max(0, r.unknown - r.nonRetryable.reduce((t, i) => t + i.unknown, 0));
  return r;
};
const failedResult = (foods: number) => finalResult({ ...emptyResult(), foods, unknown: foods * FACETS.length, errors: 1 });
export const estimateFacetRequestTokens = (value: unknown): number => Math.ceil(Buffer.byteLength(JSON.stringify(value), "utf8") / 4);

/** Warm missing food facets off the interactive path; failures return counts without throwing. */
export async function ensureFacets(foods: readonly FacetWarmFood[], opts: EnsureFacetsOptions = {}): Promise<EnsureFacetsResult> {
  const unique = new Map<string, PreparedFood>();
  for (const food of foods) {
    const key = foodKey(food.identity);
    const hash = inputHash(warmFoodHashInput(food));
    if (!unique.has(`${key}\0${hash}`)) unique.set(`${key}\0${hash}`, { food, foodKey: key, inputHash: hash, missing: [] });
  }
  const prepared = [...unique.values()];
  const result = { ...emptyResult(), foods: prepared.length, unknown: prepared.length * FACETS.length };
  if (!prepared.length) return finalResult(result);

  let admin: SupabaseClient;
  try {
    admin = opts.admin ?? adminClient();
    const existing = await existingFacets(admin, prepared);
    if (existing === null) return finalResult({ ...result, errors: 1 });
    for (const item of prepared) {
      item.missing = FACETS.filter((facet) => !existing.has(rowKey(item, facet)));
      result.skipped += FACETS.length - item.missing.length;
    }
  } catch { return finalResult({ ...result, errors: 1 }); }

  const { batches, oversized } = makeBatches(prepared.filter((item) => item.missing.length > 0));
  result.batches = batches.map((b) => ({ foods: b.foods.length, questions: Object.keys(b.payload.questions).length, estimatedTokens: b.estimatedTokens }));
  result.nonRetryable = oversized.map((item) => ({ foodKey: item.foodKey, unknown: item.missing.length, reason: "oversized" }));
  result.errors += oversized.length;
  result.unknown -= result.skipped;
  if (opts.dryRun) return finalResult(result);
  // Daily spend brake requires an accounting userId.
  if (!batches.length || !opts.userId) return finalResult(await withEvidence(admin, prepared, { ...result, errors: result.errors + (batches.length ? 1 : 0) }, opts.userId));

  for (const batch of batches) {
    try {
      const answers = await systemOne(batch.payload, { deadlineMs: opts.deadlineMs ?? DEFAULT_DEADLINE_MS, userId: opts.userId });
      const rows = answers ? rowsFromAnswers(batch, answers as Record<string, NoulAnswer>) : [];
      if (!rows.length) { result.errors += 1; continue; }
      const { error } = await admin.from("food_facets").upsert(rows, { onConflict: "food_key,input_hash,facet,rubric_version", ignoreDuplicates: true });
      if (error) { result.errors += 1; continue; }
      result.judged += rows.length; result.writes += rows.length; result.unknown -= rows.length;
    } catch { result.errors += 1; }
  }
  return finalResult(await withEvidence(admin, prepared, result, opts.userId));
}

async function withEvidence(admin: SupabaseClient, prepared: readonly PreparedFood[], result: EnsureFacetsResult, userId?: string): Promise<EnsureFacetsResult> {
  try {
    const avoidedFixed = userId ? await avoidedAllergensFor(admin, userId) : undefined;
    const recorded = await recordAllergenEvidence(admin, prepared.map((item) => ({
      foodKey: item.foodKey, userId: item.food.identity.kind === "user_food" ? item.food.ownerUserId ?? null : null,
      ingredientsText: item.food.ingredientsText, labelComplete: item.food.labelComplete === true,
      tags: item.food.allergenTags ?? null, foodName: item.food.name, foodBrand: item.food.brand,
    })), avoidedFixed);
    const coverage = prepared.length ? recorded.withEvidence / prepared.length : 0;
    console.info("[allergen-coverage]", JSON.stringify({ userId: userId ?? null, foods: prepared.length, withEvidence: recorded.withEvidence, coverage: Math.round(coverage * 1000) / 1000 }));
    return { ...result, allergenEvidence: { written: recorded.written, errors: recorded.errors, coverage } };
  } catch { return { ...result, allergenEvidence: { written: 0, errors: 1, coverage: 0 } }; }
}

async function warmByIds<T extends string | number>(idsInput: readonly T[], opts: EnsureFacetsOptions, load: (admin: SupabaseClient, ids: T[]) => Promise<FacetWarmFood[] | null>): Promise<EnsureFacetsResult> {
  const ids = [...new Set(idsInput)];
  if (!ids.length) return emptyResult();
  try {
    const admin = opts.admin ?? adminClient();
    const foods = await load(admin, ids);
    if (!foods) return failedResult(ids.length);
    const missing = ids.length - foods.length;
    const result = await ensureFacets(foods, { ...opts, admin });
    return missing ? finalResult({ ...result, foods: result.foods + missing, unknown: result.unknown + missing * FACETS.length, errors: result.errors + missing }) : result;
  } catch { return failedResult(ids.length); }
}

export const ensureCatalogRevisionFacets = (revisionIds: readonly number[], opts: EnsureFacetsOptions) =>
  warmByIds(revisionIds, opts, async (admin, ids) => {
    const { data, error } = await admin.from("catalog_food_revisions")
      .select("id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default)").in("id", ids);
    return error ? null : ((data ?? []) as unknown as CatalogWarmRow[]).map(catalogWarmFood);
  });

export const ensureUserFoodFacets = (userFoodIds: readonly string[], opts: EnsureFacetsOptions) => {
  if (!opts.userId) return Promise.resolve(failedResult(new Set(userFoodIds).size));
  const ownerId = opts.userId;
  return warmByIds(userFoodIds, opts, async (admin, ids) => {
    const { data, error } = await admin.from("user_foods").select("id,user_id,name,brand,ingredients_text,rev,kind,allergen_tags")
      .in("id", ids).eq("user_id", ownerId).is("deleted_at", null);
    if (error) return null;
    return ((data ?? []) as UserFoodWarmRow[]).map((r): FacetWarmFood => ({
      identity: { kind: "user_food", id: r.id, rev: r.rev }, name: r.name, brand: r.brand,
      ingredientsText: r.ingredients_text, ownerUserId: r.user_id,
      labelComplete: r.kind === "label_scan" && looksLikeCompleteList(r.ingredients_text), allergenTags: [...(r.allergen_tags ?? []), ...statedTags({ text: r.ingredients_text, verbatim: r.kind === "label_scan" })],
    }));
  });
};

async function existingFacets(admin: SupabaseClient, foods: readonly PreparedFood[]): Promise<Set<string> | null> {
  let data: ExistingRow[];
  try {
    data = await fetchAllChunked<PreparedFood, ExistingRow>(foods, (chunk, from, to) => admin
      .from("food_facets").select("food_key,input_hash,facet,rubric_version")
      .in("rubric_version", rubricVersionsFor(FACETS))
      .in("food_key", [...new Set(chunk.map((i) => i.foodKey))])
      .in("input_hash", [...new Set(chunk.map((i) => i.inputHash))])
      .order("food_key").order("input_hash").order("facet").order("rubric_version").range(from, to));
  } catch { return null; }
  const wanted = new Set(foods.flatMap((i) => FACETS.map((f) => rowKey(i, f))));
  const found = new Set<string>();
  for (const row of data) {
    if (typeof row.food_key !== "string" || typeof row.input_hash !== "string" || typeof row.facet !== "string"
      || !(FACETS as readonly string[]).includes(row.facet) || Number(row.rubric_version) !== facetRubricVersion(row.facet as Facet)) continue;
    const key = `${row.food_key}\0${normalHash(row.input_hash)}\0${row.facet}`;
    if (wanted.has(key)) found.add(key);
  }
  return found;
}

const providerFood = (food: FacetWarmFood): FacetFoodInput => food.identity.kind !== "user_food"
  ? warmFoodHashInput(food)
  : { name: food.name.slice(0, USER_FIELD_MAX.name), brand: food.brand ? food.brand.slice(0, USER_FIELD_MAX.brand) : null, ingredientsText: food.ingredientsText ?? null };

function batchFor(foods: PreparedFood[]): Batch {
  const payload = facetPayload({ foods: foods.map((item) => ({ food: providerFood(item.food), facets: FACETS })) });
  const bindings: Batch["bindings"] = {};
  foods.forEach((item, index) => { for (const facet of item.missing) bindings[`food_${index}__${facet}`] = { food: item, facet }; });
  return { foods, payload, bindings, estimatedTokens: estimateFacetRequestTokens({ state: payload.state, model: JEV_MODEL, questions: payload.questions }) };
}

function makeBatches(foods: readonly PreparedFood[]): { batches: Batch[]; oversized: PreparedFood[] } {
  const batches: Batch[] = [], oversized: PreparedFood[] = [];
  let pending: PreparedFood[] = [];
  for (const food of foods) {
    // Never truncate user ingredient lists: truncated text can hide an allergen.
    if (food.food.identity.kind === "user_food" && (food.food.ingredientsText?.length ?? 0) > USER_FIELD_MAX.ingredientsText) {
      oversized.push(food); continue;
    }
    const trial = batchFor([...pending, food]);
    if (trial.estimatedTokens <= FACET_BATCH_TOKEN_LIMIT) { pending = trial.foods; continue; }
    if (pending.length) batches.push(batchFor(pending));
    if (batchFor([food]).estimatedTokens > FACET_BATCH_TOKEN_LIMIT) { oversized.push(food); pending = []; }
    else pending = [food];
  }
  if (pending.length) batches.push(batchFor(pending));
  return { batches, oversized };
}

function rowsFromAnswers(batch: Batch, answers: Record<string, NoulAnswer>) {
  const rows: Record<string, unknown>[] = [];
  for (const [id, binding] of Object.entries(batch.bindings)) {
    const p = answers[id]?.noul;
    if (!Number.isFinite(p) || p < 0 || p > 1) continue;
    rows.push({
      food_key: binding.food.foodKey, input_hash: binding.food.inputHash, facet: binding.facet,
      rubric_version: facetRubricVersion(binding.facet), p: Math.round(p * 1000) / 1000,
      model: JEV_MODEL, user_id: binding.food.food.ownerUserId ?? null,
    });
  }
  return rows;
}
