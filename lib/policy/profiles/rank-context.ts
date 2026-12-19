/** Resolves only the facets referenced by a user's profile instances for soft ranking. */
import type { FacetOutcome } from "@/lib/policy/facet-rules";
import { profileFacetOutcome, type ProfileFacetEvidence } from "@/lib/policy/profiles/hard-rules";
import type { ProfileInstance } from "@/lib/policy/profiles/types";

export function facetsForFood(
  instances: readonly ProfileInstance[], evidence: ProfileFacetEvidence,
): Partial<Record<string, FacetOutcome>> {
  const facets: Partial<Record<string, FacetOutcome>> = {};
  for (const inst of instances) {
    for (const rule of inst.rules) {
      if (facets[rule.facet] === undefined) facets[rule.facet] = profileFacetOutcome(rule.facet, evidence);
    }
  }
  return facets;
}
