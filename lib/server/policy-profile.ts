// Loads constraint_profiles and dietary-profile hard rules in parallel; legacy flags stay on preferenceFlags only.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import type { ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";
import { ruleId, type ProfileInstance } from "@/lib/policy/profiles/types";
import { getProfile, type StoredProfile } from "@/lib/server/constraints";
import { readAccountProfileSets } from "@/lib/server/dietary-profiles";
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
const unreadableRules = (asOf: Date): ProfileRuleSet => ({ asOf, items: [{
  id: ruleId("unreadable", "rules_unreadable"), profileId: "unreadable", facet: "rules_unreadable", strength: "never",
  hardBasis: "user_rule", evidenceStrength: null, confirmation: "confirmed", expiresAt: null,
}] });

/** The rules behind a verdict on a searched, scanned or photographed food. A failed read of the diet rules clears no food. */
export async function readVerdictProfile(client: SupabaseClient, userId: string, asOf = new Date()): Promise<ConstraintProfile> {
  const [profile, sets] = await Promise.all([
    loadConstraintProfile(client, userId),
    readAccountProfileSets(client, userId).catch((error: unknown) => {
      console.warn("[policy-profile] diet rules unreadable; no food reads as allowed", { error });
      return null;
    }),
  ]);
  return sets
    ? { ...profile, profileRules: activeHardRulesFor(sets.stored, asOf), profileIds: sets.all.map((i) => i.profileId) }
    : { ...profile, profileRules: unreadableRules(asOf) };
}
