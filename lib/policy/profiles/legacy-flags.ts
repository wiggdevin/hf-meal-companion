/** Maps the 12 legacy preference flags onto typed ProfileInstances (never pre-confirms medical items). */
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { LEGACY_PREFERENCE_FLAGS, type LegacyPreferenceFlag } from "@/lib/policy/profiles/legacy-flag-names";
import { buildProfileInstance, type RuleItemConfirmation } from "@/lib/policy/profiles/loader";
import { ruleId, type ProfileInstance } from "@/lib/policy/profiles/types";

export { LEGACY_PREFERENCE_FLAGS, type LegacyPreferenceFlag };
const CATALOG_PROFILE_IDS: Partial<Record<LegacyPreferenceFlag, readonly string[]>> = {
  vegetarian: ["vegetarian_lacto_ovo"], vegan: ["vegan"], pescatarian: ["pescatarian"],
  no_shellfish: ["allergy_crustacean", "allergy_mollusc"], no_eggs: ["allergy_egg"],
  no_soy: ["allergy_soy"], no_peanuts: ["allergy_peanut"], low_fodmap: ["ibs_low_fodmap"],
  halal: ["halal"], kosher: ["kosher"],
};
const SYNTHETIC_RULES: Partial<Record<LegacyPreferenceFlag, { profileId: string; facet: string }>> = {
  no_pork: { profileId: "legacy_no_pork", facet: "contains_ingredient:pork" },
  no_beef: { profileId: "legacy_no_beef", facet: "contains_ingredient:beef" },
};

export function legacyInstanceFromCatalog(profileId: string, confirmedAt: string): ProfileInstance | null {
  const definition = profileDefinition(profileId);
  if (!definition) return null;
  const confirmations: RuleItemConfirmation[] = definition.templates
    .filter((t) => t.strength === "never" && t.hardBasis !== null && t.hardBasis !== "user_confirmed_safety")
    .map((t) => ({ facet: t.facet, confirmed: true }));
  return buildProfileInstance(definition, { source: "user_stated", confirmedAt, confirmations });
}

export function profileInstancesForLegacyFlag(flag: LegacyPreferenceFlag, confirmedAt: string): ProfileInstance[] {
  const catalogIds = CATALOG_PROFILE_IDS[flag];
  if (catalogIds) {
    return catalogIds.map((id) => legacyInstanceFromCatalog(id, confirmedAt))
      .filter((inst): inst is ProfileInstance => inst !== null)
      .map((inst) => ({ ...inst, derivedFromFlag: true as const }));
  }
  const s = SYNTHETIC_RULES[flag];
  return s ? [{
    profileId: s.profileId, source: "user_stated", confirmedAt, options: {}, derivedFromFlag: true,
    rules: [{
      id: ruleId(s.profileId, s.facet), profileId: s.profileId, facet: s.facet,
      strength: "never", hardBasis: "user_rule", evidenceStrength: null, confirmation: "confirmed", expiresAt: null,
    }],
  }] : [];
}
export const profileInstancesForLegacyFlags = (flags: readonly LegacyPreferenceFlag[], confirmedAt: string): ProfileInstance[] =>
  flags.flatMap((flag) => profileInstancesForLegacyFlag(flag, confirmedAt));
export function legacyProfileIdsFor(flags: readonly LegacyPreferenceFlag[]): Set<string> {
  const ids = new Set<string>();
  for (const flag of flags) {
    for (const id of CATALOG_PROFILE_IDS[flag] ?? []) ids.add(id);
    if (SYNTHETIC_RULES[flag]) ids.add(SYNTHETIC_RULES[flag]!.profileId);
  }
  return ids;
}
