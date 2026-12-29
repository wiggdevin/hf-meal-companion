// Fail-closed suggestion verdict, re-exported by lib/coach/suggest-policy.ts.
import type { SuggestionEvidence, SuggestionFoodEvidence, VerdictItem } from "@/lib/coach/suggest-evidence-types";
import { facetOutcome } from "@/lib/policy/facet-rules";
import { evaluatePolicy, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { classifyWholeFood } from "@/lib/policy/whole-foods";
import { reasonFragment } from "@/lib/policy/reason-words";
import { unknownAllergenFragment } from "@/lib/policy/held-allergens";

export type CandidateOutcome = "allowed" | "blocked" | "unverified" | "requires_preparation";
type PolicyCandidateItem = Pick<VerdictItem, "foodRefId" | "catalogFoodRevisionId" | "verdict">;

export const suggestionFoodIdentity = (item: Pick<VerdictItem, "foodRefId" | "catalogFoodRevisionId">) => `ref:${item.foodRefId}`;
export const policyReasonWords = (reason: string | undefined) => reasonFragment(reason);
export const suggestionItemsOutcome = (
  items: readonly PolicyCandidateItem[], evidence: SuggestionEvidence, profile: ConstraintProfile, needsNoCook: boolean,
): CandidateOutcome => suggestionItemsVerdict(items, evidence, profile, needsNoCook).outcome;

export function suggestionItemsVerdict(
  items: readonly PolicyCandidateItem[], evidence: SuggestionEvidence, profile: ConstraintProfile, needsNoCook: boolean,
): { outcome: CandidateOutcome; reason?: string } {
  const unread = { outcome: "unverified" as const, reason: "could not be checked against your food rules right now." };
  if (evidence.status === "unavailable" && !evidence.dietUnreadable) return unread;
  let hasBlocked = false, hasUnverified = false, hasPreparation = false;
  let blockedReason: string | undefined, humanReason: string | undefined, unverifiedReason: string | undefined, allergenReason: string | undefined;
  for (const item of items) {
    if (item.verdict === "blocked") hasBlocked = true;
    if (item.verdict === "unverified") hasUnverified = true;
    const facts = evidence.byIdentity[suggestionFoodIdentity(item)];
    const human = facetOutcome("human_food", facts?.facets.human_food?.p, "exclude");
    if (human === "absent") { hasBlocked = true; humanReason ??= "is not recognised as a food."; }
    // Plain whole foods pass human_food by name; packaged or composite items need an explicit judgment.
    if (human === "unknown" && !plainWholeFood(facts)) {
      hasUnverified = true;
      unverifiedReason ??= "has not been confirmed as a food yet.";
    }
    const policy = evaluatePolicy(profile, suggestionPolicyEvidence(item.foodRefId, facts, evidence.preferenceFlags, profile));
    if (policy.verdict === "blocked") { hasBlocked = true; blockedReason ??= policyReasonWords(policy.reason); }
    if (policy.verdict === "unverified") {
      hasUnverified = true;
      const named = unknownAllergenFragment(policy.allergens ?? []);
      allergenReason ??= named ?? undefined;
      unverifiedReason ??= named ?? "cannot be checked against your food rules.";
    }
    if (needsNoCook) {
      const prep = facts?.noCook === true ? "absent" : facts?.noCook === false ? "present"
        : facetOutcome("requires_preparation", facts?.facets.requires_preparation?.p, "exclude");
      if (prep === "present") hasPreparation = true;
      if (prep === "unknown") hasUnverified = true;
    }
  }
  if (hasBlocked) return { outcome: "blocked", reason: blockedReason ?? humanReason ?? "is excluded by your food rules." };
  // The diet part is unread. An allergen that could be named is still named.
  if (evidence.status === "unavailable") return allergenReason ? { outcome: "unverified", reason: allergenReason } : unread;
  if (hasUnverified) return { outcome: "unverified", reason: unverifiedReason ?? "cannot be checked against your food rules." };
  return { outcome: hasPreparation ? "requires_preparation" : "allowed" };
}

export const suggestionPolicyEvidence = (
  foodRefId: string, facts: SuggestionFoodEvidence | undefined,
  preferenceFlags: SuggestionEvidence["preferenceFlags"], profile: ConstraintProfile,
): PolicyEvidence => ({
  foodRefId, allergenTags: facts?.allergenTags ?? null, allergenEvidence: facts?.allergenEvidence ?? {},
  checkedAllergens: facts?.checkedAllergens ?? [], ingredientsText: facts?.ingredientsText ?? null,
  ingredientsTextIsLabel: facts?.ingredientsTextIsLabel, foodName: facts?.foodName ?? null,
  foodBrand: facts?.foodBrand ?? null, packaged: facts?.packaged, category: facts?.policyCategories ?? null,
  onEatsList: facts?.onEatsList === true, onAvoidList: facts?.onAvoidList === true,
  preferenceFlags, facets: facts?.facets ?? {}, attestedFacets: facts?.attestedFacets,
  facetAction: "exclude", profileRules: profile.profileRules,
});

export const plainWholeFood = (facts: SuggestionFoodEvidence | undefined): boolean =>
  facts !== undefined && classifyWholeFood({
    foodName: facts.foodName ?? null, brand: facts.foodBrand ?? null,
    ingredientsText: facts.ingredientsText ?? null, packaged: facts.packaged,
  }) !== null;
