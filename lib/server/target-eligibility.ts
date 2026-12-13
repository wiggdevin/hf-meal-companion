/**
 * The server's read of an account's pace holds (lib/profile/rate-eligibility.ts; question set
 * §8b G1–G3). Every target write path reads this itself — the targets route, the profile
 * recompute, a pinned (authored) revision and the weekly proposal — so a Settings edit, a coach
 * `update_profile` or an old phone can never set a loss or gain pace for a held account.
 *
 * Two owner-scoped reads (explicit `user_id`): the constraint row's `conditions` and the
 * account's stored dietary-profile ids and sources. A failed read throws: a target is never
 * written on the guess that the account has no hold.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk, fetchAllRows } from "@/lib/server/paged-read";
import { targetEligibility, type TargetEligibility } from "@/lib/profile/rate-eligibility";

type ConditionsRow = { conditions: unknown } | null;
type ProfileRow = { profile_id: unknown; source: unknown };

type SettingsRow = { birth_year: unknown } | null;

/**
 * `onDate` (YYYY-MM-DD, the date the revision takes effect) is required: the STORED birth year is
 * judged on it, so a request that supplies its own adult birth year (a direct derive) or none at
 * all (a pinned revision) still builds nothing for an account whose stored year is under 18.
 */
export async function readTargetEligibility(
  client: SupabaseClient, userId: string, onDate: string,
): Promise<TargetEligibility> {
  const [constraints, profiles, settings] = await Promise.all([
    client.from("constraint_profiles").select("conditions").eq("user_id", userId).maybeSingle(),
    client.from("user_dietary_profiles").select("profile_id, source").eq("user_id", userId),
    client.from("user_settings").select("birth_year").eq("user_id", userId).maybeSingle(),
  ]);
  if (constraints.error || profiles.error || settings.error) {
    throw new HttpError(503, "eligibility_unavailable", "Could not read the account's health answers.");
  }
  const raw = (constraints.data as ConditionsRow)?.conditions;
  const conditions = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string")
    : [];
  const rows = Array.isArray(profiles.data) ? profiles.data as ProfileRow[] : [];
  const birthYear = (settings.data as SettingsRow)?.birth_year;
  return targetEligibility({
    conditions,
    onDate,
    birthYear: typeof birthYear === "number" ? birthYear : null,
    profiles: rows.filter((row) => typeof row.profile_id === "string").map((row) => ({
      profileId: row.profile_id as string,
      source: typeof row.source === "string" ? row.source : null,
    })),
  });
}

/**
 * The accounts among `userIds` that may show a weight figure to other people on `onDate`: not a
 * minor and under no hold (an eating-disorder answer included). Service-role read, for the social
 * routes. Any failed page throws; the caller then shows no weight figure at all.
 */
export async function readWeightSharingAllowed(
  admin: SupabaseClient, userIds: readonly string[], onDate: string,
): Promise<Set<string>> {
  const ids = [...new Set(userIds)];
  const conditions = new Map<string, string[]>();
  const birthYears = new Map<string, number>();
  const profiles = new Map<string, { profileId: string; source: string | null }[]>();
  for (const batch of chunk(ids)) {
    const [constraintRows, settingsRows, profileRows] = await Promise.all([
      fetchAllRows<{ user_id: string; conditions: unknown }>((from, to) => admin.from("constraint_profiles")
        .select("user_id, conditions").in("user_id", batch).order("user_id").range(from, to)),
      fetchAllRows<{ user_id: string; birth_year: unknown }>((from, to) => admin.from("user_settings")
        .select("user_id, birth_year").in("user_id", batch).order("user_id").range(from, to)),
      fetchAllRows<{ user_id: string; profile_id: string; source: string | null }>((from, to) =>
        admin.from("user_dietary_profiles").select("user_id, profile_id, source").in("user_id", batch)
          .order("user_id").order("profile_id").range(from, to)),
    ]);
    for (const row of constraintRows) {
      if (Array.isArray(row.conditions)) {
        conditions.set(row.user_id, row.conditions.filter((c): c is string => typeof c === "string"));
      }
    }
    for (const row of settingsRows) if (typeof row.birth_year === "number") birthYears.set(row.user_id, row.birth_year);
    for (const row of profileRows) {
      profiles.set(row.user_id, [...profiles.get(row.user_id) ?? [], { profileId: row.profile_id, source: row.source }]);
    }
  }
  return new Set(ids.filter((id) => {
    const { minor, holds } = targetEligibility({
      conditions: conditions.get(id), birthYear: birthYears.get(id) ?? null, onDate, profiles: profiles.get(id),
    });
    return !minor && holds.length === 0;
  }));
}
