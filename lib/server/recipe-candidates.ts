import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPackagedCatalogSource, policyCategoriesFor } from "@/lib/catalog/category-map";
import { getCatalogRecipe, getPinnedRecipeRevisions, searchCatalog } from "@/lib/recipe-catalog/repository";
import { hasUnjudgedLine } from "@/lib/recipes/unjudged-line";
import type { CatalogRecipe, RecipeCandidate, RecipeEligibility, RecipeSearch } from "@/lib/recipe-catalog/types";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import type { RecipeTaste } from "@/lib/recipes/taste-join";
import { recipeEligibility, withRecipeEligibility, type RecipeEligibilityInput } from "@/lib/recipes/eligibility";
import type { RuleMark } from "@/lib/types";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { HttpError } from "@/lib/server/auth";
import { policyCategoriesOf } from "@/lib/server/catalog";
import { readAllergenChecks, readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { avoidedFoodDbIds, avoidRefMatches, knownNamesOf, readAvoidMarks } from "@/lib/server/avoid-list";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { readPrefRefIds } from "@/lib/server/query-helpers";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { EMPTY_PROFILE, type PolicyEvidence } from "@/lib/policy/constraints";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { facetCacheKey, readFacets } from "@/lib/foods/facets";
import { foodKey, inputHash } from "@/lib/foods/facet-keys";
import { FOOD_DB } from "@/lib/food-db";
import { resolvePilotCatalogRevisions } from "@/lib/server/recipe-pilot-identity";

const FOOD_BY_ID = new Map(FOOD_DB.map((food) => [food.id, food]));
const NOT_A_RULE = new Set(["not_published", "rights", "incomplete_recipe", "incomplete_ingredient"]);
const RULE_BLOCKS = new Set(["avoid_list", "policy_block", "custom_cuisine"]);
const UNCHECKED = "This recipe could not be checked against your current food rules.";
const REVIEW_RULES = "Review your food rules in Foods › Avoids to check this recipe.";
const SUBSTITUTED = "A substituted ingredient has not been checked against your current food rules.";
const POLICY_UNAVAILABLE = "Your food rules could not be checked. Try again shortly.";
export type SelectionRuleMarks = Map<string, RuleMark | null> & {
  preferenceFlags?: string[];
  /** Pinned revisions' methods by revision id; Cook on Today reads these, never current. */
  steps?: Map<string, { seq: number; text: string }[]>;
};
export type AccountRecipeCandidates = {
  candidates: RecipeCandidate[]; noResultReasons: string[]; exactMatch: boolean;
  taste?: RecipeTaste; rulesFingerprint: string; preferenceFlags: string[];
};
export type MarkedRecipe = RecipeCandidate & { ruleMark: RuleMark | null };
export type MarkedRecipeCandidates = {
  candidates: MarkedRecipe[]; noResultReasons: string[]; exactMatch: boolean;
  rulesFingerprint: string | null; preferenceFlags?: string[];
};
/** Optional account taste read; must never reject, and is bounded by TASTE_DEADLINE_MS. */
export type TasteRead = () => Promise<RecipeTaste | undefined>;
export const TASTE_DEADLINE_MS = 1500;
type Revision = CatalogWarmRow & {
  catalog_food_id: number; policy_categories: string[] | null;
  catalog_foods?: { source: string | null } | { source: string | null }[] | null;
};
/** Same flag normalization as selection GET and eligible-food paths. */
export function recipeFlagsFrom(dietPrefs: unknown): PolicyPreferenceFlag[] {
  const raw = (dietPrefs as { flags?: unknown } | null | undefined)?.flags;
  return normalizePreferenceFlags(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []) as PolicyPreferenceFlag[];
}
function revisionSource(row: Revision): string | null {
  const value = row.catalog_foods; return (Array.isArray(value) ? value[0] : value)?.source ?? null;
}
const policyUnavailable = (cause?: unknown) => new HttpError(503, "recipe_policy_unavailable", POLICY_UNAVAILABLE, cause ? { cause } : undefined);
const check = (error: { message: string } | null) => { if (error) throw policyUnavailable(error); };
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** The refs and names behind avoided food refs. When only the mapped products cannot be looked up, the
 *  names already read still block, and `partial` says that nothing may be cleared. */
const avoidMatches = (client: SupabaseClient, userId: string, refIds: readonly string[]) =>
  avoidRefMatches(client, userId, refIds).then((found) => ({ ...found, partial: false }), (cause: unknown) => {
    const names = knownNamesOf(cause);
    if (!names.length) throw cause;
    return { names, catalogRefIds: [] as string[], partial: true };
  });
async function readAvoid(client: SupabaseClient, userId: string) {
  try {
    const [refIds, marks] = await Promise.all([readPrefRefIds(client, userId, "avoid"), readAvoidMarks(client, userId)]);
    const found = await avoidMatches(client, userId, refIds);
    return { refIds: [...new Set([...refIds, ...found.catalogRefIds])], names: [...new Set([...found.names, ...marks])], partial: found.partial };
  } catch (cause) { throw policyUnavailable(cause); }
}

async function revisionEvidence(client: SupabaseClient, userId: string, recipes: readonly CatalogRecipe[]) {
  const ids = new Set<number>();
  const dbIds = new Set<string>();
  for (const recipe of recipes) for (const item of recipe.ingredients) {
    if (item.catalogFoodRevisionId !== null) ids.add(item.catalogFoodRevisionId);
    else if (item.foodDbId) dbIds.add(item.foodDbId);
  }
  const out = new Map<number, Partial<PolicyEvidence>>();
  let sourceMapped: Awaited<ReturnType<typeof resolvePilotCatalogRevisions>>;
  try { sourceMapped = await resolvePilotCatalogRevisions(client, [...dbIds]); } catch (cause) { throw policyUnavailable(cause); }
  const mappedDb = new Map([...sourceMapped].map(([id, identity]) => [id, identity.revisionId]));
  const allIds = [...new Set([...ids, ...mappedDb.values()])];
  if (!allIds.length) return { byRevision: out, mappedDb };
  const keys = allIds.map((id) => `catalog_revision:${id}`);
  const [rows, stored, checked] = await Promise.all([
    client.from("catalog_food_revisions")
      .select("id,catalog_food_id,description,brand,category,prep_state,policy_categories,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default),catalog_foods(source)")
      .in("id", allIds),
    readAllergenEvidence(client, keys), readAllergenChecks(client, userId, keys),
  ]);
  check(rows.error);
  const warm = ((rows.data ?? []) as unknown as Revision[]).map(catalogWarmFood);
  const warmById = new Map(warm.map((food) => [food.identity.id, food]));
  const facetKeyByFood = new Map(warm.map((food) => {
    const key = foodKey(food.identity);
    return [key, { foodKey: key, inputHash: inputHash({
      name: food.name, brand: food.brand, description: food.category, preparation: food.serving, ingredientsText: food.ingredientsText,
    }) }] as const;
  }));
  const facets = await readFacets([...facetKeyByFood.values()]);
  // Degraded checks or facet reads fail closed so no proof/fingerprint is built from partial rules.
  if (checked.failed || facets.errors > 0) throw policyUnavailable();
  for (const row of (rows.data ?? []) as Revision[]) {
    const key = `catalog_revision:${row.id}`;
    const facetKey = facetKeyByFood.get(key);
    const food = warmById.get(row.id);
    out.set(row.id, {
      category: policyCategoriesOf(row.policy_categories, { description: row.description, category: row.category }),
      foodName: row.description,
      // Branded/packaged catalog rows are never cleared as plain whole foods.
      foodBrand: row.brand ?? null,
      packaged: isPackagedCatalogSource(revisionSource(row)),
      ingredientsText: food?.ingredientsText ?? null,
      ingredientsTextIsLabel: food?.labelComplete === true,
      allergenTags: food?.allergenTags ?? [],
      allergenEvidence: stored.get(key) ?? {}, checkedAllergens: checked.get(key) ?? [],
      ...(facetKey && facets.has(facetCacheKey(facetKey)) ? { facets: facets.get(facetCacheKey(facetKey)) } : {}),
    });
  }
  return { byRevision: out, mappedDb };
}

async function accountContext(client: SupabaseClient, userId: string, recipes: readonly CatalogRecipe[], asOf: Date) {
  const review = await getRuleReviewStatus(client, userId);
  if (review.required) throw new HttpError(409, "rule_review_required", "Review your existing food rules before getting recipe suggestions.");
  const [policy, marked, stars, foodStars, settings, evidence] = await Promise.all([
    readPolicyProfile(client, userId, asOf), readAvoid(client, userId),
    client.from("favorites_catalog_recipes").select("recipe_id").eq("user_id", userId).is("deleted_at", null),
    client.from("favorites_foods").select("food_ref_id").eq("user_id", userId).is("deleted_at", null),
    client.from("user_settings").select("diet_prefs,rev").eq("user_id", userId).maybeSingle(),
    revisionEvidence(client, userId, recipes),
  ]);
  for (const res of [stars, foodStars, settings]) check(res.error);
  const ruled = await avoidMatches(client, userId, policy.profile.avoid_food_ref_ids).catch((cause) => { throw policyUnavailable(cause); });
  const avoid = { refIds: [...new Set([...marked.refIds, ...ruled.catalogRefIds])], names: [...new Set([...marked.names, ...ruled.names])] };
  const foodDbIds = avoidedFoodDbIds(avoid.names);
  const diet = readDietFlags(settings.data?.diet_prefs);
  const flags = recipeFlagsFrom(settings.data?.diet_prefs);
  const forRecipe = (recipe: CatalogRecipe): RecipeEligibilityInput => ({
    profile: policy.profile, explicitAvoidFoodRefIds: avoid.refIds, explicitAvoidNames: avoid.names,
    explicitAvoidFoodDbIds: foodDbIds, preferenceFlags: flags,
    evidenceBySeq: Object.fromEntries(recipe.ingredients.map((item) => {
      const rev = item.catalogFoodRevisionId ?? evidence.mappedDb.get(item.foodDbId ?? "");
      const food = item.foodDbId ? FOOD_BY_ID.get(item.foodDbId) : undefined;
      const bundled = rev === undefined && food && !food.sr.startsWith("label:")
        ? policyCategoriesFor({ description: food.sr, category: food.category }) : undefined;
      return [item.seq, rev !== undefined ? evidence.byRevision.get(rev) ?? {} : bundled ? { category: bundled } : {}];
    })),
  });
  const rulesFingerprint = fingerprint({
    day: asOf.toISOString().slice(0, 10), policyRevision: policy.rev, profile: policy.profile,
    settingsRevision: settings.data?.rev ?? 0, flags: [...flags].sort(), avoidIds: [...avoid.refIds].sort(),
    avoidNames: [...avoid.names].sort(), avoidFoodDbIds: foodDbIds,
    evidence: [...evidence.byRevision.entries()].sort(([a], [b]) => a - b),
    mappedDb: [...evidence.mappedDb.entries()].sort(),
  });
  // Attach pinned revision descriptions so diet badges judge pinned food names, not just authored wording.
  const withCatalogNames = <R extends CatalogRecipe>(recipe: R): R => ({
    ...recipe,
    ingredients: recipe.ingredients.map((item) => {
      const name = item.catalogFoodRevisionId === null ? undefined : evidence.byRevision.get(item.catalogFoodRevisionId)?.foodName;
      return typeof name === "string" && name.trim() ? { ...item, catalogFoodName: name } : item;
    }),
  });
  return {
    forRecipe, rulesFingerprint, withCatalogNames, preferenceFlags: [...flags] as string[], unread: !diet.readable || marked.partial || ruled.partial,
    favoriteRecipeIds: (stars.data ?? []).map((row) => row.recipe_id),
    favoriteFoodRefIds: (foodStars.data ?? []).map((row) => row.food_ref_id),
  };
}
/** When some rules cannot be read (diet choices, mapped products) a recipe keeps its blocks and is never cleared. */
const held = <R extends RecipeCandidate>(recipe: R): R => ({ ...recipe, eligibility: {
  status: recipe.eligibility.status === "eligible" ? "unknown" : recipe.eligibility.status,
  reasons: [...recipe.eligibility.reasons, { code: "rules_unavailable", message: UNCHECKED }],
} });
const unreadRules = () => policyUnavailable(new Error("diet choices or mapped products unreadable"));
function boundedTaste(readTaste?: TasteRead): Promise<RecipeTaste | undefined> {
  if (!readTaste) return Promise.resolve(undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), TASTE_DEADLINE_MS); });
  return Promise.race([readTaste(), late]).finally(() => clearTimeout(timer));
}
function rankFound(recipes: CatalogRecipe[], search: RecipeSearch, account: Awaited<ReturnType<typeof accountContext>>, taste?: RecipeTaste) {
  return findRecipeCandidates(recipes, search, account.forRecipe, {
    favoriteRecipeIds: account.favoriteRecipeIds, favoriteFoodRefIds: account.favoriteFoodRefIds,
    usualFoodRefIds: [], ...(taste ? { taste } : {}),
  });
}
const rulesUnreadMark = (error: unknown): RuleMark => ({
  verdict: "unknown", reason: error instanceof HttpError && error.code === "rule_review_required" ? REVIEW_RULES : UNCHECKED,
});
function uncheckedRecipe(recipe: CatalogRecipe, mark: RuleMark): MarkedRecipe {
  const own = recipeEligibility(recipe, { profile: EMPTY_PROFILE });
  return { ...recipe, ruleMark: mark, eligibility: {
    status: own.status === "eligible" ? "unknown" : own.status,
    reasons: [...own.reasons, { code: "rules_unavailable", message: mark.reason }],
  } };
}
export async function loadRecipeCandidates(
  client: SupabaseClient, userId: string, search: RecipeSearch, asOf: Date = new Date(), readTaste?: TasteRead,
): Promise<AccountRecipeCandidates> {
  const recipes = await searchCatalog(client, search);
  const [account, taste] = await Promise.all([accountContext(client, userId, recipes, asOf), boundedTaste(readTaste)]);
  if (account.unread) throw unreadRules();
  const found = rankFound(recipes, search, account, taste);
  return {
    candidates: found.candidates.map(account.withCatalogNames), noResultReasons: found.noResultReasons,
    exactMatch: found.exactMatch, rulesFingerprint: account.rulesFingerprint,
    preferenceFlags: account.preferenceFlags, ...(taste ? { taste } : {}),
  };
}
export async function loadMarkedRecipeCandidates(
  client: SupabaseClient, userId: string, search: RecipeSearch, asOf: Date = new Date(), readTaste?: TasteRead,
): Promise<MarkedRecipeCandidates> {
  const recipes = await searchCatalog(client, search), tasteRead = boundedTaste(readTaste);
  let account: Awaited<ReturnType<typeof accountContext>>;
  try { account = await accountContext(client, userId, recipes, asOf); } catch (error) {
    const mark = rulesUnreadMark(error), found = findRecipeCandidates(recipes, search, { profile: EMPTY_PROFILE });
    return { candidates: found.candidates.map((r) => uncheckedRecipe(r, mark)),
      noResultReasons: [mark.reason, ...found.noResultReasons], exactMatch: found.exactMatch, rulesFingerprint: null };
  }
  const found = rankFound(recipes, search, account, await tasteRead);
  if (account.unread) return { candidates: found.candidates.map((r) => withRuleMark(held(account.withCatalogNames(r)))),
    noResultReasons: [UNCHECKED, ...found.noResultReasons], exactMatch: found.exactMatch, rulesFingerprint: null };
  return { candidates: found.candidates.map((r) => withRuleMark(account.withCatalogNames(r))),
    noResultReasons: found.noResultReasons, exactMatch: found.exactMatch,
    rulesFingerprint: account.rulesFingerprint, preferenceFlags: account.preferenceFlags };
}
async function loadDetail(client: SupabaseClient, userId: string, id: string, asOf: Date, marked: boolean) {
  const recipe = await getCatalogRecipe(client, id);
  if (!recipe) return null;
  try {
    const account = await accountContext(client, userId, [recipe], asOf);
    const eligible = account.withCatalogNames(withRecipeEligibility(recipe, account.forRecipe(recipe)));
    if (account.unread) {
      if (!marked) throw unreadRules();
      return { recipe: withRuleMark(held(eligible)), rulesFingerprint: null };
    }
    return { recipe: marked ? withRuleMark(eligible) : eligible, rulesFingerprint: account.rulesFingerprint, preferenceFlags: account.preferenceFlags };
  } catch (error) {
    if (!marked) throw error;
    return { recipe: uncheckedRecipe(recipe, rulesUnreadMark(error)), rulesFingerprint: null };
  }
}
export const loadRecipeDetail = (client: SupabaseClient, userId: string, id: string, asOf: Date = new Date()) =>
  loadDetail(client, userId, id, asOf, false) as Promise<{ recipe: RecipeCandidate; rulesFingerprint: string; preferenceFlags: string[] } | null>;
