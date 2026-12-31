/** Pure per-item confirmation helpers shared by client surfaces without pulling the JSON catalog. */
import type { HardBasis, RuleStrength } from "@/lib/policy/profiles/types";

export type ProfileSummaryItem = { facet: string; strength: RuleStrength; hardBasis: HardBasis | null };
export type ProfileOption = { id: string; label: string; default: boolean };
export type ProfileSummary = {
  id: string; label: string; category: string; synonyms: readonly string[];
  do: readonly string[]; dont: readonly string[]; hardBasis: HardBasis | null;
  requiresUserConfirmation: boolean; items: readonly ProfileSummaryItem[]; options: readonly ProfileOption[];
};
export const isMedicalItem = (item: ProfileSummaryItem): boolean =>
  item.strength === "never" && item.hardBasis === "user_confirmed_safety";
export const needsOwnConfirmation = (
  profile: { requiresUserConfirmation: boolean }, item: ProfileSummaryItem,
): boolean => isMedicalItem(item) || (profile.requiresUserConfirmation && item.strength === "never" && item.hardBasis !== null);
/** An allergy to a food that has no profile of its own. Its rule names the food: "contains_allergen:kiwi". */
export const NAMED_ALLERGY_PROFILE_ID = "allergy_other_named", NAMED_ALLERGEN_FACET = "contains_allergen:";
/** Foods that somebody leaves out by choice, on one card. Pork and beef are diet choices ("No pork"), the others go with the allergens. */
export const LEAVE_OUT_PROFILE_ID = "leave_out", INGREDIENT_FACET = "contains_ingredient:";
export const itemLabel = (item: Pick<ProfileSummaryItem, "facet">): string =>
  item.facet.replace(NAMED_ALLERGEN_FACET, "contains_").replaceAll(/[_:]/g, " ").replace("tree-nut", "tree nut");
