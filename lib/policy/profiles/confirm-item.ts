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
export const itemLabel = (item: Pick<ProfileSummaryItem, "facet">): string =>
  item.facet.replaceAll(/[_:]/g, " ");