export const loadMarkedRecipeDetail = (client: SupabaseClient, userId: string, id: string, asOf: Date = new Date()) =>
  loadDetail(client, userId, id, asOf, true) as Promise<{ recipe: MarkedRecipe; rulesFingerprint: string | null; preferenceFlags?: string[] } | null>;
/** Thrown by preview when rules could not be read, so no proof is stored. */
export class RecipeRulesUnchecked extends HttpError {
  constructor(readonly ruleMark: RuleMark) { super(422, "recipe_rules_unchecked", ruleMark.reason); }
}
/** Maps eligibility to one ruleMark; anything not clearly eligible with zero reasons fails closed. */
export function ruleMarkFromEligibility(eligibility: RecipeEligibility): RuleMark | null {
  const reasons = Array.isArray(eligibility?.reasons) ? eligibility.reasons : [];
  if (eligibility?.status === "eligible" && reasons.length === 0) return null;
  const blocked = reasons.find((entry) => RULE_BLOCKS.has(entry.code));
  if (blocked) return { verdict: "blocked", reason: blocked.message };
  const rule = reasons.find((entry) => !NOT_A_RULE.has(entry.code));
  if (rule) return { verdict: "unknown", reason: rule.message };
  return { verdict: "unknown", reason: reasons[0] ? `${UNCHECKED} ${reasons[0].message}` : UNCHECKED };
}
export function candidateRuleMark(recipe: RecipeCandidate, snapshot?: readonly unknown[]): RuleMark | null {
  try {
    const verdict = ruleMarkFromEligibility(recipe.eligibility);
    if (verdict !== null) return verdict;
    return snapshot !== undefined && hasUnjudgedLine(recipe, snapshot) ? { verdict: "unknown", reason: SUBSTITUTED } : null;
  } catch { return { verdict: "unknown", reason: UNCHECKED }; }
}
export const withRuleMark = <T extends RecipeCandidate>(recipe: T): T & { ruleMark: RuleMark | null } =>
  ({ ...recipe, ruleMark: candidateRuleMark(recipe) });
