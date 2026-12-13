/**
 * JADOS Social server authorization boundary.
 *
 * Always invokes `requireUser(req)` FIRST (enforcing JWT + `x-smc-account`) before any query or
 * `adminClient()` call, then verifies 18+ adult status using `public.social_accounts` (falling back
 * to `user_settings` DOB if present) against the caller's `accountDay`. Only after adult status is
 * verified does it load `adminClient()` and read `social.profiles`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountDay } from "@/lib/server/account-day";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import type { EligibilityProfile } from "@/lib/profile/rate-eligibility";
import { evaluateStrictAdultEligibility } from "@/lib/social/adult";
import type { FlexChip, SocialProfilePublic, Tribe } from "@/lib/social/types";

export const ADULT_REQUIRED_MESSAGE =
  "JADOS community is strictly 18+ with a verified birth date.";
export const SOCIAL_OPT_IN_REQUIRED_MESSAGE =
  "JADOS community requires an active social opt-in.";

export type SocialAccountRow = {
  user_id: string;
  public_profile_id: string;
  adult_verified: boolean;
  adult_birth_date: string | null;
  adult_verified_at: string | null;
  tribe: Tribe | null;
  social_opted_in: boolean;
  updated_at: string;
};

export type SocialProfileRow = {
  public_profile_id: string;
  handle: string;
  display_name: string;
  bio: string;
  avatar_path: string | null;
  tribe: Tribe;
  city: string | null;
  is_adult: boolean;
  is_active: boolean;
};

export type AdultSocialContext = {
  userId: string;
  client: SupabaseClient;
  admin: SupabaseClient;
  today: string;
  account: SocialAccountRow | null;
  publicProfileId: string | null;
  profile: SocialProfilePublic | null;
  profileRow: SocialProfileRow | null;
};

export function clientDayFromRequest(req: Request): string | null {
  try {
    return new URL(req.url).searchParams.get("date");
  } catch {
    return null;
  }
}

/** Reads an optional YYYY-MM-DD birth date stored on `user_settings`, if any column carries one. */
export async function readFallbackBirthDate(
  client: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("user_settings")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not verify account eligibility.");
  }
  const row = (data ?? null) as Record<string, unknown> | null;
  if (!row) return null;
  for (const key of ["adult_birth_date", "birth_date", "dob"] as const) {
    const val = row[key];
    if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  }
  return null;
}

export async function readSocialAccount(
  client: SupabaseClient,
  userId: string,
): Promise<SocialAccountRow | null> {
  const { data, error } = await client
    .from("social_accounts")
    .select("user_id, public_profile_id, adult_verified, adult_birth_date, adult_verified_at, tribe, social_opted_in, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load social account status.");
  }
  return (data ?? null) as SocialAccountRow | null;
}

type AccountAgeSignals = {
  birthYear: unknown;
  fallbackBirthDate: string | null;
  dietaryProfiles: EligibilityProfile[];
};

function extractSettingsBirthDate(row: Record<string, unknown> | null): string | null {
  if (!row) return null;
  for (const key of ["adult_birth_date", "birth_date", "dob"] as const) {
    const val = row[key];
    if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  }
  const inputs = row.profile_inputs;
  if (inputs && typeof inputs === "object") {
    const raw = (inputs as Record<string, unknown>).birthDate;
    if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  }
  return null;
}

async function readAccountAgeSignals(
  client: SupabaseClient,
  userId: string,
): Promise<AccountAgeSignals> {
  const [settingsRes, profilesRes] = await Promise.all([
    client.from("user_settings").select("*").eq("user_id", userId).maybeSingle(),
    client.from("user_dietary_profiles").select("profile_id, source").eq("user_id", userId),
  ]);
  if (settingsRes.error || profilesRes.error) {
    throw new HttpError(503, "social_unavailable", "Could not verify account eligibility.");
  }
  const settingsRow = (settingsRes.data ?? null) as Record<string, unknown> | null;
  const rawProfiles = Array.isArray(profilesRes.data)
    ? (profilesRes.data as { profile_id?: unknown; source?: unknown }[])
    : [];
  const dietaryProfiles: EligibilityProfile[] = rawProfiles
    .filter((row): row is { profile_id: string; source?: unknown } => typeof row.profile_id === "string")
    .map((row) => ({
      profileId: row.profile_id,
      source: typeof row.source === "string" ? row.source : null,
    }));
  return {
    birthYear: settingsRow ? settingsRow.birth_year : undefined,
    fallbackBirthDate: extractSettingsBirthDate(settingsRow),
    dietaryProfiles,
  };
}

