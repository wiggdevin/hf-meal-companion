/** Typed soft food preference rules (prefer/avoid only, hardBasis always null). */
import { ruleId, type ProfileSource, type RuleItem } from "@/lib/policy/profiles/types";

export type FoodPreferenceStrength = "prefer" | "avoid";
export const FOOD_PREFERENCE_PROFILE_ID = "food_preferences";
export const normalizeFoodName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");
export const foodNamedFacet = (name: string): string => `food_named:${normalizeFoodName(name)}`;
export type FoodPreferenceRuleInput = {
  foodName: string; strength: FoodPreferenceStrength; confirmedAt: string; source?: ProfileSource;
};
export const buildFoodPreferenceRule = (input: FoodPreferenceRuleInput): RuleItem => {
  const facet = foodNamedFacet(input.foodName);
  return {
    id: ruleId(FOOD_PREFERENCE_PROFILE_ID, facet), profileId: FOOD_PREFERENCE_PROFILE_ID,
    facet, strength: input.strength, hardBasis: null, evidenceStrength: "user_rule",
    confirmation: "unconfirmed", expiresAt: null,
  };
};
