import { policyCategoriesFor } from "@/lib/catalog/category-map";
import type { SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import { FOOD_DB } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { EMPTY_PROFILE, evaluatePolicy, type ConstraintProfile, type PolicyVerdict } from "@/lib/policy/constraints";
import { reasonFragment } from "@/lib/policy/reason-words";
import { unknownAllergenFragment } from "@/lib/policy/held-allergens";
import type { RuleMark } from "@/lib/types";
import { rawPurchaseName } from "./purchase-form";
import type { IngredientIdentity } from "./types";

export type ShoppingAvoid = { refIds: ReadonlySet<string>; names: ReadonlySet<string>; foodDbIds: ReadonlySet<string> };
export type ShoppingEvidence = { status: "unavailable" } | { status: "ready"; preferenceFlags: readonly PolicyPreferenceFlag[]; facts: ReadonlyMap<string, SuggestionFoodEvidence> };
export type ShoppingRuleContext = { profile: ConstraintProfile | null; avoid: ShoppingAvoid | null; evidence: ShoppingEvidence };
export const UNAVAILABLE_CONTEXT: ShoppingRuleContext = { profile: null, avoid: null, evidence: { status: "unavailable" } };
export type MarkableSource = { ingredientName?: string | null; [key: string]: unknown };
export type MarkableItem = { name: string; identity: IngredientIdentity | null; sources?: readonly MarkableSource[] | null };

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

export function shoppingRuleMark(item: MarkableItem, context: ShoppingRuleContext): RuleMark | null {
  const name = displayName(item.name);
  const foodRefId = item.identity?.foodRefId ?? null; const foodDbId = item.identity?.foodDbId ?? null;
  const profile = context.profile ?? EMPTY_PROFILE; const avoid = context.avoid ?? NO_AVOID;
  const flags = context.evidence.status === "ready" ? context.evidence.preferenceFlags : [];
  const candidates = candidateNamesOf(item);
  const onAvoid = candidates.some((c) => matchesAvoidName(c, avoid)) || (foodDbId !== null && avoid.foodDbIds.has(foodDbId)) || (foodRefId !== null && avoid.refIds.has(foodRefId));
  const byText = () => textMark(name, candidates, foodDbId, onAvoid, profile, avoid, flags);
  if (foodRefId === null) return byText() ?? (context.profile === null || context.avoid === null ? unavailable(name) : null);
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
    const avoid = context.avoid ?? NO_AVOID;
    const flags = context.evidence.status === "ready" ? context.evidence.preferenceFlags : [];
    const names = candidateNamesOf(raw);
    return textMark(displayName(raw.name), names, null, names.some((c) => matchesAvoidName(c, avoid)), context.profile ?? EMPTY_PROFILE, avoid, flags);
  } catch { return null; }
}

export const withShoppingRuleMarks = <T extends MarkableItem>(items: readonly T[], context: ShoppingRuleContext): (T & { ruleMark: RuleMark | null })[] =>
  items.map((item) => {
    let ruleMark: RuleMark | null;
    try { ruleMark = shoppingRuleMark(item, context); } catch { ruleMark = fallbackMark(item, context); }
    try { return { ...item, ruleMark }; } catch { return { ruleMark } as T & { ruleMark: RuleMark | null }; }
  });
