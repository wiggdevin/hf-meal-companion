/** Pure deterministic constraint policy; no I/O, no Supabase, no Jev on any rule decision. */
import type { FoodFacetJudgments } from "@/lib/foods/facets";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { ingredientRuleMatches, isCustomRule, normalizeRuleText, parseCustomRules, type CustomRule } from "@/lib/policy/custom-rules";
import { allergenFinding, allergenKey, leavesWheatOpen, looksLikeCompleteList, mergeEvidence, textNames, withCrustaceanAllowance,
  type AllergenFinding, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { scanAllergens, splitIngredients } from "@/lib/catalog/off-map";
import { isDeterministicListed } from "@/lib/policy/allergen-holds";
import { isBuiltInAllergen, LATER_WORDS } from "@/lib/policy/allergen-rules";
import { pregnancyTunaFinding } from "@/lib/policy/pregnancy-tuna";
import { coveredNames, withFirstNames } from "@/lib/policy/rule-names";
import type { FacetOutcome, FacetPolicyAction, PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { DietEvidence } from "@/lib/policy/diet-evidence";
import { preferenceMarks } from "@/lib/policy/preference-marks";
import { activeConfirmedHardMarks, type ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";
import { categoryMarks } from "@/lib/policy/category-marks";

export type ConstraintProfile = {
  avoid_allergens: string[]; avoid_food_ref_ids: string[]; banned_categories: string[];
  custom_rules?: readonly CustomRule[]; conditions?: readonly string[];
  profileIds?: readonly string[]; profileRules?: ProfileRuleSet;
};
export const EMPTY_PROFILE: ConstraintProfile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] };
export type PolicyEvidence = {
  foodRefId: string | null; allergenTags: string[] | null; category: string[] | null;
  onEatsList: boolean; onAvoidList: boolean; perAllergenEvidence?: true; rowRead?: true;
  preferenceFlags?: readonly PolicyPreferenceFlag[];
  facets?: Readonly<FoodFacetJudgments>; // Wire-shape selector only; no rule decision reads Jev judgments.
  facetAction?: FacetPolicyAction; verifiedPreferenceFlags?: readonly PolicyPreferenceFlag[];
  attestedFacets?: DietEvidence["attestedFacets"]; allergenEvidence?: Readonly<Record<string, StoredAllergenEvidence>>;
  checkedAllergens?: readonly string[]; ingredientsText?: string | null; profileRules?: ProfileRuleSet;
  ingredientsTextIsLabel?: boolean; foodName?: string | null; wholeFoodName?: string | null;
  foodBrand?: string | null; packaged?: boolean; nutrientsPerServing?: Readonly<Partial<Record<NutrientCode, number>>>;
};
export type PolicyMarkSource = "floor" | "profile" | "avoid" | "ingredient" | "category" | "jev";
export type PolicyMark = { facet: string; p?: number; source: PolicyMarkSource; outcome: FacetOutcome };
export type PolicyVerdict = { verdict: "allowed" | "blocked" | "unverified"; reason?: string; marks?: PolicyMark[]; allergens?: AllergenFinding[] };
const SOURCE_ORDER: Record<PolicyMarkSource, number> = { floor: 0, profile: 1, avoid: 2, ingredient: 3, category: 4, jev: 5 };
const COLLECTIVE_WORDS = ["spice", "seasoning", "flavor", "flavour", "flavoring", "flavouring", "herb"];
function ingredientRuleCleared(rule: CustomRule, text: string | null | undefined, isLabelText: boolean | undefined): boolean {
  if (isLabelText !== true || !looksLikeCompleteList(text)) return false;
  const words = ` ${normalizeRuleText(text ?? "")} `, sameWords = withFirstNames(words);
  const covered = [rule.text, ...coveredNames(rule.text)];
  if (covered.some((name) => /\bwheat\b/i.test(name)) && leavesWheatOpen(text ?? "")) return false;
  return ![...covered, ...COLLECTIVE_WORDS].some((name) => words.includes(` ${name} `)
    || sameWords.includes(withFirstNames(` ${name} `))
    || (isBuiltInAllergen(allergenKey(name)) && textNames(name, text)));
}
/** The label's allergen statement, "Contains: fish." It declares an allergen and does not say which ingredient brings it. */
const STATEMENT = /\b(?:may\s+contain|contains?)\b(?!\s*:?\s*no\b)(?:\([^()]*\)|[^.;()[\]])*/gi;
/**
 * Allergens that the product's tags or stored evidence declare and that its ingredient list does not explain. A tag can be
 * our own reading of the label ("soya milk" gives dairy), and stored evidence can also come from the food's name.
 */
function declaredElsewhere(e: PolicyEvidence): string[] {
  const text = (e.ingredientsText ?? "").replace(STATEMENT, " "), read = new Set(splitIngredients(text).flatMap(scanAllergens));
  const unexplained = (key: string) => key !== "" && !read.has(key) && !textNames(key, text);
  const tags = (e.allergenTags ?? []).map((tag) => allergenKey(tag.trim().replace(/^(?:en:)?(?:sulphur-dioxide-and-)?/i, "")));
  const stored = Object.entries(e.allergenEvidence ?? {}).filter(([key, found]) => isDeterministicListed(found) && !textNames(key, e.foodName?.replace(LATER_WORDS, " ")));
  return [...new Set([...tags, ...stored.map(([key]) => allergenKey(key))])].filter(unexplained);
}
/** Oats carry a gluten tag of their own, so beside oats that tag speaks for gluten and not for wheat, barley or rye. */
function coversAny(rule: CustomRule, allergens: readonly string[], text: string | null | undefined): boolean {
  if (allergens.length === 0) return false;
  const covered = [rule.text, ...coveredNames(rule.text)].join(", "), oats = /\boats?\b/i.test(text ?? "");
  return allergens.some((key) => (key === "gluten" && oats ? /\bgluten\b/i.test(covered) : textNames(key, covered)));
}

export function evaluatePolicy(profile: ConstraintProfile, e: PolicyEvidence): PolicyVerdict {
  const enhanced = e.facetAction !== undefined || e.preferenceFlags !== undefined
    || e.facets !== undefined || e.verifiedPreferenceFlags !== undefined
    || (profile.custom_rules?.length ?? 0) > 0;
  const findings = allergenFindings(profile, e);
  const marks = policyMarks(profile, e, findings);
  const resolved = resolvePolicyVerdict(marks);
  if (findings.length > 0) {
    const withFindings = { ...resolved, allergens: findings };
    return enhanced ? { ...withFindings, marks } : withFindings;
  }
  if (resolved.verdict !== "allowed" || e.allergenTags !== null || e.onEatsList || e.perAllergenEvidence
    || liftsLegacyGate(profile, e)) {
    return enhanced ? { ...resolved, marks } : resolved;
  }
  const legacy = { verdict: "unverified" as const };
  return enhanced
    ? { ...legacy, marks: [...marks, { facet: "allergens", source: "ingredient", outcome: "unknown" }] }
    : legacy;
}

export const noAllergenOrConditionRule = (profile: ConstraintProfile): boolean =>
  profile.avoid_allergens.every((k) => !k.trim())
  && Array.isArray(profile.conditions) && profile.conditions.every((t) => !t.trim());
const liftsLegacyGate = (profile: ConstraintProfile, e: PolicyEvidence): boolean =>
  (e.category !== null || e.rowRead === true) && noAllergenOrConditionRule(profile);
/** Open "unknown" facets not cleared by a strictly higher-precedence "absent" mark. */
export function unresolvedFacets(marks: readonly PolicyMark[]): Set<string> {
  return new Set(marks.filter((mark) => mark.outcome === "unknown" && !marks.some((other) =>
    other.facet === mark.facet && other.outcome === "absent"
    && SOURCE_ORDER[other.source] < SOURCE_ORDER[mark.source])).map((m) => m.facet));
}

export function resolvePolicyVerdict(marks: readonly PolicyMark[]): PolicyVerdict {
  const present = [...marks].filter((m) => m.outcome === "present")
    .sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source])[0];
  if (present) return { verdict: "blocked", reason: reasonFor(present) };
  return unresolvedFacets(marks).size > 0 ? { verdict: "unverified" } : { verdict: "allowed" };
}

