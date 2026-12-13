import { randomUUID } from "node:crypto";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { accountDay, isoDateIn } from "@/lib/server/account-day";
import { HttpError, requireUser } from "@/lib/server/auth";
import { recomputeFlexChips, FLEX_METRICS } from "@/lib/server/flex-chips";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import {
  ADULT_REQUIRED_MESSAGE,
  readSocialAccount,
} from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import {
  hydrateProfiles,
  moderateAndAuditText,
  signSocialMediaUrl,
} from "@/lib/server/social-store";
import { isCalendarDate } from "@/lib/server/validate";
import type { EligibilityProfile } from "@/lib/profile/rate-eligibility";
import { evaluateStrictAdultEligibility } from "@/lib/social/adult";
import type { FlexChip, FlexMetric } from "@/lib/social/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;

const profilePutSchema = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,24}$/, "Handle must be 3-24 lowercase letters, numbers, or underscores."),
  displayName: z.string().trim().min(1).max(50),
  bio: z.string().trim().max(240).default(""),
  tribe: z.enum(["sweet", "salty"]),
  city: z.string().trim().max(60).nullable().optional(),
  birthDate: z.string().trim().optional(),
  consents: z
    .object({
      weight_milestone: z.boolean().optional(),
      avg_meal_cost: z.boolean().optional(),
      active_streak: z.boolean().optional(),
    })
    .optional(),
});

type ConsentDbRow = {
  metric: FlexMetric;
  enabled: boolean;
  consent_version: number;
};

async function readConsentMap(
  client: Awaited<ReturnType<typeof requireUser>>["client"],
  userId: string,
): Promise<{
  flags: Record<FlexMetric, boolean>;
  versions: Record<FlexMetric, number>;
}> {
  const { data, error } = await client
    .from("social_metric_consents")
    .select("metric, enabled, consent_version")
    .eq("user_id", userId);
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load metric consents.");
  }
  const flags: Record<FlexMetric, boolean> = {
    weight_milestone: false,
    avg_meal_cost: false,
    active_streak: false,
  };
  const versions: Record<FlexMetric, number> = {
    weight_milestone: 1,
    avg_meal_cost: 1,
    active_streak: 1,
  };
  for (const row of (data ?? []) as ConsentDbRow[]) {
    if (row.metric in flags) {
      flags[row.metric] = row.enabled === true;
      versions[row.metric] = Number.isInteger(row.consent_version) && row.consent_version >= 1
        ? row.consent_version
        : 1;
    }
  }
  return { flags, versions };
}

