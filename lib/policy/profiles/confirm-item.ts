/**
 * Pure per-item confirmation helpers shared by the onboarding picker and the chat confirm card.
 * Kept separate from catalog-summary.ts so client surfaces that already hold a hydrated block do
 * not pull the full dietary-profiles.draft.json catalog into their entry chunk.
 */
import type { HardBasis, RuleStrength } from "@/lib/policy/profiles/types";

/** One facet a confirm UI can offer, without exposing evidence/expiry/target-modifier detail a
 *  caller has no business setting from a tap. */
export type ProfileSummaryItem = {
  facet: string;
  strength: RuleStrength;
  hardBasis: HardBasis | null;
};

/** A yes/no variant the user sets (halal "Meat must be halal-slaughtered", kosher "Passover
 *  rules"). A variant whose answer is a word or a number (kosher's observance level, its
 *  meat→dairy wait) is not carried: ProfileInstance.options stores booleans only. */
export type ProfileOption = { id: string; label: string; default: boolean };

export type ProfileSummary = {
  id: string;
  label: string;
  category: string;
  synonyms: readonly string[];
  do: readonly string[];
  dont: readonly string[];
  hardBasis: HardBasis | null;
  requiresUserConfirmation: boolean;
  /** Every rule item confirming this profile can set, in the order `buildProfileInstance`
   *  (lib/policy/profiles/loader.ts) built them from — what a confirm card sends back as
   *  `{ facet, confirmed }` pairs. */
  items: readonly ProfileSummaryItem[];
  options: readonly ProfileOption[];
};

/**
 * R5's per-item confirmation gate, restated for a confirm UI: a `never` item with a
 * `user_confirmed_safety` basis needs its own explicit tap (isActiveHardRule,
 * lib/policy/profiles/types.ts). A `limit`/`sometimes`/`prefer` item inherits the profile's
 * `hardBasis` as metadata (lib/policy/profiles/loader.ts's `templatesFor` — every template of one
 * profile carries the same `hardBasis`) but is never gated by it, so it confirms with a blanket
 * tap like any other non-medical item. Every confirm surface (onboarding's picker, the chat
 * confirm card) calls this rather than re-deriving the rule.
 */
export function isMedicalItem(item: ProfileSummaryItem): boolean {
  return item.strength === "never" && item.hardBasis === "user_confirmed_safety";
}

/**
 * The map's `requires_user_confirmation` semantics (dietary-profiles.draft.json: "true = each hard
 * rule item is confirmed individually by the user before it activates"): an item a confirm UI must
 * show on its own row and confirm with its own tap — every medical item, and every hard rule of an
 * item-level profile (halal's pork, alcohol and blood product each). Only a profile-level profile
 * (a named allergy) and soft items confirm with the blanket tap.
 */
export function needsOwnConfirmation(
  profile: { requiresUserConfirmation: boolean },
  item: ProfileSummaryItem,
): boolean {
  if (isMedicalItem(item)) return true;
  return profile.requiresUserConfirmation && item.strength === "never" && item.hardBasis !== null;
}

/** A facet's plain label for a confirm row ("blood_product" → "blood product"). */
export function itemLabel(item: Pick<ProfileSummaryItem, "facet">): string {
  return item.facet.replaceAll(/[_:]/g, " ");
}
