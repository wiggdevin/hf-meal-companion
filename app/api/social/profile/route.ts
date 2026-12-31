import { randomUUID } from "node:crypto";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { accountDay, isoDateIn } from "@/lib/server/account-day";
import { recomputeFlexChips, FLEX_METRICS } from "@/lib/server/flex-chips";
import { ADULT_REQUIRED_MESSAGE, SOCIAL_OPT_IN_REQUIRED_MESSAGE, readAccountAgeSignals, readSocialAccount,
  type SocialAccountRow } from "@/lib/server/social-auth";
import { hideCounts } from "@/lib/server/social-challenges";
import { countOpenReports, isSocialReviewer } from "@/lib/server/social-review";
import { createOptInCache, hydrateProfiles, moderateAndAuditText, signSocialMediaUrl } from "@/lib/server/social-store";
import { isCalendarDate } from "@/lib/server/validate";
import { evaluateStrictAdultEligibility } from "@/lib/social/adult";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import type { FlexChip, FlexMetric, SocialProfilePublic, Tribe } from "@/lib/social/types";
import { enforceRateLimit, HttpError, readJson, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs"; export const dynamic = "force-dynamic";
/** UTC-12: neither `?date=` nor stored time zone can advance an 18+ birthday check. */
const AGE_TZ = "Etc/GMT+12";
const profilePutSchema = z.object({
  handle: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/, "Handle must be 3-24 lowercase letters, numbers, or underscores."),
  displayName: z.string().trim().min(1).max(50), bio: z.string().trim().max(240).optional(),
  tribe: z.enum(["sweet", "salty"]), city: z.string().trim().max(60).nullable().optional(), birthDate: z.string().trim().optional(),
  consents: z.object({
    weight_milestone: z.boolean().optional(), avg_meal_cost: z.boolean().optional(), active_streak: z.boolean().optional(),
  }).optional(),
});
type Client = Awaited<ReturnType<typeof requireUser>>["client"];
type Admin = ReturnType<typeof adminClient>;
type ConsentRow = { metric: FlexMetric; enabled: boolean; consent_version: number };
type ProfileRow = {
  public_profile_id: string; avatar_path: string | null; bio?: string | null; city?: string | null; is_adult: boolean; is_active: boolean;
};
const emptyFlags = (): Record<FlexMetric, boolean> => ({ weight_milestone: false, avg_meal_cost: false, active_streak: false });
const changed = () => new HttpError(409, "social_state_changed", "Your community membership changed while saving. Please try again.");
const err503 = (msg: string) => new HttpError(503, "social_unavailable", msg);
const resBody = (
  adultVerified: boolean, tribe: Tribe | null, socialOptedIn: boolean, profile: SocialProfilePublic | null,
  avatarUrl: string | null, consents: Record<FlexMetric, boolean>, badges: FlexChip[],
) => ({ adultVerified, hasProfile: profile !== null, tribe, socialOptedIn, profile, avatarUrl, consents, badges });
const emptyRes = (account: SocialAccountRow | null, consents: Record<FlexMetric, boolean>, adultVerified: boolean) =>
  resBody(adultVerified, account?.tribe ?? null, account?.social_opted_in ?? false, null, null, consents, []);
async function readConsents(client: Client, userId: string) {
  const { data, error } = await client.from("social_metric_consents").select("metric, enabled, consent_version").eq("user_id", userId);
  if (error) throw err503("Could not load metric consents.");
  const flags = emptyFlags(), versions: Record<FlexMetric, number> = { weight_milestone: 1, avg_meal_cost: 1, active_streak: 1 };
  for (const row of (data ?? []) as ConsentRow[]) {
    if (!(row.metric in flags)) continue;
    flags[row.metric] = row.enabled === true;
    versions[row.metric] = Number.isInteger(row.consent_version) && row.consent_version >= 1 ? row.consent_version : 1;
  }
  return { flags, versions };
}
async function revokeConsents(client: Client, userId: string, nowIso: string): Promise<void> {
  const { error } = await client.from("social_metric_consents")
    .update({ enabled: false, enabled_at: null, revoked_at: nowIso, updated_at: nowIso }).eq("user_id", userId).eq("enabled", true);
  if (error) throw err503("Could not turn off community metric consents.");
}
async function loadInputs(client: Client, userId: string, purpose: string) {
  const day = await accountDay(client, userId, { purpose });
  const [account, signals, consents] = await Promise.all([
    readSocialAccount(client, userId), readAccountAgeSignals(client, userId), readConsents(client, userId),
  ]);
  return { day, ageDate: isoDateIn(AGE_TZ), account, signals, consents };
}
/** A health answer or an unreadable one turns the weight badge off, and its switch is not offered. */
const readWeightBadgeOff = (admin: Admin, userId: string, date: string): Promise<boolean> =>
  readTargetEligibility(admin, userId, date).then((e) => e.minor || e.holds.length > 0, () => true);
