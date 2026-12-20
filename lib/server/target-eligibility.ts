/** Owner-scoped read of pace holds and stored birth year; any failed read throws (fail closed). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { chunk, fetchAllRows } from "@/lib/server/paged-read";
import { targetEligibility, type TargetEligibility } from "@/lib/profile/rate-eligibility";

type ProfileRef = { profileId: string; source: string | null };
type ProfileRow = { user_id: string; profile_id: unknown; source: unknown };
const stringList = (raw: unknown): string[] => Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
const asProfileRef = (r: { profile_id: unknown; source: unknown }): ProfileRef =>
  ({ profileId: r.profile_id as string, source: typeof r.source === "string" ? r.source : null });

/** Judges stored birth year and holds on `onDate` so request bodies can never bypass them. */
export async function readTargetEligibility(client: SupabaseClient, userId: string, onDate: string): Promise<TargetEligibility> {
  const [constraints, profiles, settings] = await Promise.all([
    client.from("constraint_profiles").select("conditions").eq("user_id", userId).maybeSingle(),
    client.from("user_dietary_profiles").select("profile_id, source").eq("user_id", userId),
    client.from("user_settings").select("birth_year").eq("user_id", userId).maybeSingle(),
  ]);
  if (constraints.error || profiles.error || settings.error) {
    throw new HttpError(503, "eligibility_unavailable", "Could not read the account's health answers.");
  }
  const rows = Array.isArray(profiles.data) ? profiles.data as Omit<ProfileRow, "user_id">[] : [];
  const birthYear = (settings.data as { birth_year: unknown } | null)?.birth_year;
  return targetEligibility({
    conditions: stringList((constraints.data as { conditions: unknown } | null)?.conditions),
    onDate, birthYear: typeof birthYear === "number" ? birthYear : null,
    profiles: rows.filter((r) => typeof r.profile_id === "string").map(asProfileRef),
  });
}

/** Service-role batch check for social routes: accounts allowed to show a weight figure on `onDate`. */
export async function readWeightSharingAllowed(admin: SupabaseClient, userIds: readonly string[], onDate: string): Promise<Set<string>> {
  const ids = [...new Set(userIds)];
  const conditions = new Map<string, string[]>(), birthYears = new Map<string, number>(), profiles = new Map<string, ProfileRef[]>();
  const page = <T>(table: string, cols: string, batch: string[], extraOrder?: string) =>
    fetchAllRows<T>((from, to) => {
      const q = admin.from(table).select(cols).in("user_id", batch).order("user_id");
      return (extraOrder ? q.order(extraOrder) : q).range(from, to) as PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
    });
  for (const batch of chunk(ids)) {
    const [constraintRows, settingsRows, profileRows] = await Promise.all([
      page<{ user_id: string; conditions: unknown }>("constraint_profiles", "user_id, conditions", batch),
      page<{ user_id: string; birth_year: unknown }>("user_settings", "user_id, birth_year", batch),
      page<ProfileRow>("user_dietary_profiles", "user_id, profile_id, source", batch, "profile_id"),
    ]);
    for (const r of constraintRows) if (Array.isArray(r.conditions)) conditions.set(r.user_id, stringList(r.conditions));
    for (const r of settingsRows) if (typeof r.birth_year === "number") birthYears.set(r.user_id, r.birth_year);
    for (const r of profileRows) profiles.set(r.user_id, [...profiles.get(r.user_id) ?? [], asProfileRef(r)]);
  }
  return new Set(ids.filter((id) => {
    const { minor, holds } = targetEligibility({ conditions: conditions.get(id), birthYear: birthYears.get(id) ?? null, onDate, profiles: profiles.get(id) });
    return !minor && holds.length === 0;
  }));
}