type ProfileAgeSignals = {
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

async function readProfileAgeSignals(
  client: Awaited<ReturnType<typeof requireUser>>["client"],
  userId: string,
): Promise<ProfileAgeSignals> {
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

/** Westernmost IANA offset (UTC-12): neither `?date=` nor a stored zone can advance an 18+ birthday check. */
const AGE_CHECK_TIME_ZONE = "Etc/GMT+12";

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`social:profile:read:${userId}`, 60, 60);

    const day = await accountDay(client, userId, {
      purpose: "socialProfileGet",
    });
    const ageCheckDate = isoDateIn(AGE_CHECK_TIME_ZONE);

    const [account, signals, consents] = await Promise.all([
      readSocialAccount(client, userId),
      readProfileAgeSignals(client, userId),
      readConsentMap(client, userId),
    ]);

    const eligibility = evaluateStrictAdultEligibility({
      birthDate: account?.adult_birth_date ?? null,
      onDate: ageCheckDate,
      birthYear: signals.birthYear,
      fallbackBirthDate: signals.fallbackBirthDate,
      adultVerified: account?.adult_verified === true,
      socialOptedIn: account?.social_opted_in === true,
      dietaryProfiles: signals.dietaryProfiles,
    });

    if (!eligibility.allowed) {
      return socialJson({
        adultVerified: false,
        hasProfile: false,
        tribe: account?.tribe ?? null,
        socialOptedIn: account?.social_opted_in ?? false,
        profile: null,
        avatarUrl: null,
        consents: consents.flags,
        badges: [] as FlexChip[],
      });
    }

    const admin = adminClient();
    const { data: profileRowData, error: profileErr } = await admin
      .schema("social")
      .from("profiles")
      .select("public_profile_id, avatar_path, is_adult, is_active")
      .eq("user_id", userId)
      .maybeSingle();
    if (profileErr) {
      throw new HttpError(503, "social_unavailable", "Could not load social profile.");
    }

    const row = (profileRowData ?? null) as {
      public_profile_id: string;
      avatar_path: string | null;
      is_adult: boolean;
      is_active: boolean;
    } | null;

    if (!row || !row.is_active || !row.is_adult) {
      return socialJson({
        adultVerified: row?.is_adult === false ? false : true,
        hasProfile: false,
        tribe: account?.tribe ?? null,
        socialOptedIn: account?.social_opted_in ?? false,
        profile: null,
        avatarUrl: null,
        consents: consents.flags,
        badges: [] as FlexChip[],
      });
    }

    const [profilesMap, avatarUrl] = await Promise.all([
      hydrateProfiles(admin, [row.public_profile_id], row.public_profile_id),
      signSocialMediaUrl(admin, row.avatar_path, true),
    ]);
    let profile = profilesMap.get(row.public_profile_id) ?? null;

    if (profile) {
      const badgeByMetric = new Map(profile.badges.map((b) => [b.metric, b]));
      const needsRefresh = FLEX_METRICS.some((metric) => {
        if (!consents.flags[metric]) return false;
        const existing = badgeByMetric.get(metric);
        return !existing || existing.asOf < day.date;
      });
      if (needsRefresh) {
        try {
          const refreshedBadges = await recomputeFlexChips(
            admin,
            userId,
            row.public_profile_id,
            day.date,
          );
          profile = { ...profile, badges: refreshedBadges };
        } catch {
          // Non-fatal soft refresh: keep existing badges if recomputation fails.
        }
      }
    }

    return socialJson({
      adultVerified: true,
      hasProfile: profile !== null,
      tribe: account?.tribe ?? profile?.tribe ?? null,
      socialOptedIn: account?.social_opted_in ?? false,
      profile,
      avatarUrl,
      consents: consents.flags,
      badges: profile?.badges ?? [],
    });
  } catch (err) {
    return socialError(err);
  }
}