async function readProfile(admin: Admin, userId: string, cols: string, msg: string): Promise<ProfileRow | null> {
  const { data, error } = await admin.schema("social").from("profiles").select(cols).eq("user_id", userId).maybeSingle();
  if (error) throw err503(msg);
  return (data ?? null) as ProfileRow | null;
}
const checkAdult = (
  signals: Awaited<ReturnType<typeof readAccountAgeSignals>>, onDate: string,
  birthDate: string | null, adultVerified: boolean, socialOptedIn: boolean,
) => evaluateStrictAdultEligibility({
  birthDate, onDate, birthYear: signals.birthYear, fallbackBirthDate: signals.fallbackBirthDate,
  adultVerified, socialOptedIn, dietaryProfiles: signals.dietaryProfiles,
});

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`social:profile:read:${userId}`, 60, 60);
  const { day, ageDate, account, signals, consents } = await loadInputs(client, userId, "socialProfileGet");
  const ok = checkAdult(signals, ageDate, account?.adult_birth_date ?? null, account?.adult_verified === true, account?.social_opted_in === true);
  if (!ok.allowed) return emptyRes(account, consents.flags, false);
  const admin = adminClient();
  const row = await readProfile(admin, userId, "public_profile_id, avatar_path, is_adult, is_active", "Could not load social profile.");
  if (!row || !row.is_active || !row.is_adult) return emptyRes(account, consents.flags, row?.is_adult !== false);

  const map = await hydrateProfiles(admin, [row.public_profile_id], row.public_profile_id, createOptInCache([userId]));
  let profile = map.get(row.public_profile_id) ?? null;
  if (!profile) throw err503("Could not load social profile.");
  const [avatarUrl, weightBadgeOff] = await Promise.all([
    signSocialMediaUrl(admin, row.avatar_path, true), readWeightBadgeOff(admin, userId, day.date),
  ]);
  const badgeMap = new Map(profile.badges.map((b) => [b.metric, b]));
  if (FLEX_METRICS.some((m) => consents.flags[m] && (!badgeMap.get(m) || badgeMap.get(m)!.asOf < day.date))) {
    try { profile = { ...profile, badges: await recomputeFlexChips(admin, userId, row.public_profile_id, day.date) }; } catch {}
  }
  return {
    ...resBody(true, account?.tribe ?? profile.tribe ?? null, account?.social_opted_in ?? false, profile, avatarUrl, consents.flags, profile.badges),
    weightBadgeOff,
    ...(isSocialReviewer(userId) && { reports: await countOpenReports(admin) }),
  };
});
export const PUT = (req: Request): Promise<Response> => socialRun(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`social:profile:write:${userId}`, 20, 60);
  const input = await readJson(req, profilePutSchema, 8192);
  if (input.birthDate !== undefined && !isCalendarDate(input.birthDate)) {
    throw new HttpError(400, "invalid_birth_date", "birthDate must be a valid YYYY-MM-DD date.");
  }
  const { day, ageDate, account, signals, consents: existingConsents } = await loadInputs(client, userId, "socialProfilePut");
  const isJoin = input.birthDate !== undefined;
  if (!isJoin && account?.social_opted_in !== true) throw new HttpError(403, "social_opt_in_required", SOCIAL_OPT_IN_REQUIRED_MESSAGE);
  const adultFlag = isJoin ? true : account?.adult_verified === true;
  const eligibility = checkAdult(signals, ageDate, input.birthDate ?? account?.adult_birth_date ?? null, adultFlag, true);
  if (!eligibility.allowed) throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  const admin = adminClient();
  const existing = await readProfile(
    admin, userId, "public_profile_id, avatar_path, bio, city, is_adult, is_active", "Could not check social profile.",
  );
  if (existing?.is_adult === false) throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
  if (existing?.is_active === false) throw new HttpError(403, "social_profile_inactive", "This social profile is inactive.");
  const publicProfileId = existing?.public_profile_id ?? account?.public_profile_id ?? randomUUID();
  const { data: taken, error: takenErr } = await admin.schema("social").from("profiles")
    .select("public_profile_id").eq("handle", input.handle).neq("public_profile_id", publicProfileId).maybeSingle();
  if (takenErr) throw err503("Could not verify handle availability.");
  if (taken) throw new HttpError(409, "handle_taken", "That handle is already claimed.");
  const nextBio = input.bio !== undefined ? input.bio : (existing?.bio ?? "");
  const nextCity = input.city !== undefined ? (input.city ? input.city.trim().slice(0, 60) || null : null) : (existing?.city ?? null);
  const text = [input.displayName, nextBio, nextCity].filter((s): s is string => typeof s === "string" && s.length > 0).join("\n");
  await moderateAndAuditText(admin, { subjectType: "profile", subjectId: publicProfileId, text, kind: "bio", userId });
  const nowIso = new Date().toISOString();
  const saveAccount = async () => {
    const accounts = client.from("social_accounts");
    const joinFields = {
      public_profile_id: publicProfileId, adult_verified: true, adult_birth_date: eligibility.birthDate,
      adult_verified_at: account?.adult_verified_at ?? nowIso, tribe: input.tribe, social_opted_in: true, updated_at: nowIso,
    };
    if (!isJoin) {
      // Guard opt-in=true so an edit racing DELETE cannot re-opt a leaver back in.
      const { data, error } = await accounts.update({ tribe: input.tribe, updated_at: nowIso })
        .eq("user_id", userId).eq("social_opted_in", true).select("user_id");
      if (error) throw err503("Could not save adult social account.");
      if (!(data ?? []).length) throw new HttpError(403, "social_opt_in_required", SOCIAL_OPT_IN_REQUIRED_MESSAGE);
    } else if (account) {
      // CAS on updated_at + opt-in state so an in-flight join cannot override DELETE.
      const { data, error } = await accounts.update(joinFields).eq("user_id", userId)
        .eq("updated_at", account.updated_at).eq("social_opted_in", account.social_opted_in).select("user_id");
      if (error) throw err503("Could not save adult social account.");
      if (!(data ?? []).length) throw changed();
    } else {
      const { error } = await accounts.insert({ user_id: userId, ...joinFields });
      if (error) throw (error as { code?: string }).code === "23505" ? changed() : err503("Could not save adult social account.");
    }
  };
  const saveProfile = async () => {
    const fields = {
      handle: input.handle, display_name: input.displayName, bio: nextBio, tribe: input.tribe, city: nextCity, updated_at: nowIso,
    };
    const profiles = admin.schema("social").from("profiles");
    if (existing) {
      // Leave moderation flags untouched and require both true so a concurrent suspension wins.
      const { data, error } = await profiles.update(fields).eq("public_profile_id", publicProfileId)
        .eq("user_id", userId).eq("is_adult", true).eq("is_active", true).select("public_profile_id");
      if (error) throw err503("Could not save social profile.");
      if (!(data ?? []).length) throw new HttpError(403, "social_profile_inactive", "This social profile is inactive.");
    } else {
      const { error } = await profiles.insert({
        public_profile_id: publicProfileId, user_id: userId, ...fields, is_adult: true, is_active: true,
      });
      if (error) throw err503("Could not save social profile.");
    }
  };
  if (isJoin && account) {
    // Returners opt in last so a failed profile save never exposes them; re-check against concurrent leave.
    const cur = await readSocialAccount(client, userId);
    if (cur?.updated_at !== account.updated_at || cur.social_opted_in !== account.social_opted_in) throw changed();
    if (!account.social_opted_in) await hideCounts(admin, publicProfileId);
    await saveProfile(); await saveAccount();
  } else { await saveAccount(); await saveProfile(); }
  if (input.consents) {
    const rows = FLEX_METRICS.flatMap((m) => {
      const on = input.consents?.[m];
      return typeof on === "boolean" ? [{
        user_id: userId, metric: m, enabled: on, consent_version: existingConsents.versions[m] ?? 1,
        enabled_at: on ? nowIso : null, revoked_at: on ? null : nowIso, updated_at: nowIso,
      }] : [];
    });
    if (rows.length) {
      const { error } = await client.from("social_metric_consents").upsert(rows, { onConflict: "user_id,metric" });
      if (error) throw err503("Could not update metric consents.");
    }
  }
  // Undo consent writes if DELETE landed between saveAccount and the upsert above.
  if ((await readSocialAccount(client, userId))?.social_opted_in !== true) {
    await revokeConsents(client, userId, nowIso); throw changed();
  }
  const { data: circle } = await admin.schema("social").from("circles")
    .select("id").eq("slug", input.tribe === "sweet" ? "sugar" : "salt").maybeSingle();
  if (circle && typeof (circle as { id?: string }).id === "string") {
    await admin.schema("social").from("circle_members").upsert(
      { circle_id: (circle as { id: string }).id, public_profile_id: publicProfileId },
      { onConflict: "circle_id,public_profile_id" },
    );
  }
  const badges = await recomputeFlexChips(admin, userId, publicProfileId, day.date);
  const [map, updatedConsents, weightBadgeOff] = await Promise.all([
    hydrateProfiles(admin, [publicProfileId], publicProfileId, createOptInCache([userId])), readConsents(client, userId),
    readWeightBadgeOff(admin, userId, day.date),
  ]);
  const profile = map.get(publicProfileId) ?? null;
  const avatarUrl = profile ? await signSocialMediaUrl(admin, existing?.avatar_path, true) : null;
  return { ...resBody(true, input.tribe, true, profile, avatarUrl, updatedConsents.flags, badges), weightBadgeOff };
});
export const DELETE = (req: Request): Promise<Response> => socialRun(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`social:profile:write:${userId}`, 20, 60);
  const nowIso = new Date().toISOString();
  // Opt out first so retrying DELETE finishes consent revocation idempotently if step 2 fails.
  const { error } = await client.from("social_accounts").update({ social_opted_in: false, updated_at: nowIso }).eq("user_id", userId);
  if (error) throw err503("Could not leave the community.");
  await revokeConsents(client, userId, nowIso);
  return { ok: true, socialOptedIn: false, consents: emptyFlags() };
});
