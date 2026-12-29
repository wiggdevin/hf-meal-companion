// Types-only module so client code can import suggestion evidence shapes without server graphs.
import type { FoodFacetJudgments } from "@/lib/foods/facets";
import type { StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { FacetOutcome, PolicyPreferenceFlag } from "@/lib/policy/facet-rules";

export type StoredMealRole = "protein" | "carb" | "fat";
export type SuggestionFoodEvidence = {
  allergenTags: string[] | null; allergenEvidence?: Readonly<Record<string, StoredAllergenEvidence>>;
  checkedAllergens?: readonly string[]; ingredientsText?: string | null; ingredientsTextIsLabel?: boolean;
  foodName?: string | null; foodBrand?: string | null; packaged?: boolean;
  policyCategories: string[] | null; facets: FoodFacetJudgments;
  attestedFacets?: Readonly<Partial<Record<string, FacetOutcome>>>;
  noCook: boolean | null; onEatsList: boolean; onAvoidList: boolean; role: StoredMealRole | null;
};
export type SuggestionEvidence = {
  status: "ready" | "unavailable"; preferenceFlags: PolicyPreferenceFlag[];
  byIdentity: Record<string, SuggestionFoodEvidence>;
  /** The list of diet choices is damaged: status is "unavailable", so nothing is cleared, but the flags that can be read
   *  and the food evidence are here, so that what they block stays blocked. */
  dietUnreadable?: true;
};
export type VerdictItem = { foodRefId: string; catalogFoodRevisionId: number | null; verdict: "allowed" | "blocked" | "unverified" };
