// Loads constraint_profiles and dietary-profile hard rules in parallel; legacy flags stay on preferenceFlags only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { evaluatePolicy, type ConstraintProfile, type PolicyEvidence, type PolicyVerdict } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import type { ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";
import { ruleId, type ProfileInstance } from "@/lib/policy/profiles/types";
import { getProfile, type StoredProfile } from "@/lib/server/constraints";
import { readAccountProfileSets, readLegacySettings, readStoredProfileInstances } from "@/lib/server/dietary-profiles";
import { loadConstraintProfile } from "@/lib/server/query-helpers";

export type PolicyProfile = StoredProfile & { profileRules: ProfileRuleSet };

export async function readPolicyProfile(
  client: SupabaseClient, userId: string, asOf: Date,
): Promise<{ profile: PolicyProfile; rev: number; instances: ProfileInstance[] }> {
  const [{ profile, rev }, { stored, all }] = await Promise.all([
    getProfile(client, userId), readAccountProfileSets(client, userId),
  ]);
  return {
    profile: { ...profile, profileRules: activeHardRulesFor(stored, asOf), profileIds: all.map((i) => i.profileId) },
    rev, instances: all,
  };
}

/** A rule that no evidence can answer: nothing reads as allowed while it is in force. */
const UNREADABLE: ProfileRuleSet["items"][number] = {
  id: ruleId("unreadable", "rules_unreadable"), profileId: "unreadable", facet: "rules_unreadable", strength: "never",
  hardBasis: "user_rule", evidenceStrength: null, confirmation: "confirmed", expiresAt: null,
};

export type VerdictProfile = ConstraintProfile & { preferenceFlags?: readonly PolicyPreferenceFlag[] };
const STRICTEST_FIRST: PolicyVerdict["verdict"][] = ["blocked", "unverified", "allowed"];
/** One food under all rules of the account. The diet choices from the setup count as in the plan and the log, and never clear a food. */
export function judgeFood(profile: VerdictProfile, evidence: PolicyEvidence): PolicyVerdict {
  const plain = evaluatePolicy(profile, evidence);
  if (!profile.preferenceFlags?.length) return plain;
  const judged = evaluatePolicy(profile, { ...evidence, preferenceFlags: profile.preferenceFlags });
  return STRICTEST_FIRST.indexOf(plain.verdict) < STRICTEST_FIRST.indexOf(judged.verdict) ? plain : judged;
}

/** The rules behind a verdict on a searched, scanned or photographed food. A failed read of the diet rules clears no food. */
export async function readVerdictProfile(client: SupabaseClient, userId: string, asOf = new Date()): Promise<VerdictProfile> {
  const [profile, sets] = await Promise.all([
    loadConstraintProfile(client, userId),
    readAccountProfileSets(client, userId).catch((error: unknown) => {
      console.warn("[policy-profile] diet rules unreadable; no food reads as allowed", { error });
      return null;
    }),
  ]);
  // One of the two reads may still answer: a rule we can read goes on blocking what it names.
  const [stored, legacy] = sets ? [sets.stored, sets.legacy] : await Promise.all([
    readStoredProfileInstances(client, userId).catch(() => []), readLegacySettings(client, userId).catch(() => null)]);
  const rules = activeHardRulesFor(stored, asOf);
  return { ...profile, profileRules: sets && sets.legacy.readable ? rules : { ...rules, items: [...rules.items, UNREADABLE] },
    profileIds: (sets?.all ?? stored).map((i) => i.profileId), preferenceFlags: legacy?.flags ?? [] };
}
