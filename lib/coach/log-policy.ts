import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { ComposedItem } from "@/lib/coach/compose";
import type { LogItemInput } from "@/lib/log/contract";
import { loadSuggestionEvidence, suggestionFoodIdentity, type SuggestionEvidence, type SuggestionEvidencePort } from "@/lib/coach/suggest-policy";
import { evaluatePolicy, unresolvedFacets, type ConstraintProfile, type PolicyEvidence, type PolicyMark } from "@/lib/policy/constraints";
import { FACET_RULES, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";

export type LogPolicyResult = { actions: CoachAction[]; notices: string[] };
export type LogPolicyOptions = { evidence?: SuggestionEvidence; evidencePort?: SuggestionEvidencePort };
export const RULES_UNREADABLE_MESSAGE = "unverified:food_rules:Your food rules could not be checked.";
const PREFERENCE_COPY: Record<PolicyPreferenceFlag, string> = {
  vegetarian: "vegetarian", vegan: "vegan", pescatarian: "pescatarian", no_pork: "no-pork", no_beef: "no-beef",
  no_shellfish: "no-shellfish", no_eggs: "egg-free", no_soy: "no-soy", no_peanuts: "peanut-free",
  low_fodmap: "low-FODMAP", halal: "halal", kosher: "kosher",
};
const unverifiedNoticeForFlags = (name: string, flags: readonly PolicyPreferenceFlag[]) => {
  const labels = flags.map((flag) => PREFERENCE_COPY[flag]);
  return `Not verified: ${name} (your ${labels.length === 1 ? labels[0] : labels.join(" / ")} preference${labels.length === 1 ? "" : "s"}).`;
};
function unverifiedNotice(name: string, marks: readonly PolicyMark[], accountFlags: readonly PolicyPreferenceFlag[]): string {
  const openFacets = unresolvedFacets(marks);
  const flags = accountFlags.filter((flag) => FACET_RULES[flag].some((rule) => openFacets.has(rule.facet)));
  if (flags.length > 0) return unverifiedNoticeForFlags(name, flags);
  const allergens = [...new Set(marks.filter((m) => m.outcome === "unknown" && m.source === "floor" && m.facet !== "tuna_mercury" && m.facet !== "allergens").map((m) => m.facet))];
  if (allergens.length > 0) return `Not verified: ${name} (check the label for ${allergens.join(", ")}).`;
  if (openFacets.has("tuna_mercury")) return `Not verified: ${name} (check the label for the kind of tuna).`;
  // Halal and kosher can stay open as a whole, with no single food behind them.
  const whole = accountFlags.filter((flag) => openFacets.has(flag));
  return whole.length > 0 ? unverifiedNoticeForFlags(name, whole) : `Not verified: ${name} (allergen details missing).`;
}
function itemPolicy(profile: ConstraintProfile, evidence: SuggestionEvidence, facts: SuggestionEvidence["byIdentity"][string] | undefined, base: PolicyEvidence) {
  const ready = evidence.status === "ready" || evidence.dietUnreadable === true;
  return evaluatePolicy(profile, {
    ...base, allergenTags: facts?.allergenTags ?? base.allergenTags, allergenEvidence: facts?.allergenEvidence ?? base.allergenEvidence,
    checkedAllergens: facts?.checkedAllergens ?? base.checkedAllergens, ingredientsText: facts?.ingredientsText ?? base.ingredientsText,
    ingredientsTextIsLabel: facts?.ingredientsTextIsLabel ?? base.ingredientsTextIsLabel, foodName: facts?.foodName ?? base.foodName,
    foodBrand: facts?.foodBrand ?? base.foodBrand, packaged: facts?.packaged ?? base.packaged, category: facts?.policyCategories ?? base.category,
    onEatsList: facts?.onEatsList ?? base.onEatsList, onAvoidList: facts?.onAvoidList ?? base.onAvoidList,
    preferenceFlags: ready ? evidence.preferenceFlags : base.preferenceFlags ?? evidence.preferenceFlags,
    facets: ready ? facts?.facets ?? {} : {}, attestedFacets: ready ? facts?.attestedFacets : undefined,
    facetAction: "mark", profileRules: profile.profileRules,
  });
}

export function logCommitPolicyIssues(
  profile: ConstraintProfile, items: readonly LogItemInput[], baseEvidence: readonly PolicyEvidence[], evidence: SuggestionEvidence,
): { path: string; message: string }[] {
  if (evidence.status !== "ready") console.warn("[coach-log-policy] commit evidence unavailable; evaluating without cached facets");
  return items.flatMap((item, index) => {
    const facts = evidence.byIdentity[suggestionFoodIdentity({ foodRefId: item.food_ref_id, catalogFoodRevisionId: item.food_revision_id ?? null })];
    const verdict = itemPolicy(profile, evidence, facts, baseEvidence[index]);
    if (verdict.verdict === "blocked") return [{ path: `items.${index}`, message: `blocked:${verdict.reason}` }];
    const unreadable = evidence.status === "ready" ? [] : [{ path: `items.${index}`, message: RULES_UNREADABLE_MESSAGE }];
    if (verdict.verdict !== "unverified") return unreadable;
    return [
      ...(verdict.allergens ?? []).filter((f) => f.outcome === "unknown").map((f) => ({ path: `items.${index}`, message: f.checkable ? `unverified:allergen:${f.allergen}` : `unverified:${f.allergen}:${f.text}` })),
      ...(verdict.marks ?? []).filter((m) => m.source === "profile" && m.outcome === "unknown").map((m) => ({ path: `items.${index}`, message: `unverified:profile_rule:${m.facet.replace(/^contains_/, "").replaceAll("_", " ")}` })),
      ...unreadable,
    ];
  });
}
const asComposedItem = (item: GroundedActionItem): ComposedItem => ({ ...item, macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 } });
export async function markLoggedActions(userId: string, actions: readonly CoachAction[], profile: ConstraintProfile, options: LogPolicyOptions = {}): Promise<LogPolicyResult> {
  const logs = actions.filter((action) => action.kind === "log_meal");
  if (logs.length === 0) return { actions: [...actions], notices: [] };
  const evidence = options.evidence ?? await (options.evidencePort ?? loadSuggestionEvidence)(userId, logs.flatMap((a) => a.items.map(asComposedItem)), { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });
  const unavailable = evidence.status === "unavailable";
  if (unavailable) console.warn("[coach-log-policy] evidence unavailable; marking logs unverified");
  const notices: string[] = [];
  const marked = actions.map((action): CoachAction => {
    if (action.kind !== "log_meal") return action;
    const nextItems = action.items.map((item) => {
      const policy = unavailable && !evidence.dietUnreadable ? null : itemPolicy(profile, evidence, evidence.byIdentity[suggestionFoodIdentity(item)], {
        foodRefId: item.foodRefId, allergenTags: null, allergenEvidence: {}, checkedAllergens: [],
        ingredientsText: null, foodName: item.name, foodBrand: null, category: null, onEatsList: false, onAvoidList: false,
      });
      const verdict = item.verdict === "blocked" ? "blocked" : policy?.verdict;
      if (verdict === "blocked") { notices.push(`Off-plan: ${item.name}.`); return { ...item, verdict }; }
      if (unavailable || !policy) {
        const floor = (policy?.marks ?? []).filter((m) => m.source === "floor" && m.outcome === "unknown");
        if (floor.length > 0) notices.push(unverifiedNotice(item.name, floor, []));
        notices.push(evidence.preferenceFlags.length > 0 ? unverifiedNoticeForFlags(item.name, evidence.preferenceFlags) : `Not verified: ${item.name} (your food rules could not be checked).`);
        return { ...item, verdict: "unverified" as const, ...(policy?.marks?.length ? { marks: policy.marks } : {}) };
      }
      if (policy.verdict === "unverified" && evidence.preferenceFlags.length > 0) notices.push(unverifiedNotice(item.name, policy.marks ?? [], evidence.preferenceFlags));
      return policy.verdict === "unverified" ? { ...item, verdict: policy.verdict, marks: policy.marks ?? [] } : { ...item, verdict: policy.verdict };
    });
    return { ...action, items: nextItems, flagged: nextItems.filter((i) => i.verdict === "blocked").map((i) => i.name) };
  });
  return { actions: marked, notices: [...new Set(notices)] };
}
