import { policyCategoriesFor } from "@/lib/catalog/category-map";
import type { SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import { suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { FOOD_DB } from "@/lib/food-db";
import { isOnlyHousehold } from "@/lib/foods/aisle";
import { baseFoodName } from "@/lib/foods/base-name";
import { STARTERS } from "@/lib/foods/starter";
import { starterSuggestionEvidence } from "@/lib/foods/starter-evidence";
import { universeVerdictById } from "@/lib/foods/world/admission";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { EMPTY_PROFILE, evaluatePolicy, type ConstraintProfile, type PolicyVerdict } from "@/lib/policy/constraints";
import { reasonFragment } from "@/lib/policy/reason-words";
import { unknownAllergenFragment } from "@/lib/policy/held-allergens";
import type { RuleMark } from "@/lib/types";
import { OFFERED_NAME } from "./name-key";
import { rawPurchaseName } from "./purchase-form";
import type { IngredientIdentity, ShoppingLine } from "./types";

/** `said` holds the avoided foods' whole names: "Nuts, almonds", where `names` holds only "nuts". */
export type ShoppingAvoid = { refIds: ReadonlySet<string>; names: ReadonlySet<string>; foodDbIds: ReadonlySet<string>; said?: readonly string[] };
export type ShoppingEvidence = { status: "unavailable" } | { status: "ready"; preferenceFlags: readonly PolicyPreferenceFlag[]; facts: ReadonlyMap<string, SuggestionFoodEvidence> };
/** `avoid` is null when a part of the Avoid list could not be read; `knownAvoid` then holds the parts that were. */
type ReadEvidence = { status: "ready"; preferenceFlags: readonly PolicyPreferenceFlag[]; facts: ReadonlyMap<string, SuggestionFoodEvidence> };
/** `known` is there when only the list of diet choices is damaged: what it still blocks stays blocked. */
export type ShoppingRuleContext = { profile: ConstraintProfile | null; avoid: ShoppingAvoid | null; evidence: ShoppingEvidence };
export const UNAVAILABLE_CONTEXT: ShoppingRuleContext = { profile: null, avoid: null, evidence: { status: "unavailable" } };
export type MarkableSource = { ingredientName?: string | null; [key: string]: unknown };
export type MarkableItem = { name: string; identity: IngredientIdentity | null; sources?: readonly MarkableSource[] | null }
  & Partial<Pick<ShoppingLine, "origin" | "purchaseConversionStatus">>;
/** A food the app put forward for the list, ticked by the app or by the person. The app answers for it, so what cannot be checked is said.
 * What the person typed has no identity: it is theirs, and once the rules were read only a name they block is marked.
 * When the diet settings were not read, every typed food says so; soap and paper towels are not foods. */
export const isOfferedLine = (item: Pick<MarkableItem, "origin" | "purchaseConversionStatus" | "identity">) =>
  item.origin === "manual" && (item.identity !== null || item.purchaseConversionStatus === "estimated");

const FOOD_DB_BY_ID = new Map(FOOD_DB.map((food) => [food.id, food]));
const NO_AVOID: ShoppingAvoid = { refIds: new Set(), names: new Set(), foodDbIds: new Set() };
export const evidenceKey = (foodRefId: string, revId: number | null | undefined) => `${foodRefId}:${revId ?? ""}`;
export const hasActiveRules = (p: ConstraintProfile, a: ShoppingAvoid, flags: readonly PolicyPreferenceFlag[]) =>
  Boolean(p.avoid_allergens.length || p.banned_categories.length || p.avoid_food_ref_ids.length
    || p.custom_rules?.length || p.conditions?.length || p.profileRules?.items?.length
    || flags.length || a.refIds.size || a.names.size || a.foodDbIds.size);

const displayName = (v: unknown) => (typeof v === "string" ? v.trim() : "") || "This item";
const blockedWords = (name: string, v: PolicyVerdict) => `${name} ${reasonFragment(v.reason)}`;
const unknownWords = (name: string, v: PolicyVerdict) => {
  const allergens = unknownAllergenFragment(v.allergens ?? []);
  return allergens ? `${name} ${allergens}` : `${name} cannot be checked against your current food rules.`;
};
const unchecked = (name: string): RuleMark => ({ verdict: "unknown", reason: `We couldn't check ${name} against your food rules.` });
const unavailable = (name: string): RuleMark => ({ verdict: "unknown", reason: `${name} could not be checked against your current food rules right now.` });

function candidateNamesOf(item: MarkableItem): string[] {
  const out: string[] = []; const seen = new Set<string>();
  const push = (raw: unknown) => { const t = typeof raw === "string" ? raw.trim() : ""; if (t && !seen.has(t)) { seen.add(t); out.push(t); } };
  push(item.name);
  try { if (Array.isArray(item.sources)) for (const s of item.sources) push(s?.ingredientName); } catch { /* keep bare name */ }
  return out.length ? out : [typeof item.name === "string" ? item.name : ""];
}
const matchesAvoidName = (c: string, avoid: ShoppingAvoid) => {
  const base = baseFoodName(c); const raw = rawPurchaseName(c);
  return Boolean((base && avoid.names.has(base)) || (raw !== c.trim() && baseFoodName(raw) && avoid.names.has(baseFoodName(raw))));
};
const bundledCategories = (foodDbId: string | null) => {
  const f = foodDbId ? FOOD_DB_BY_ID.get(foodDbId) : undefined;
  return !f || f.sr.startsWith("label:") ? null : policyCategoriesFor({ description: f.sr, category: f.category });
};
function textMark(name: string, texts: readonly string[], foodDbId: string | null, onAvoid: boolean,
  profile: ConstraintProfile, avoid: ShoppingAvoid, preferenceFlags: readonly PolicyPreferenceFlag[]): RuleMark | null {
  if (!hasActiveRules(profile, avoid, preferenceFlags)) return null;
  const category = bundledCategories(foodDbId);
  for (const foodName of texts) {
    const v = evaluatePolicy(profile, { foodRefId: null, allergenTags: null, category, onEatsList: false, onAvoidList: onAvoid, foodName, preferenceFlags, facetAction: "exclude" });
    if (v.verdict === "blocked") return { verdict: "blocked", reason: blockedWords(name, v) };
  }
  return null;
}

/** The verdict for a bundled food by its own row: the curated starter list, or the same admission the meal plan uses. */
function bundledVerdict(foodDbId: string, profile: ConstraintProfile, avoid: ShoppingAvoid, flags: readonly PolicyPreferenceFlag[]) {
  const starter = STARTERS.find((s) => s.id === foodDbId), row = FOOD_DB_BY_ID.get(foodDbId);
  const admitted = universeVerdictById({ profile, preferenceFlags: flags, avoidFamilies: avoid.names }, foodDbId);
  if (!starter || !row || (admitted && admitted.verdict !== "unverified")) return admitted;
  return evaluatePolicy(profile, suggestionPolicyEvidence(`starter:${foodDbId}`, starterSuggestionEvidence(starter, {
    allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, ingredientsTextIsLabel: false,
    foodName: row.name, foodBrand: null, packaged: false, policyCategories: null, facets: {}, noCook: null,
    onEatsList: false, onAvoidList: false, role: starter.role,
  }, { denyOnly: true }), [...flags], profile));
}
/** An offered food without a record in the account. Its name alone clears a plain food, never a mixed or a packaged one. */
function offeredMark(item: MarkableItem, name: string, texts: readonly string[], context: ShoppingRuleContext,
  profile: ConstraintProfile, avoid: ShoppingAvoid): RuleMark | null {
  if (context.profile === null || context.avoid === null || context.evidence.status !== "ready") return unavailable(name);
  const flags = context.evidence.preferenceFlags, foodDbId = item.identity?.foodDbId ?? null;
  if (!hasActiveRules(profile, avoid, flags)) return null;
  // Saved as a name and nothing else: the phone could not check it, and there is no more to read here.
  if (item.identity && !foodDbId && !item.identity.variantKey.startsWith(OFFERED_NAME)) return unchecked(name);
  const bundled = foodDbId ? bundledVerdict(foodDbId, profile, avoid, flags) : null;
  if (bundled?.verdict === "blocked") return { verdict: "blocked", reason: blockedWords(name, bundled) };
  if (bundled) return bundled.verdict === "allowed" ? null : { verdict: "unknown", reason: unknownWords(name, bundled) };
  const category = bundledCategories(foodDbId);
  for (const foodName of texts) {
    const v = evaluatePolicy(profile, { foodRefId: null, allergenTags: null, category, onEatsList: false, onAvoidList: false, foodName,
      preferenceFlags: flags, facetAction: "exclude" });
    if (v.verdict !== "allowed") return { verdict: "unknown", reason: unknownWords(name, v) };
  }
  return null;
}

export function shoppingRuleMark(item: MarkableItem, context: ShoppingRuleContext): RuleMark | null {
  const mark = readMark(item, context);
  // A part of the Avoid list could not be read: the parts that were still hold a food back.
  if (context.avoid !== null || !context.knownAvoid) return mark;
  const known = readMark(item, { ...context, avoid: context.knownAvoid });
  return known?.verdict === "blocked" ? known : mark;
}

function readMark(item: MarkableItem, context: ShoppingRuleContext): RuleMark | null {
  const name = displayName(item.name);
  if (context.evidence.status === "unavailable" && context.evidence.known) {
    const held = shoppingRuleMark(item, { ...context, evidence: context.evidence.known });
    return held?.verdict === "blocked" ? held : unavailable(name);
  }
  const foodRefId = item.identity?.foodRefId ?? null; const foodDbId = item.identity?.foodDbId ?? null;
  const profile = context.profile ?? EMPTY_PROFILE; const avoid = context.avoid ?? NO_AVOID;
  const flags = context.evidence.status === "ready" ? context.evidence.preferenceFlags : [];
  const candidates = candidateNamesOf(item);
  const onAvoid = candidates.some((c) => matchesAvoidName(c, avoid)) || (foodDbId !== null && avoid.foodDbIds.has(foodDbId)) || (foodRefId !== null && avoid.refIds.has(foodRefId));
  const byText = () => textMark(name, candidates, foodDbId, onAvoid, profile, avoid, flags);
  if (foodRefId === null) return byText() ?? (isOfferedLine(item) ? offeredMark(item, name, candidates, context, profile, avoid)
    : context.profile === null || context.avoid === null || (context.evidence.status !== "ready" && !isOnlyHousehold(name)) ? unavailable(name) : null);
  if (context.profile === null || context.avoid === null || context.evidence.status !== "ready") return byText() ?? unavailable(name);
  if (!hasActiveRules(profile, avoid, flags)) return null;
  const facts = context.evidence.facts.get(evidenceKey(foodRefId, item.identity?.catalogFoodRevisionId));
  if (!facts) return byText() ?? unchecked(name);
  const primaryFoodName = facts.foodName ?? item.name;
  const policyInput = {
    foodRefId, allergenTags: facts.allergenTags, allergenEvidence: facts.allergenEvidence ?? {},
    checkedAllergens: facts.checkedAllergens ?? [], ingredientsText: facts.ingredientsText ?? null,
    ingredientsTextIsLabel: facts.ingredientsTextIsLabel, foodName: primaryFoodName, foodBrand: facts.foodBrand ?? null,
    packaged: facts.packaged, category: facts.policyCategories, onEatsList: facts.onEatsList === true,
    onAvoidList: facts.onAvoidList === true || onAvoid || (facts.foodName != null && matchesAvoidName(facts.foodName, avoid)),
    preferenceFlags: flags, facets: facts.facets ?? {}, attestedFacets: facts.attestedFacets,
    facetAction: "exclude" as const, profileRules: profile.profileRules,
  };
  const v = evaluatePolicy(profile, policyInput);
  if (v.verdict === "blocked") return { verdict: "blocked", reason: blockedWords(name, v) };
  for (const c of candidates) {
    if (c === primaryFoodName) continue;
    const sv = evaluatePolicy(profile, { ...policyInput, foodName: c });
    if (sv.verdict === "blocked") return { verdict: "blocked", reason: blockedWords(name, sv) };
  }
  return v.verdict === "unverified" ? { verdict: "unknown", reason: unknownWords(name, v) } : null;
}

function fallbackMark(item: unknown, context: ShoppingRuleContext): RuleMark | null {
  let hasRef = true;
  try { hasRef = Boolean((item as MarkableItem | null)?.identity?.foodRefId); } catch { hasRef = true; }
  if (hasRef) return unavailable("This item");
  try {
    const raw = item as MarkableItem;
    if (typeof raw.name !== "string") return null;
    const avoid = context.avoid ?? context.knownAvoid ?? NO_AVOID;
    const flags = context.evidence.status === "ready" ? context.evidence.preferenceFlags : [];
    const names = candidateNamesOf(raw);
    return textMark(displayName(raw.name), names, null, names.some((c) => matchesAvoidName(c, avoid)), context.profile ?? EMPTY_PROFILE, avoid, flags);
  } catch { return null; }
}

export const withShoppingRuleMarks = <T extends MarkableItem>(items: readonly T[], context: ShoppingRuleContext): (T & { ruleMark: RuleMark | null })[] =>
  items.map((item) => {
    let ruleMark: RuleMark | null;
    try { ruleMark = shoppingRuleMark(item, context); } catch {
      // Under a damaged diet list the readable choices still block, and no line reads as cleared.
      const known = context.evidence.status === "unavailable" ? context.evidence.known : undefined;
      ruleMark = known ? fallbackMark(item, { ...context, evidence: known }) ?? unavailable("This item") : fallbackMark(item, context);
    }
    try { return { ...item, ruleMark }; } catch { return { ruleMark } as T & { ruleMark: RuleMark | null }; }
  });
