import type { SupabaseClient } from "@supabase/supabase-js";
import { agentPrefsOf } from "@/lib/agent-prefs";
import { HttpError } from "@/lib/server/auth";
import { readUserSettings } from "@/lib/server/query-helpers";
import { legacyProfileIdsFor, profileInstancesForLegacyFlags, type LegacyPreferenceFlag } from "@/lib/policy/profiles/legacy-flags";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import type { ProfileInstance, RuleItem } from "@/lib/policy/profiles/types";

type Row = { profile_id: string; source: string; confirmed_at: string; rules: unknown; options: unknown; notes: string | null };
const SELECT = "profile_id, source, confirmed_at, rules, options, notes";
function instanceFromRow(row: Row): ProfileInstance {
  if (!Array.isArray(row.rules)) throw new HttpError(500, "internal", "Could not read dietary profiles.");
  return {
    profileId: row.profile_id, source: row.source as ProfileInstance["source"], confirmedAt: row.confirmed_at,
    rules: row.rules as readonly RuleItem[],
    options: (row.options !== null && typeof row.options === "object" ? row.options : {}) as Readonly<Record<string, boolean>>,
    ...(row.notes !== null ? { notes: row.notes } : {}),
  };
}
export async function readStoredProfileInstances(client: SupabaseClient, userId: string): Promise<ProfileInstance[]> {
  const { data, error } = await client.from("user_dietary_profiles").select(SELECT).eq("user_id", userId);
  if (error) throw new HttpError(500, "internal", "Could not read dietary profiles.");
  return ((data ?? []) as Row[]).map(instanceFromRow);
}
const isKnownFlag = (flag: unknown) => typeof flag === "string" && normalizePreferenceFlags([flag]).length === 1;
/** The diet choices from the setup (vegetarian, halal, no eggs …). `readable` is false when the stored list is damaged or
 *  names a choice that this app does not know. An account that never made a choice has no list, and that is readable. */
export async function readLegacySettings(client: SupabaseClient, userId: string) {
  let row: { diet_prefs?: { flags?: unknown } | null; changed_at?: string | null; onboarded_at?: string | null } | null;
  try { row = await readUserSettings(client, userId, "diet_prefs, changed_at, onboarded_at"); }
  catch { throw new HttpError(500, "internal", "Could not read dietary profiles."); }
  const prefs = row?.diet_prefs ?? {}, rawFlags = prefs.flags === undefined ? [] : prefs.flags;
  const readable = typeof prefs === "object" && !Array.isArray(prefs) && Array.isArray(rawFlags) && rawFlags.every(isKnownFlag);
  const flags = normalizePreferenceFlags(Array.isArray(rawFlags) ? rawFlags.filter((f): f is string => typeof f === "string") : []);
  return { flags: flags as LegacyPreferenceFlag[], readable, agent: agentPrefsOf(prefs), since: row?.changed_at ?? row?.onboarded_at ?? "1970-01-01T00:00:00.000Z" };
}
export const readAccountProfileInstances = async (client: SupabaseClient, userId: string) =>
  (await readAccountProfileSets(client, userId)).all;
export async function readAccountProfileSets(client: SupabaseClient, userId: string) {
  const [stored, legacy] = await Promise.all([readStoredProfileInstances(client, userId), readLegacySettings(client, userId)]);
  const ids = new Set(stored.map((i) => i.profileId));
  return { stored, legacy, all: [...stored, ...profileInstancesForLegacyFlags(legacy.flags, legacy.since).filter((i) => !ids.has(i.profileId))] };
}
export const legacyBackedProfileIds = async (client: SupabaseClient, userId: string) =>
  legacyProfileIdsFor((await readLegacySettings(client, userId)).flags);
export type PutProfileInstanceInput = {
  profileId: string; source: ProfileInstance["source"]; confirmedAt: string;
  rules: readonly RuleItem[]; options?: Readonly<Record<string, boolean>>; notes?: string;
};
export async function mergeAccountProfileInstance(
  client: SupabaseClient, userId: string, profileId: string,
  build: (stored: ProfileInstance | null) => PutProfileInstanceInput,
): Promise<ProfileInstance> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await client.from("user_dietary_profiles").select(`${SELECT}, rev`)
      .eq("user_id", userId).eq("profile_id", profileId).maybeSingle();
    if (current.error) throw new HttpError(500, "internal", "Could not read the profile.");
    const stored = current.data as (Row & { rev: number }) | null;
    const input = build(stored ? instanceFromRow(stored) : null);
    const row = { user_id: userId, profile_id: profileId, source: input.source, confirmed_at: input.confirmedAt,
      rules: input.rules, options: input.options ?? {}, notes: input.notes ?? null, updated_at: new Date().toISOString() };
    const written = stored === null
      ? await client.from("user_dietary_profiles").insert({ ...row, rev: 1 }).select(SELECT).maybeSingle()
      : await client.from("user_dietary_profiles").update({ ...row, rev: stored.rev + 1 })
        .eq("user_id", userId).eq("profile_id", profileId).eq("rev", stored.rev).select(SELECT).maybeSingle();
    if (written.error && (written.error as { code?: string }).code === "23505") continue;
    if (written.error) throw new HttpError(500, "internal", "Could not save the profile.");
    if (written.data !== null) return instanceFromRow(written.data as Row);
  }
  throw new HttpError(409, "conflict", "The profile changed while saving. Try again.");
}
export async function deleteAccountProfileInstance(client: SupabaseClient, userId: string, profileId: string) {
  const { error } = await client.from("user_dietary_profiles").delete().eq("user_id", userId).eq("profile_id", profileId);
  if (error) throw new HttpError(500, "internal", "Could not remove the profile.");
}
