// Loads constraint_profiles and dietary-profile hard rules in parallel; legacy flags stay on preferenceFlags only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import type { ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { getProfile, type StoredProfile } from "@/lib/server/constraints";
import { readAccountProfileSets } from "@/lib/server/dietary-profiles";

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