export async function acceptedSelectionRuleMark(
  client: SupabaseClient, userId: string,
  selection: { id: string; recipeRevisionId: string; ingredientSnapshot?: readonly unknown[] },
): Promise<{ ruleMark: RuleMark | null; preferenceFlags?: string[] }> {
  try {
    const marks = await acceptedSelectionRuleMarks(client, userId, [selection]);
    const ruleMark = marks.has(selection.id) ? marks.get(selection.id) ?? null : { verdict: "unknown" as const, reason: UNCHECKED };
    return marks.preferenceFlags ? { ruleMark, preferenceFlags: marks.preferenceFlags } : { ruleMark };
  } catch { return { ruleMark: { verdict: "unknown", reason: UNCHECKED } }; }
}
/** Judges each accepted selection's pinned revision under current rules; never throws or drops rows. */
export async function acceptedSelectionRuleMarks(
  client: SupabaseClient, userId: string,
  selections: readonly { id: string; recipeRevisionId: string; ingredientSnapshot?: readonly unknown[] }[],
  asOf: Date = new Date(),
): Promise<SelectionRuleMarks> {
  const marks: SelectionRuleMarks = new Map<string, RuleMark | null>();
  if (!selections.length) return marks;
  let recipes: CatalogRecipe[];
  let account: Awaited<ReturnType<typeof accountContext>>;
  try {
    recipes = await getPinnedRecipeRevisions(client, selections.map((row) => row.recipeRevisionId));
    marks.steps = new Map(recipes.map((r) => [r.revisionId, r.steps.map((s) => ({ seq: s.seq, text: s.text }))]));
    account = await accountContext(client, userId, recipes, asOf);
  } catch (error) {
    const reason = error instanceof HttpError && error.code === "rule_review_required" ? REVIEW_RULES : UNCHECKED;
    for (const s of selections) marks.set(s.id, { verdict: "unknown", reason });
    return marks;
  }
  if (!account.unread) marks.preferenceFlags = [...account.preferenceFlags];
  const byRevision = new Map(recipes.map((r) => [r.revisionId, r]));
  for (const selection of selections) {
    // Fail closed: unknown until eligibility and substituted-line checks both succeed.
    marks.set(selection.id, { verdict: "unknown", reason: UNCHECKED });
    const recipe = byRevision.get(selection.recipeRevisionId);
    if (!recipe) continue;
    try {
      const judged = withRecipeEligibility(recipe, account.forRecipe(recipe));
      const verdict = ruleMarkFromEligibility((account.unread ? held(judged) : judged).eligibility);
      if (verdict !== null) { marks.set(selection.id, verdict); continue; }
      marks.set(selection.id, hasUnjudgedLine(recipe, selection.ingredientSnapshot) ? { verdict: "unknown", reason: SUBSTITUTED } : null);
    } catch { /* Keep unknown mark. */ }
  }
  return marks;
}
