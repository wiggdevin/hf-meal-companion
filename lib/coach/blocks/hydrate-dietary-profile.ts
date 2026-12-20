// Pure builders for dietary_profile_proposal UI blocks.
import type { DietaryProfileProposalBlockV1 } from "@/lib/coach/ui-blocks";
import type { ProfileSummary } from "@/lib/policy/profiles/catalog-summary";
import { FOOD_PREFERENCE_PROFILE_ID, foodNamedFacet, type FoodPreferenceStrength } from "@/lib/policy/profiles/food-preference-rule";

export const hydrateDietaryProfileProposal = (id: string, profile: ProfileSummary): DietaryProfileProposalBlockV1 => ({
  kind: "dietary_profile_proposal", v: 1, id, profileId: profile.id, label: profile.label,
  do: profile.do.slice(0, 3), dont: profile.dont.slice(0, 3),
  requiresUserConfirmation: profile.requiresUserConfirmation, items: profile.items.map((item) => ({ ...item })),
});

export function hydrateFoodPreferenceProposal(
  id: string, preference: { foodName: string; strength: FoodPreferenceStrength },
): DietaryProfileProposalBlockV1 {
  const food = preference.foodName.trim().slice(0, 40);
  const avoid = preference.strength === "avoid";
  return {
    kind: "dietary_profile_proposal", v: 1, id, profileId: FOOD_PREFERENCE_PROFILE_ID,
    label: avoid ? `Suggest less ${food}?` : `Suggest more ${food}?`,
    do: avoid ? [] : [`Favor ${food} when it fits.`],
    dont: avoid ? [`Suggest ${food} when something else fits.`] : [],
    requiresUserConfirmation: false,
    items: [{ facet: foodNamedFacet(food), strength: preference.strength, hardBasis: null }],
  };
}
