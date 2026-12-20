// Returns the first offered profile detected in `text` that the account does not already have.
import { detectProfileCandidates } from "@/lib/coach/profile-detect";
import { isOfferedProfile, profileSummary, type ProfileSummary } from "@/lib/policy/profiles/catalog-summary";
import type { ProfileInstance } from "@/lib/policy/profiles/types";

export function proposeProfileFromMessage(
  text: string, existingInstances: readonly Pick<ProfileInstance, "profileId">[],
): ProfileSummary | null {
  const known = new Set(existingInstances.map((i) => i.profileId));
  for (const id of detectProfileCandidates(text)) {
    if (known.has(id)) continue;
    const summary = profileSummary(id);
    if (summary && isOfferedProfile(summary)) return summary;
  }
  return null;
}
