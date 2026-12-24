// Pure coach wrappers over the single deterministic evaluator in lib/policy/constraints.ts.
import type { CoachDraft, CoachSuggestion } from "@/lib/coach/types";
import type { StoredAllergenEvidence } from "@/lib/policy/allergens";
import { evaluatePolicy, type ConstraintProfile, type PolicyEvidence, type PolicyMark } from "@/lib/policy/constraints";

export type Verdict = { verdict: "allowed" } | { verdict: "blocked"; reason: string } | { verdict: "unverified" };
export type PolicyItem = {
  foodRefId: string | null; name: string; grams: number | null;
  allergenTags: string[] | null; category: string[] | null; rowRead?: true;
  onEatsList: boolean; onAvoidList: boolean;
  allergenEvidence?: Readonly<Record<string, StoredAllergenEvidence>>;
  checkedAllergens?: readonly string[]; ingredientsText?: string | null;
  ingredientsTextIsLabel?: boolean; foodBrand?: string | null; packaged?: boolean;
  catalogFoodRevisionId?: number | null;
};
/** An ambiguous name stands for no single food; `refs` are the foods behind it. */
export type EvidenceByName = Record<string, Omit<PolicyItem, "name" | "grams"> & { ambiguous?: true; refs?: readonly string[] }>;

export const allergenFacts = (hit: {
  allergenEvidence?: Readonly<Record<string, StoredAllergenEvidence>>;
  checkedAllergens?: readonly string[]; ingredientsText?: string | null;
  ingredientsTextIsLabel?: boolean; brand?: string | null; foodBrand?: string | null; packaged?: boolean;
} | null | undefined): Pick<PolicyItem,
  "allergenEvidence" | "checkedAllergens" | "ingredientsText" | "ingredientsTextIsLabel" | "foodBrand" | "packaged"
> => ({
  allergenEvidence: hit?.allergenEvidence, checkedAllergens: hit?.checkedAllergens,
  ingredientsText: hit?.ingredientsText ?? null, ingredientsTextIsLabel: hit?.ingredientsTextIsLabel,
  foodBrand: hit?.foodBrand ?? hit?.brand ?? null, packaged: hit?.packaged,
});

const narrow = (v: { verdict: "allowed" | "blocked" | "unverified"; reason?: string }): Verdict =>
  v.verdict === "blocked" ? { verdict: "blocked", reason: v.reason ?? "blocked" } : { verdict: v.verdict };

const itemEvidence = (item: PolicyItem, profile: ConstraintProfile, withProfileRules: boolean): PolicyEvidence => ({
  // Explicit undefined opts out; omitting profileRules tells evaluatePolicy to apply profile.profileRules.
  profileRules: withProfileRules ? profile.profileRules : undefined,
  foodRefId: item.foodRefId, allergenTags: item.allergenTags, category: item.category, rowRead: item.rowRead,
  onEatsList: item.onEatsList, onAvoidList: item.onAvoidList,
  allergenEvidence: item.allergenEvidence, checkedAllergens: item.checkedAllergens,
  ingredientsText: item.ingredientsText ?? null, ingredientsTextIsLabel: item.ingredientsTextIsLabel,
  foodName: item.name, foodBrand: item.foodBrand, packaged: item.packaged,
});

export const checkItem = (item: PolicyItem, profile: ConstraintProfile, withProfileRules = false): Verdict =>
  narrow(evaluatePolicy(profile, itemEvidence(item, profile, withProfileRules)));

export function checkItemWithMarks(item: PolicyItem, profile: ConstraintProfile): Verdict & { marks?: PolicyMark[] } {
  const verdict = evaluatePolicy(profile, { ...itemEvidence(item, profile, false), preferenceFlags: [] });
  const narrowed = narrow(verdict);
  return narrowed.verdict === "unverified" ? { ...narrowed, marks: verdict.marks ?? [] } : narrowed;
}

export function checkDraft(
  draft: CoachDraft, profile: ConstraintProfile, evidence: EvidenceByName = {}, withProfileRules = false,
): CoachSuggestion[] {
  return draft.items.map((row) => {
    const e = evidence[row.name] ?? { foodRefId: row.foodRefId, allergenTags: null, category: null, onEatsList: false, onAvoidList: false };
    const verdict = checkItem({ ...e, name: row.name, grams: row.grams, foodRefId: e.foodRefId ?? row.foodRefId }, profile, withProfileRules);
    return {
      foodRefId: row.foodRefId, name: row.name, grams: row.grams,
      reason: verdict.verdict === "blocked" ? verdict.reason : null, verdict: verdict.verdict,
    };
  });
}