function allergenFindings(profile: ConstraintProfile, e: PolicyEvidence): AllergenFinding[] {
  const avoided = [...new Set(profile.avoid_allergens.map((k) => k.toLowerCase().trim()).filter(Boolean).map(allergenKey))];
  const keys = withCrustaceanAllowance(avoided);
  const checked = new Set((e.checkedAllergens ?? []).map(allergenKey));
  const evidence = new Map<string, StoredAllergenEvidence>();
  for (const [raw, value] of Object.entries(e.allergenEvidence ?? {})) {
    const key = allergenKey(raw);
    const prior = evidence.get(key);
    evidence.set(key, prior ? riskier(prior, value) : value);
  }
  const findings = keys.map((key) => allergenFinding(key, {
    stored: evidence.get(key), tags: e.allergenTags, ingredientsText: e.ingredientsText,
    userChecked: checked.has(key), isLabelText: e.ingredientsTextIsLabel,
    foodName: e.foodName, brand: e.foodBrand, packaged: e.packaged, wholeFoodName: e.wholeFoodName,
  }));
  const tuna = pregnancyTunaFinding({
    conditions: profile.conditions, profileIds: profile.profileIds,
    ingredientsText: e.ingredientsText, tags: e.allergenTags, foodName: e.foodName,
  });
  return tuna ? [...findings, tuna] : findings;
}

