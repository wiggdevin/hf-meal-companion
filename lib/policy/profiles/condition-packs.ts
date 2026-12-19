/** Opt-in condition packs (soft rules + confirmable safety items), gated by CONDITION_PACKS_ENABLED=1. */
import type { RawProfile } from "@/lib/policy/profiles/schema";
import type { EvidenceStrength, HardBasis, RuleStrength } from "@/lib/policy/profiles/types";

export const CLINICIAN_ADVICE_FIRST_NOTE = "Your clinician's advice comes first.";
const PACK_CATEGORIES: readonly string[] = ["medical_condition", "clinician_directive"];
export type ConditionPackSoftRule = {
  facet: string; strength: RuleStrength; evidenceStrength: EvidenceStrength; sourceCitationId: string | null;
};
export type ConditionPackSafetyItem = { facet: string; hardBasis: HardBasis };
export type ConditionPack = {
  profileId: string; label: string; softRules: readonly ConditionPackSoftRule[];
  confirmableSafetyItems: readonly ConditionPackSafetyItem[]; clinicianNote: typeof CLINICIAN_ADVICE_FIRST_NOTE;
};
export type ConditionPacksEnv = { CONDITION_PACKS_ENABLED?: string };
export const isConditionPackCategory = (category: string): boolean => PACK_CATEGORIES.includes(category);
export function conditionPackFrom(profile: RawProfile): ConditionPack | null {
  if (!isConditionPackCategory(profile.category)) return null;
  const sourceCitationId = profile.citations[0]?.id ?? null;
  const rule = (facet: string, strength: RuleStrength): ConditionPackSoftRule =>
    ({ facet, strength, evidenceStrength: profile.evidence.strength, sourceCitationId });
  const softRules = [...profile.soft_limit_facets.map((f) => rule(f, "limit")), ...profile.prefer_facets.map((f) => rule(f, "prefer"))];
  const confirmableSafetyItems: ConditionPackSafetyItem[] = profile.hard_basis === "user_confirmed_safety"
    ? profile.hard_avoid_facets.map((facet) => ({ facet, hardBasis: "user_confirmed_safety" as const })) : [];
  if (softRules.length === 0 && confirmableSafetyItems.length === 0) return null;
  return { profileId: profile.id, label: profile.label, softRules, confirmableSafetyItems, clinicianNote: CLINICIAN_ADVICE_FIRST_NOTE };
}
export const conditionPacks = (profiles: readonly RawProfile[]): ConditionPack[] =>
  profiles.map(conditionPackFrom).filter((p): p is ConditionPack => p !== null);
export const conditionPacksEnabled = (env?: ConditionPacksEnv): boolean =>
  (env?.CONDITION_PACKS_ENABLED ?? process.env.CONDITION_PACKS_ENABLED) === "1";
export const availableConditionPacks = (profiles: readonly RawProfile[], env?: ConditionPacksEnv): ConditionPack[] =>
  conditionPacksEnabled(env) ? conditionPacks(profiles) : [];
