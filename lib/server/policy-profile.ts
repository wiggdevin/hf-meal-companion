// Loads constraint_profiles and dietary-profile hard rules in parallel; legacy flags stay on preferenceFlags only.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AgentPrefs } from "@/lib/agent-prefs";
import { evaluatePolicy, unresolvedFacets, type ConstraintProfile, type PolicyEvidence, type PolicyMark, type PolicyVerdict } from "@/lib/policy/constraints";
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
): Promise<{ profile: PolicyProfile; rev: number; instances: ProfileInstance[]; dietFlags: readonly PolicyPreferenceFlag[]; agent?: AgentPrefs }> {
  const [{ profile, rev }, { stored, all, legacy }] = await Promise.all([
    getProfile(client, userId), readAccountProfileSets(client, userId),
  ]);
  return {
    profile: { ...profile, profileRules: activeHardRulesFor(stored, asOf), profileIds: all.map((i) => i.profileId) },
    rev, instances: all, dietFlags: legacy?.flags ?? [], ...(legacy ? { agent: legacy.agent } : {}),
  };
}

/** A rule that no evidence can answer: nothing reads as allowed while it is in force. */
const UNREADABLE: ProfileRuleSet["items"][number] = {
  id: ruleId("unreadable", "rules_unreadable"), profileId: "unreadable", facet: "rules_unreadable", strength: "never",
  hardBasis: "user_rule", evidenceStrength: null, confirmation: "confirmed", expiresAt: null,
};

export type VerdictProfile = ConstraintProfile & { preferenceFlags?: readonly PolicyPreferenceFlag[] };
const STRICTEST_FIRST: PolicyVerdict["verdict"][] = ["blocked", "unverified", "allowed"];
/** An installed app refuses a coach card with more marks than this on one food. */
const MAX_MARKS = 40;
/** What decides the verdict comes first, so the marks that are left out never change it. */
function withFewMarks(policy: PolicyVerdict): PolicyVerdict {
  if (!policy.marks || policy.marks.length <= MAX_MARKS) return policy;
  const open = unresolvedFacets(policy.marks);
  const place = (m: PolicyMark) => m.outcome === "present" ? 0 : m.outcome === "absent" ? 2 : open.has(m.facet) ? 1 : 3;
  return { ...policy, marks: [...policy.marks].sort((a, b) => place(a) - place(b)).slice(0, MAX_MARKS) };
}
/** One food under all rules of the account. The diet choices from the setup count as in the plan and the log, and never clear a food. */
export function judgeFood(profile: VerdictProfile, evidence: PolicyEvidence): PolicyVerdict {
  const plain = evaluatePolicy(profile, evidence);
  if (!profile.preferenceFlags?.length) return withFewMarks(plain);
  const judged = evaluatePolicy(profile, { ...evidence, preferenceFlags: profile.preferenceFlags });
  return withFewMarks(STRICTEST_FIRST.indexOf(plain.verdict) < STRICTEST_FIRST.indexOf(judged.verdict) ? plain : judged);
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
