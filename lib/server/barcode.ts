/** Barcode resolution: normalize -> cache -> negative cache (7d) -> OFF (3s head start) -> FDC -> write. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BarcodeMatch, BarcodeRequest, BarcodeResponse } from "@/lib/barcode/client";
import { normalizeGtin } from "@/lib/barcode/gtin";
import { fetchFdcBranded } from "@/lib/catalog/fdc";
import { fdcBrandedToRevision } from "@/lib/catalog/fdc-map";
import { fetchOffProduct, isProviderFailure } from "@/lib/catalog/off";
import { offToRevision, type RevisionDraft } from "@/lib/catalog/off-map";
import { completenessText } from "@/lib/foods/catalog-ingredients";
import { HttpError } from "@/lib/server/auth";
import { attributionFor, otherAvoidMarks, type CatalogSource } from "@/lib/server/catalog";
import { policyEvidence, scannedAllergenFacts, scannedAllergenTags } from "@/lib/server/barcode-policy";
import { writeProviderRevision } from "@/lib/server/catalog-writer";
import { judgeFood, readVerdictProfile, type VerdictProfile } from "@/lib/server/policy-profile";
import { cancellableWait, mintCatalogFoodRef, sortBySeq } from "@/lib/server/query-helpers";

export const NEGATIVE_CACHE_DAYS = 7;
export const OFF_HEAD_START_MS = 3_000;
export const REFRESH_AFTER_DAYS = 90;
const DAY_MS = 86_400_000;
const QUALITY_RANK: Record<string, number> = { analytical: 0, survey: 1, label: 2, crowd: 3 };
const REVISION_SELECT = `id, catalog_food_id, description, brand, category, policy_categories, quality_class, quality_flags,
  catalog_versions!inner ( version_label, imported_at ), catalog_food_nutrients ( nutrient_code, amount_per_100g ),
  catalog_portions ( id, description, gram_weight, is_default, seq ), catalog_ingredients ( seq, name, allergen_tags, raw_text )`;

export type ProviderDeps = {
  fetchOff?: typeof fetchOffProduct; fetchFdc?: typeof fetchFdcBranded;
  now?: () => Date; onOutbound?: () => Promise<void>; scheduleRefresh?: (gtin14: string) => void;
};
type RevisionRow = {
  id: number; catalog_food_id: number; description: string; brand: string | null; category: string | null;
  policy_categories: string[] | null; quality_class: BarcodeMatch["qualityClass"]; quality_flags: string[];
  catalog_versions: { version_label: string; imported_at: string };
  catalog_food_nutrients: { nutrient_code: string; amount_per_100g: number | null }[];
  catalog_portions: { id: number; description: string; gram_weight: number; is_default: boolean; seq: number }[];
  catalog_ingredients: { seq: number; name: string; allergen_tags: string[] | null; raw_text: string | null }[];
};
type LookupRow = { status: string; attempts: number; last_fetched_at: string };

async function assembleMatch(
  client: SupabaseClient, userId: string, profile: VerdictProfile,
  input: Omit<BarcodeMatch, "foodRefId" | "attribution" | "policy"> & {
    category: string | null; policyCategories: string[] | null | undefined;
    factsText: string | null; verbatim: boolean; ingredientCount: number; versionLabel: string;
  },
): Promise<BarcodeMatch> {
  const [refRes, facts] = await Promise.all([
    mintCatalogFoodRef(client, userId, input.catalogFoodId),
    scannedAllergenFacts(client, userId, profile, input.revisionId, input.factsText, input.allergenTags, input.verbatim),
  ]);
  if (refRes.error || !refRes.data) throw new HttpError(500, "food_ref_failed", "That product could not be prepared for logging.");
  const foodRefId = refRes.data;
  const [pref, marks] = await Promise.all([
    client.from("user_food_prefs").select("status").eq("user_id", userId).eq("food_ref_id", foodRefId).maybeSingle(),
    otherAvoidMarks(client, userId, input.catalogFoodId, input.description),
  ]);
  const s = (pref.data as { status?: string } | null)?.status;
  const prefStatus = marks.avoid || marks.refIds.some((id) => profile.avoid_food_ref_ids.includes(id)) ? "avoid" : s === "eats" || s === "avoid" ? s : null;
  const evidence = policyEvidence({ foodRefId, prefStatus, description: input.description, category: input.category,
    policyCategories: input.policyCategories, qualityFlags: input.qualityFlags, ingredientCount: input.ingredientCount, allergenTags: input.allergenTags });
  const policy = judgeFood(profile, { ...evidence, ...facts, foodName: input.description, foodBrand: input.brand, packaged: true });
  return {
    foodRefId, catalogFoodId: input.catalogFoodId, revisionId: input.revisionId, description: input.description,
    brand: input.brand, source: input.source, qualityClass: input.qualityClass, qualityFlags: input.qualityFlags,
    per100g: input.per100g, portions: input.portions, ingredientsText: input.ingredientsText, allergenTags: input.allergenTags,
    attribution: attributionFor(input.source, input.versionLabel),
    // The food may be on Avoid when that list cannot be read.
    policy: (pref.error || marks.unread) && policy.verdict === "allowed" ? { ...policy, verdict: "unverified" } : policy,
  };
}

function toMatch(client: SupabaseClient, userId: string, profile: VerdictProfile, row: RevisionRow, source: CatalogSource) {
  const per100g = Object.fromEntries((row.catalog_food_nutrients ?? []).map((n) => [n.nutrient_code, n.amount_per_100g]));
  const ingredients = sortBySeq(row.catalog_ingredients ?? []);
  const list = completenessText(ingredients.filter((i) => i.seq >= 1));
  return assembleMatch(client, userId, profile, {
    catalogFoodId: row.catalog_food_id, revisionId: row.id, description: row.description, brand: row.brand,
    source, category: row.category, policyCategories: row.policy_categories, qualityClass: row.quality_class,
    qualityFlags: row.quality_flags ?? [], per100g,
    portions: sortBySeq(row.catalog_portions ?? []).map((p) => ({ id: p.id, description: p.description, gramWeight: Number(p.gram_weight), isDefault: p.is_default })),
    ingredientsText: ingredients.find((i) => i.seq === 1)?.raw_text ?? null, factsText: list.text, verbatim: list.verbatim,
    ingredientCount: ingredients.length, allergenTags: scannedAllergenTags(ingredients, profile.avoid_allergens),
    versionLabel: row.catalog_versions.version_label,
  });
}

const rank = (a: { row: RevisionRow; at: string | null }, b: { row: RevisionRow; at: string | null }) =>
  (QUALITY_RANK[a.row.quality_class] - QUALITY_RANK[b.row.quality_class]) || (Date.parse(b.at ?? "") - Date.parse(a.at ?? ""));

async function cachedMatches(client: SupabaseClient, userId: string, profile: VerdictProfile, gtin14: string, now: Date) {
  const { data: barcodeData } = await client.from("catalog_barcodes").select("catalog_food_id, source, published_at").eq("gtin14", gtin14);
  const barcodes = (barcodeData ?? []) as { catalog_food_id: number; source: CatalogSource; published_at: string | null }[];
  if (barcodes.length === 0) return { matches: [] as BarcodeMatch[], stale: false };
  const { data: revData } = await client.from("catalog_food_revisions").select(REVISION_SELECT)
    .in("catalog_food_id", barcodes.map((b) => b.catalog_food_id)).eq("is_active", true);
  const ids = new Set(barcodes.map((b) => b.catalog_food_id));
  const paired = ((revData ?? []) as unknown as RevisionRow[]).filter((r) => ids.has(r.catalog_food_id)).map((row) => {
    const b = barcodes.find((x) => x.catalog_food_id === row.catalog_food_id);
    return { row, at: b?.published_at ?? null, source: b?.source ?? "off" };
  }).sort(rank).slice(0, 3);
  const stale = paired.some((p) => now.getTime() - Date.parse(p.row.catalog_versions.imported_at) > REFRESH_AFTER_DAYS * DAY_MS);
  return { matches: await Promise.all(paired.map((p) => toMatch(client, userId, profile, p.row, p.source))), stale };
}

type Attempt = { ok: true; source: "off" | "fdc_branded"; draft: RevisionDraft } | { ok: false; source: "off" | "fdc_branded"; status: number | "timeout" | null };
function attempt(source: "off" | "fdc_branded", gtin14: string, fetchedAt: string, deps: ProviderDeps) {
  const controller = new AbortController();
  const call = source === "off"
    ? (deps.fetchOff ?? fetchOffProduct)(gtin14, { signal: controller.signal }).then((r) => isProviderFailure(r) ? { failure: r.status } : { mapped: offToRevision(r, fetchedAt) })
    : (deps.fetchFdc ?? fetchFdcBranded)(gtin14, { signal: controller.signal }).then((r) => isProviderFailure(r) ? { failure: r.status } : { mapped: fdcBrandedToRevision(r, fetchedAt) });
  const answer = call.then((r): Attempt => {
    if ("failure" in r) return { ok: false, source, status: r.failure ?? null };
    if ("reject" in r.mapped) return { ok: false, source, status: 404 };
    return { ok: true, source, draft: { ...r.mapped, sourceId: gtin14 } };
  }, (): Attempt => ({ ok: false, source, status: null }));
  return { answer, cancel: () => controller.abort() };
}

async function fetchDraft(gtin14: string, now: Date, deps: ProviderDeps): Promise<
  { source: "off" | "fdc_branded"; draft: RevisionDraft } | { failed: (number | "timeout" | null)[] }
> {
  const fetchedAt = now.toISOString();
  const off = attempt("off", gtin14, fetchedAt, deps);
  const wait = cancellableWait(OFF_HEAD_START_MS);
  const first = await Promise.race([off.answer, wait.done.then(() => null)]);
  wait.cancel();
  if (first?.ok) return { source: first.source, draft: first.draft };
  const fdc = attempt("fdc_branded", gtin14, fetchedAt, deps);
  if (first) {
    const only = await fdc.answer;
    return only.ok ? { source: only.source, draft: only.draft } : { failed: [first.status, only.status] };
  }
  const winner = await Promise.race([off.answer, fdc.answer]);
  if (winner.ok) { (winner.source === "off" ? fdc : off).cancel(); return { source: winner.source, draft: winner.draft }; }
  const other = await (winner.source === "off" ? fdc : off).answer;
  if (other.ok) return { source: other.source, draft: other.draft };
  const both = await Promise.all([off.answer, fdc.answer]);
  return { failed: both.map((a) => (a.ok ? null : a.status)) };
}

const isOutage = (s: number | "timeout" | null) => s !== null && s !== 404;
const recordLookup = (admin: SupabaseClient, gtin14: string, prior: LookupRow | null, status: "hit" | "miss" | "error", source: "off" | "fdc_branded" | null, httpStatus: number | null, now: Date) =>
  admin.from("catalog_barcode_lookups").upsert({ gtin14, status, source, http_status: httpStatus, attempts: (prior?.attempts ?? 0) + 1, last_fetched_at: now.toISOString() });
async function recordFailure(admin: SupabaseClient, gtin14: string, prior: LookupRow | null, failed: (number | "timeout" | null)[], now: Date) {
  await recordLookup(admin, gtin14, prior, failed.some(isOutage) ? "error" : "miss", null, typeof failed[0] === "number" ? failed[0] : null, now);
  return failed.length > 0 && failed.every(isOutage);
}

export async function resolveBarcode(
  client: SupabaseClient, admin: SupabaseClient, userId: string, req: BarcodeRequest, deps: ProviderDeps = {},
): Promise<BarcodeResponse> {
  const gtin14 = normalizeGtin(req.gtin);
  if (gtin14 === null) throw new HttpError(400, "invalid_gtin", "That is not a barcode we can read.");
  const now = (deps.now ?? (() => new Date()))();
  const profile = await readVerdictProfile(client, userId, now);
  const cached = await cachedMatches(client, userId, profile, gtin14, now);
  if (cached.matches.length > 0) {
    if (cached.stale) deps.scheduleRefresh?.(gtin14);
    return cached.matches.length === 1
      ? { status: "resolved", gtin14, cached: true, match: cached.matches[0] }
      : { status: "ambiguous", gtin14, cached: true, matches: cached.matches };
  }
  const { data: lookupData } = await client.from("catalog_barcode_lookups").select("status, attempts, last_fetched_at").eq("gtin14", gtin14).maybeSingle();
  const prior = lookupData as LookupRow | null;
  if (prior?.status === "miss" && now.getTime() - Date.parse(prior.last_fetched_at) < NEGATIVE_CACHE_DAYS * DAY_MS) {
    return { status: "not_found", gtin14, searchHint: req.hint ?? {} };
  }
  await deps.onOutbound?.();
  const fetched = await fetchDraft(gtin14, now, deps);
  if ("failed" in fetched) {
    if (await recordFailure(admin, gtin14, prior, fetched.failed, now)) {
      throw new HttpError(503, "upstream_unavailable", "The food databases are not answering. Try again in a minute.");
    }
    return { status: "not_found", gtin14, searchHint: req.hint ?? {} };
  }
  const written = await writeProviderRevision(admin, fetched.source, gtin14, fetched.draft, userId);
  await recordLookup(admin, gtin14, prior, "hit", fetched.source, 200, now);
  // The providers can take seconds: a rule saved meanwhile must judge what they answered.
  const current = await readVerdictProfile(client, userId, now);
  const { data } = await client.from("catalog_food_revisions").select(REVISION_SELECT).eq("id", written.revisionId).maybeSingle();
  const match = data ? await toMatch(client, userId, current, data as unknown as RevisionRow, fetched.source)
    : await assembleMatch(client, userId, current, {
      catalogFoodId: written.catalogFoodId, revisionId: written.revisionId, description: fetched.draft.description,
      brand: fetched.draft.brand ?? null, source: fetched.source, category: fetched.draft.category,
      policyCategories: fetched.draft.policyCategories, qualityClass: fetched.draft.qualityClass,
      qualityFlags: fetched.draft.qualityFlags ?? [], per100g: { ...(fetched.draft.per100g ?? {}) }, portions: [],
      ingredientsText: fetched.draft.ingredientsText, factsText: fetched.draft.ingredientsText ?? null, verbatim: true,
      ingredientCount: fetched.draft.ingredients?.length ?? 0,
      allergenTags: [...new Set(fetched.draft.ingredients?.flatMap((i) => i.allergenTags ?? []) ?? [])],
      versionLabel: written.versionLabel,
    });
  return { status: "resolved", gtin14, cached: false, match };
}

export async function refreshBarcode(admin: SupabaseClient, userId: string, gtin14: string, deps: ProviderDeps = {}): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  try {
    await deps.onOutbound?.();
    const fetched = await fetchDraft(gtin14, now, deps);
    if ("failed" in fetched) { await recordFailure(admin, gtin14, null, fetched.failed, now); return; }
    await writeProviderRevision(admin, fetched.source, gtin14, fetched.draft, userId);
    await recordLookup(admin, gtin14, null, "hit", fetched.source, 200, now);
  } catch { /* stale data stands */ }
}