/**
 * Resolves the verified 18+ birth date from `social_accounts`.
 * Requires explicit 18+ affirmation (`adult_verified === true`), a valid exact birth date
 * establishing adulthood on `today`, no `minor_under_18` dietary profile, and no conflicting
 * `user_settings.birth_year` or fallback DOB. Fails closed with 403 `adult_required` when
 * absent, unverified, conflicting, or under 18 on `today`.
 */
export async function resolveVerifiedAdultBirthDate(
  client: SupabaseClient,
  userId: string,
  today: string,
  existingAccount?: SocialAccountRow | null,
): Promise<{ account: SocialAccountRow; birthDate: string }> {
  const [account, signals] = await Promise.all([
    existingAccount === undefined
      ? readSocialAccount(client, userId)
      : Promise.resolve(existingAccount),
    readAccountAgeSignals(client, userId),
  ]);

  if (!account) {
    throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  }

  const verdict = evaluateStrictAdultEligibility({
    birthDate: account.adult_birth_date,
    onDate: today,
    birthYear: signals.birthYear,
    fallbackBirthDate: signals.fallbackBirthDate,
    adultVerified: account.adult_verified === true,
    socialOptedIn: true,
    dietaryProfiles: signals.dietaryProfiles,
  });

  if (!verdict.allowed) {
    throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  }
  return { account, birthDate: verdict.birthDate };
}

function toPublicProfileShell(
  row: SocialProfileRow,
  badges: FlexChip[] = [],
  counts: { followerCount?: number; followingCount?: number } = {},
): SocialProfilePublic {
  return {
    publicProfileId: row.public_profile_id,
    handle: row.handle,
    displayName: row.display_name,
    bio: row.bio ?? "",
    tribe: row.tribe,
    city: row.city ?? null,
    followerCount: counts.followerCount ?? 0,
    followingCount: counts.followingCount ?? 0,
    badges,
  };
}

/**
 * Authenticates the caller via `requireUser(req)`, verifies 18+ adult status on the account's
 * local day, and only then creates `adminClient()` and resolves the caller's `social.profiles` row
 * (returning `profile: null` if onboarding/handle setup has not been completed yet).
 */
export async function requireAdultSocialUser(
  req: Request,
  preAuth?: { userId: string; client: SupabaseClient },
): Promise<AdultSocialContext> {
  const { userId, client } = preAuth ?? (await requireUser(req));
  // Never let an untrusted `?date=` query parameter advance the reference date used for 18+ checks.
  const day = await accountDay(client, userId, {
    purpose: "requireAdultSocialUser",
  });
  const requestedDay = clientDayFromRequest(req);
  const ageCheckDate =
    requestedDay && /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) && requestedDay < day.date
      ? requestedDay
      : day.date;
  const { account } = await resolveVerifiedAdultBirthDate(client, userId, ageCheckDate);
  if (account.social_opted_in !== true) {
    throw new HttpError(403, "social_opt_in_required", SOCIAL_OPT_IN_REQUIRED_MESSAGE);
  }

  const admin = adminClient();

  const { data: profileData, error: profileErr } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id, handle, display_name, bio, avatar_path, tribe, city, is_adult, is_active")
    .eq("user_id", userId)
    .maybeSingle();

  if (profileErr) {
    throw new HttpError(503, "social_unavailable", "Could not load social profile.");
  }

  let profileRow = (profileData ?? null) as SocialProfileRow | null;
  if (profileRow && !profileRow.is_adult) {
    const { error: syncErr } = await admin
      .schema("social")
      .from("profiles")
      .update({ is_adult: true, updated_at: new Date().toISOString() })
      .eq("public_profile_id", profileRow.public_profile_id);
    if (!syncErr) {
      profileRow = { ...profileRow, is_adult: true };
    }
  }

  if (profileRow && !profileRow.is_active) {
    throw new HttpError(403, "social_profile_inactive", "This social profile is inactive.");
  }

  const publicProfileId = profileRow?.public_profile_id ?? account?.public_profile_id ?? null;

  return {
    userId,
    client,
    admin,
    today: day.date,
    account,
    publicProfileId,
    profile: profileRow ? toPublicProfileShell(profileRow) : null,
    profileRow,
  };
}

/** Requires both 18+ verification and a created `social.profiles` handle/profile row. */
export function assertSocialProfileReady(
  ctx: AdultSocialContext,
): asserts ctx is AdultSocialContext & {
  publicProfileId: string;
  profile: SocialProfilePublic;
  profileRow: SocialProfileRow;
} {
  if (!ctx.publicProfileId || !ctx.profile || !ctx.profileRow) {
    throw new HttpError(
      409,
      "social_profile_required",
      "Set up your JADOS handle and tribe profile before doing that.",
    );
  }
}
