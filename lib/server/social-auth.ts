/** JADOS Social server auth boundary: requireUser -> UTC-12 18+ & opt-in check -> adminClient -> social.profiles. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EligibilityProfile } from "@/lib/profile/rate-eligibility";
import { accountDay, isoDateIn } from "@/lib/server/account-day";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { evaluateStrictAdultEligibility } from "@/lib/social/adult";
import type { SocialProfilePublic, Tribe } from "@/lib/social/types";

export const ADULT_REQUIRED_MESSAGE = "JADOS community is strictly 18+ with a verified birth date.";
export const SOCIAL_OPT_IN_REQUIRED_MESSAGE = "JADOS community requires an active social opt-in.";

export type SocialAccountRow = {
  user_id: string; public_profile_id: string; adult_verified: boolean;
  adult_birth_date: string | null; adult_verified_at: string | null;
  tribe: Tribe | null; social_opted_in: boolean; updated_at: string;
};

export type SocialProfileRow = {
  public_profile_id: string; handle: string; display_name: string; bio: string;
  avatar_path: string | null; tribe: Tribe; city: string | null; is_adult: boolean; is_active: boolean;
};

export type AdultSocialContext = {
  userId: string; client: SupabaseClient; admin: SupabaseClient; today: string;
  account: SocialAccountRow | null; publicProfileId: string | null;
  profile: SocialProfilePublic | null; profileRow: SocialProfileRow | null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ACCOUNT_COLS = "user_id, public_profile_id, adult_verified, adult_birth_date, adult_verified_at, tribe, social_opted_in, updated_at";
const PROFILE_COLS = "public_profile_id, handle, display_name, bio, avatar_path, tribe, city, is_adult, is_active";

function extractSettingsBirthDate(row: Record<string, unknown> | null): string | null {
  if (!row) return null;
  for (const key of ["adult_birth_date", "birth_date", "dob"] as const) {
    if (typeof row[key] === "string" && DATE_RE.test(row[key])) return row[key];
  }
  const raw = (row.profile_inputs as Record<string, unknown> | null | undefined)?.birthDate;
  return typeof raw === "string" && DATE_RE.test(raw) ? raw : null;
}

export async function readSocialAccount(client: SupabaseClient, userId: string): Promise<SocialAccountRow | null> {
  const { data, error } = await client.from("social_accounts").select(ACCOUNT_COLS).eq("user_id", userId).maybeSingle();
  if (error) throw new HttpError(503, "social_unavailable", "Could not load social account status.");
  return (data ?? null) as SocialAccountRow | null;
}

export async function readAccountAgeSignals(
  client: SupabaseClient,
  userId: string,
): Promise<{ birthYear: unknown; fallbackBirthDate: string | null; dietaryProfiles: EligibilityProfile[] }> {
  const [settingsRes, profilesRes] = await Promise.all([
    client.from("user_settings").select("*").eq("user_id", userId).maybeSingle(),
    client.from("user_dietary_profiles").select("profile_id, source").eq("user_id", userId),
  ]);
  if (settingsRes.error || profilesRes.error) {
    throw new HttpError(503, "social_unavailable", "Could not verify account eligibility.");
  }
  const settingsRow = (settingsRes.data ?? null) as Record<string, unknown> | null;
  const dietaryProfiles = (Array.isArray(profilesRes.data) ? (profilesRes.data as { profile_id?: unknown; source?: unknown }[]) : [])
    .filter((r): r is { profile_id: string; source?: unknown } => typeof r.profile_id === "string")
    .map((r) => ({ profileId: r.profile_id, source: typeof r.source === "string" ? r.source : null }));
  return {
    birthYear: settingsRow?.birth_year,
    fallbackBirthDate: extractSettingsBirthDate(settingsRow),
    dietaryProfiles,
  };
}

export async function resolveVerifiedAdultBirthDate(
  client: SupabaseClient,
  userId: string,
  today: string,
  existingAccount?: SocialAccountRow | null,
): Promise<{ account: SocialAccountRow; birthDate: string }> {
  const [account, signals] = await Promise.all([
    existingAccount === undefined ? readSocialAccount(client, userId) : Promise.resolve(existingAccount),
    readAccountAgeSignals(client, userId),
  ]);
  if (!account) throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  const verdict = evaluateStrictAdultEligibility({
    birthDate: account.adult_birth_date,
    onDate: today,
    birthYear: signals.birthYear,
    fallbackBirthDate: signals.fallbackBirthDate,
    adultVerified: account.adult_verified === true,
    socialOptedIn: true,
    dietaryProfiles: signals.dietaryProfiles,
  });
  if (!verdict.allowed) throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  return { account, birthDate: verdict.birthDate };
}

export async function requireAdultSocialUser(
  req: Request,
  preAuth?: { userId: string; client: SupabaseClient },
): Promise<AdultSocialContext> {
  const { userId, client } = preAuth ?? (await requireUser(req));
  const day = await accountDay(client, userId, { purpose: "requireAdultSocialUser" });
  // Date 18+ verification by UTC-12 so client-controlled `?date=` or time_zone cannot open access early.
  const { account } = await resolveVerifiedAdultBirthDate(client, userId, isoDateIn("Etc/GMT+12"));
  if (account.social_opted_in !== true) {
    throw new HttpError(403, "social_opt_in_required", SOCIAL_OPT_IN_REQUIRED_MESSAGE);
  }

  const admin = adminClient();
  const { data, error } = await admin
    .schema("social")
    .from("profiles")
    .select(PROFILE_COLS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new HttpError(503, "social_unavailable", "Could not load social profile.");

  const profileRow = (data ?? null) as SocialProfileRow | null;
  if (profileRow && !profileRow.is_adult) throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  if (profileRow && !profileRow.is_active) {
    throw new HttpError(403, "social_profile_inactive", "This social profile is inactive.");
  }
  const profile: SocialProfilePublic | null = profileRow
    ? {
        publicProfileId: profileRow.public_profile_id,
        handle: profileRow.handle,
        displayName: profileRow.display_name,
        bio: profileRow.bio ?? "",
        tribe: profileRow.tribe,
        city: profileRow.city ?? null,
        followerCount: 0,
        followingCount: 0,
        badges: [],
      }
    : null;

  return {
    userId,
    client,
    admin,
    today: day.date,
    account,
    publicProfileId: profileRow?.public_profile_id ?? account.public_profile_id ?? null,
    profile,
    profileRow,
  };
}

export function assertSocialProfileReady(
  ctx: AdultSocialContext,
): asserts ctx is AdultSocialContext & {
  publicProfileId: string;
  profile: SocialProfilePublic;
  profileRow: SocialProfileRow;
} {
  if (!ctx.publicProfileId || !ctx.profile || !ctx.profileRow) {
    throw new HttpError(409, "social_profile_required", "Set up your JADOS handle and tribe profile before doing that.");
  }
}