function policyMarks(
  profile: ConstraintProfile, e: PolicyEvidence, findings: readonly AllergenFinding[],
): PolicyMark[] {
  const bySource: Record<PolicyMarkSource, PolicyMark[]> = {
    floor: [], profile: [], avoid: [], ingredient: [], category: [], jev: [],
  };
  for (const f of findings) {
    if (f.outcome !== "absent") bySource.floor.push({ facet: f.allergen, source: "floor", outcome: f.outcome });
  }
  const profileRules = "profileRules" in e ? e.profileRules : profile.profileRules;
  bySource.profile.push(...activeConfirmedHardMarks(profileRules, e));
  const elsewhere = profile.custom_rules?.length ? declaredElsewhere(e) : [];
  for (const rule of profile.custom_rules ?? []) {
    if (!isCustomRule(rule)) {
      bySource.profile.push({ facet: "custom_rule_invalid", source: "profile", outcome: "unknown" });
      continue;
    }
    if (ingredientRuleMatches(rule, [e.foodName ?? "", e.ingredientsText ?? ""])) {
      bySource.profile.push({ facet: `custom_ingredient:${rule.text}`, source: "profile", outcome: "present" });
    } else if (rule.kind === "ingredient" && (!ingredientRuleCleared(rule, e.ingredientsText, e.ingredientsTextIsLabel) || coversAny(rule, elsewhere, e.ingredientsText))) {
      bySource.profile.push({ facet: `custom_ingredient:${rule.text}`, source: "profile", outcome: "unknown" });
    }
  }
  if ((e.foodRefId !== null && profile.avoid_food_ref_ids.includes(e.foodRefId)) || e.onAvoidList) {
    bySource.avoid.push({ facet: "avoid_list", source: "avoid", outcome: "present" });
  }
  const category = categoryMarks(profile.banned_categories, e);
  bySource.category.push(...category.present);
  for (const mark of preferenceMarks([...new Set(e.preferenceFlags ?? [])], new Set(e.verifiedPreferenceFlags ?? []), e)) {
    bySource[mark.source].push(mark);
  }
  bySource.category.push(...category.open);
  return dedupe([
    ...bySource.floor, ...bySource.profile, ...bySource.avoid, ...bySource.ingredient,
    ...bySource.category, ...bySource.jev,
  ]);
}

const riskier = (a: StoredAllergenEvidence, b: StoredAllergenEvidence): StoredAllergenEvidence =>
  a.level === "listed" || b.level === "listed" ? mergeEvidence(a, b)! : a.level === "no_evidence" ? a : b;
const NON_ALLERGEN_DIET_FACETS = new Set(["meat", "pork", "beef", "fish_seafood", "animal_product", "alcohol", "high_fodmap_fruit"]);
function reasonFor(mark: PolicyMark): string {
  if (mark.source === "profile") return `rule:${mark.facet}`;
  if (mark.source === "avoid") return "avoid_list";
  if (mark.source === "category") return `category:${mark.facet}`;
  if (mark.source === "jev" || NON_ALLERGEN_DIET_FACETS.has(mark.facet)) return `facet:${mark.facet}`;
  return `allergen:${mark.facet.replace(/^contains_/, "")}`;
}

function dedupe(marks: readonly PolicyMark[]): PolicyMark[] {
  const seen = new Set<string>();
  return marks.filter((m) => {
    const key = `${m.source}:${m.facet}:${m.outcome}:${m.p ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function loadProfile(row: Partial<ConstraintProfile> | null): ConstraintProfile {
  if (row === null) return EMPTY_PROFILE;
  return {
    avoid_allergens: row.avoid_allergens ?? EMPTY_PROFILE.avoid_allergens,
    avoid_food_ref_ids: row.avoid_food_ref_ids ?? EMPTY_PROFILE.avoid_food_ref_ids,
    banned_categories: row.banned_categories ?? EMPTY_PROFILE.banned_categories,
    ...(row.custom_rules === undefined ? {} : { custom_rules: parseCustomRules(row.custom_rules) }),
    conditions: row.conditions ?? [],
  };
}
