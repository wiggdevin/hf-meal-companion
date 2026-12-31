// Pure builders for dietary_profile_proposal UI blocks.
import type { DietaryProfileProposalBlockV1 } from "@/lib/coach/ui-blocks";
import type { ProfileSummary } from "@/lib/policy/profiles/catalog-summary";
import { INGREDIENT_FACET, LEAVE_OUT_PROFILE_ID, NAMED_ALLERGEN_FACET, NAMED_ALLERGY_PROFILE_ID } from "@/lib/policy/profiles/confirm-item";
import { ruleLabel } from "@/lib/reference";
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

const listed = (names: readonly string[], word: "and" | "or"): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`;
/** A card for allergies by name. Two or more get a Confirm each. `unproven`: names that the rules cannot rule out for a plain food. */
export function hydrateNamedAllergies(id: string, keys: readonly string[], unproven: readonly string[]): DietaryProfileProposalBlockV1 {
  // The card names each food below, so a long list is not said four times.
  const called = (key: string) => ruleLabel(key).toLowerCase(), names = keys.map(called), many = keys.length > 3, all = listed(names, "and"), any = many ? "these foods" : listed(names, "or");
  const most = unproven.length ? ` That is nearly all food for ${unproven.length > 3 ? "some of these" : listed(unproven.map(called), "and")}, until you check the labels.` : "";
  return {
    kind: "dietary_profile_proposal", v: 1, id, profileId: NAMED_ALLERGY_PROFILE_ID, label: all.length > 140 ? `Leave out ${keys.length} foods` : `Leave out ${all}`,
    do: [`Show “Not verified” on food that I cannot check for ${any}, and keep it out of your plan.${most}`],
    dont: [`Suggest food with ${any}.`], requiresUserConfirmation: keys.length > 1,
    items: keys.map((key) => ({ facet: `${NAMED_ALLERGEN_FACET}${key}`, strength: "never", hardBasis: "allergy" })),
  };
}

/** "I don't eat pork or eggs": one card, and one tap for all of it. */
export function hydrateLeaveOut(id: string, names: readonly string[]): DietaryProfileProposalBlockV1 {
  const called = names.map((name) => name === "egg" || name === "peanut" ? `${name}s` : ruleLabel(name).toLowerCase()), each = called.flatMap((name) => name === "pork" ? ["pork", "bacon", "ham"] : [name]);
  return {
    kind: "dietary_profile_proposal", v: 1, id, profileId: LEAVE_OUT_PROFILE_ID, label: `Leave out ${listed(called, "and")}`,
    do: [`Show “Not verified” on food that I cannot check for ${listed(called, "or")}, and keep it out of your plan.`],
    dont: [`Suggest food with ${listed(each, "or")}.`], requiresUserConfirmation: false,
    items: names.map((name) => ({ facet: `${DIET_CHOICES.has(name) ? INGREDIENT_FACET : NAMED_ALLERGEN_FACET}${name}`, strength: "never", hardBasis: "user_rule" })),
  };
}
const DIET_CHOICES: ReadonlySet<string> = new Set(["pork", "beef"]);