export async function PUT(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`social:profile:write:${userId}`, 20, 60);

    const input = await readJson(req, profilePutSchema, MAX_BYTES);
    if (input.birthDate !== undefined && !isCalendarDate(input.birthDate)) {
      throw new HttpError(400, "invalid_birth_date", "birthDate must be a valid YYYY-MM-DD date.");
    }

    const day = await accountDay(client, userId, {
      purpose: "socialProfilePut",
    });
    const ageCheckDate = isoDateIn(AGE_CHECK_TIME_ZONE);

    const [account, signals, existingConsents] = await Promise.all([
      readSocialAccount(client, userId),
      readProfileAgeSignals(client, userId),
      readConsentMap(client, userId),
    ]);

    const candidateBirthDate = input.birthDate ?? account?.adult_birth_date ?? null;
    const adultVerified = input.birthDate !== undefined ? true : account?.adult_verified === true;
    const eligibility = evaluateStrictAdultEligibility({
      birthDate: candidateBirthDate,
      onDate: ageCheckDate,
      birthYear: signals.birthYear,
      fallbackBirthDate: signals.fallbackBirthDate,
      adultVerified,
      socialOptedIn: true,
      dietaryProfiles: signals.dietaryProfiles,
    });
    if (!eligibility.allowed) {
      throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
    }

    const admin = adminClient();
    const { data: existingProfileData, error: existingProfileErr } = await admin
      .schema("social")
      .from("profiles")
      .select("public_profile_id, avatar_path, is_adult, is_active")
      .eq("user_id", userId)
      .maybeSingle();
    if (existingProfileErr) {
      throw new HttpError(503, "social_unavailable", "Could not check social profile.");
    }
    const existingProfile = (existingProfileData ?? null) as {
      public_profile_id: string;
      avatar_path: string | null;
      is_adult: boolean;
      is_active: boolean;
    } | null;

    if (existingProfile && existingProfile.is_adult === false) {
      throw new HttpError(403, "adult_required", ADULT_REQUIRED_MESSAGE);
    }
    if (existingProfile && existingProfile.is_active === false) {
      throw new HttpError(403, "social_profile_inactive", "This social profile is inactive.");
    }

    const publicProfileId =
      existingProfile?.public_profile_id ?? account?.public_profile_id ?? randomUUID();

    const { data: takenRow, error: takenErr } = await admin
      .schema("social")
      .from("profiles")
      .select("public_profile_id")
      .eq("handle", input.handle)
      .neq("public_profile_id", publicProfileId)
      .maybeSingle();
    if (takenErr) {
      throw new HttpError(503, "social_unavailable", "Could not verify handle availability.");
    }
    if (takenRow) {
      throw new HttpError(409, "handle_taken", "That handle is already claimed.");
    }

    const cleanCity = input.city ? input.city.trim().slice(0, 60) || null : null;
    const textToModerate = [input.displayName, input.bio, cleanCity]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join("\n");

    await moderateAndAuditText(admin, {
      subjectType: "profile",
      subjectId: publicProfileId,
      text: textToModerate,
      kind: "bio",
      userId,
    });

    const nowIso = new Date().toISOString();
    const { error: accountErr } = await client.from("social_accounts").upsert(
      {
        user_id: userId,
        public_profile_id: publicProfileId,
        adult_verified: true,
        adult_birth_date: eligibility.birthDate,
        adult_verified_at: account?.adult_verified_at ?? nowIso,
        tribe: input.tribe,
        social_opted_in: true,
        updated_at: nowIso,
      },
      { onConflict: "user_id" },
    );
    if (accountErr) {
      throw new HttpError(503, "social_unavailable", "Could not save adult social account.");
    }

    const { error: profileUpsertErr } = await admin
      .schema("social")
      .from("profiles")
      .upsert(
        {
          public_profile_id: publicProfileId,
          user_id: userId,
          handle: input.handle,
          display_name: input.displayName,
          bio: input.bio,
          tribe: input.tribe,
          city: cleanCity,
          is_adult: true,
          is_active: true,
          updated_at: nowIso,
        },
        { onConflict: "public_profile_id" },
      );
    if (profileUpsertErr) {
      throw new HttpError(503, "social_unavailable", "Could not save social profile.");
    }

    if (input.consents) {
      const consentUpserts: {
        user_id: string;
        metric: FlexMetric;
        enabled: boolean;
        consent_version: number;
        enabled_at: string | null;
        revoked_at: string | null;
        updated_at: string;
      }[] = [];

      for (const metric of FLEX_METRICS) {
        const nextEnabled = input.consents[metric];
        if (typeof nextEnabled !== "boolean") continue;
        consentUpserts.push({
          user_id: userId,
          metric,
          enabled: nextEnabled,
          consent_version: existingConsents.versions[metric] ?? 1,
          enabled_at: nextEnabled ? nowIso : null,
          revoked_at: nextEnabled ? null : nowIso,
          updated_at: nowIso,
        });
      }

      if (consentUpserts.length > 0) {
        const { error: consentErr } = await client
          .from("social_metric_consents")
          .upsert(consentUpserts, { onConflict: "user_id,metric" });
        if (consentErr) {
          throw new HttpError(503, "social_unavailable", "Could not update metric consents.");
        }
      }
    }

    // Auto-join the chosen tribe circle (`sugar` for sweet, `salt` for salty)
    const tribeSlug = input.tribe === "sweet" ? "sugar" : "salt";
    const { data: tribeCircle } = await admin
      .schema("social")
      .from("circles")
      .select("id")
      .eq("slug", tribeSlug)
      .maybeSingle();
    if (tribeCircle && typeof (tribeCircle as { id?: string }).id === "string") {
      await admin
        .schema("social")
        .from("circle_members")
        .upsert(
          {
            circle_id: (tribeCircle as { id: string }).id,
            public_profile_id: publicProfileId,
          },
          { onConflict: "circle_id,public_profile_id" },
        );
    }

    const badges = await recomputeFlexChips(admin, userId, publicProfileId, day.date);
    const [profilesMap, updatedConsents, avatarUrl] = await Promise.all([
      hydrateProfiles(admin, [publicProfileId], publicProfileId),
      readConsentMap(client, userId),
      signSocialMediaUrl(admin, existingProfile?.avatar_path, true),
    ]);

    return socialJson({
      adultVerified: true,
      hasProfile: true,
      tribe: input.tribe,
      socialOptedIn: true,
      profile: profilesMap.get(publicProfileId) ?? null,
      avatarUrl,
      consents: updatedConsents.flags,
      badges,
    });
  } catch (err) {
    return socialError(err);
  }
}
