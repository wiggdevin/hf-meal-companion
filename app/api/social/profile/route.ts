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
  SOCIAL_OPT_IN_REQUIRED_MESSAGE,
  readAccountAgeSignals,
  readSocialAccount,
} from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import {
  createOptInCache,
  hydrateProfiles,
  moderateAndAuditText,
  signSocialMediaUrl,
} from "@/lib/server/social-store";
import { isCalendarDate } from "@/lib/server/validate";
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
  bio: z.string().trim().max(240).optional(),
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
      readAccountAgeSignals(client, userId),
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

    const profilesMap = await hydrateProfiles(
      admin,
      [row.public_profile_id],
      row.public_profile_id,
      createOptInCache([userId]),
    );
    let profile = profilesMap.get(row.public_profile_id) ?? null;
    if (!profile) {
      throw new HttpError(503, "social_unavailable", "Could not load social profile.");
    }
    const avatarUrl = await signSocialMediaUrl(admin, row.avatar_path, true);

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

function membershipChanged(): HttpError {
  return new HttpError(
    409,
    "social_state_changed",
    "Your community membership changed while saving. Please try again.",
  );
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
      readAccountAgeSignals(client, userId),
      readConsentMap(client, userId),
    ]);

    const isJoin = input.birthDate !== undefined;
    if (!isJoin && (!account || account.social_opted_in !== true)) {
      throw new HttpError(403, "social_opt_in_required", SOCIAL_OPT_IN_REQUIRED_MESSAGE);
    }

    const candidateBirthDate = input.birthDate ?? account?.adult_birth_date ?? null;
    const adultVerified = isJoin ? true : account?.adult_verified === true;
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
      .select("public_profile_id, avatar_path, bio, city, is_adult, is_active")
      .eq("user_id", userId)
      .maybeSingle();
    if (existingProfileErr) {
      throw new HttpError(503, "social_unavailable", "Could not check social profile.");
    }
    const existingProfile = (existingProfileData ?? null) as {
      public_profile_id: string;
      avatar_path: string | null;
      bio: string | null;
      city: string | null;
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

    const nextBio = input.bio !== undefined ? input.bio : (existingProfile?.bio ?? "");
    const nextCity = input.city !== undefined
      ? (input.city ? input.city.trim().slice(0, 60) || null : null)
      : (existingProfile?.city ?? null);
    const textToModerate = [input.displayName, nextBio, nextCity]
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
    const saveAccount = async (): Promise<void> => {
      if (!isJoin) {
        // Ordinary profile edits require social_opted_in = true at write time so a save racing
        // DELETE can never silently opt a leaver back in.
        const { data: updatedAccount, error: accountErr } = await client
          .from("social_accounts")
          .update({
            tribe: input.tribe,
            updated_at: nowIso,
          })
          .eq("user_id", userId)
          .eq("social_opted_in", true)
          .select("user_id");
        if (accountErr) {
          throw new HttpError(503, "social_unavailable", "Could not save adult social account.");
        }
        if ((updatedAccount ?? []).length === 0) {
          throw new HttpError(403, "social_opt_in_required", SOCIAL_OPT_IN_REQUIRED_MESSAGE);
        }
      } else if (account) {
        // Returning/existing-row join requires the row's updated_at and opt-in state to be unchanged
        // since moderation started, preventing an in-flight join from silently overriding DELETE.
        const { data: savedAccount, error: accountErr } = await client
          .from("social_accounts")
          .update({
            public_profile_id: publicProfileId,
            adult_verified: true,
            adult_birth_date: eligibility.birthDate,
            adult_verified_at: account.adult_verified_at ?? nowIso,
            tribe: input.tribe,
            social_opted_in: true,
            updated_at: nowIso,
          })
          .eq("user_id", userId)
          .eq("updated_at", account.updated_at)
          .eq("social_opted_in", account.social_opted_in)
          .select("user_id");
        if (accountErr) {
          throw new HttpError(503, "social_unavailable", "Could not save adult social account.");
        }
        if ((savedAccount ?? []).length === 0) {
          throw membershipChanged();
        }
      } else {
        const { error: accountErr } = await client.from("social_accounts").insert({
          user_id: userId,
          public_profile_id: publicProfileId,
          adult_verified: true,
          adult_birth_date: eligibility.birthDate,
          adult_verified_at: nowIso,
          tribe: input.tribe,
          social_opted_in: true,
          updated_at: nowIso,
        });
        if (accountErr) {
          if ((accountErr as { code?: string }).code === "23505") {
            throw membershipChanged();
          }
          throw new HttpError(503, "social_unavailable", "Could not save adult social account.");
        }
      }
    };

    const saveProfile = async (): Promise<void> => {
      const profileFields = {
        handle: input.handle,
        display_name: input.displayName,
        bio: nextBio,
        tribe: input.tribe,
        city: nextCity,
        updated_at: nowIso,
      };
      const profiles = admin.schema("social").from("profiles");
      if (existingProfile) {
        // A moderator can suspend the profile while the text check above runs, so the save never
        // writes either flag and lands only while both still hold.
        const { data: saved, error: saveErr } = await profiles
          .update(profileFields)
          .eq("public_profile_id", publicProfileId)
          .eq("user_id", userId)
          .eq("is_adult", true)
          .eq("is_active", true)
          .select("public_profile_id");
        if (saveErr) {
          throw new HttpError(503, "social_unavailable", "Could not save social profile.");
        }
        if ((saved ?? []).length === 0) {
          throw new HttpError(403, "social_profile_inactive", "This social profile is inactive.");
        }
      } else {
        const { error: insertErr } = await profiles.insert({
          public_profile_id: publicProfileId,
          user_id: userId,
          ...profileFields,
          is_adult: true,
          is_active: true,
        });
        if (insertErr) {
          throw new HttpError(503, "social_unavailable", "Could not save social profile.");
        }
      }
    };

    if (isJoin && account) {
      // A returner opts in last, so a failed profile save never leaves them visible. The re-read
      // keeps a join that lost to a leave during the text check from writing anything.
      const current = await readSocialAccount(client, userId);
      if (current?.updated_at !== account.updated_at || current.social_opted_in !== account.social_opted_in) {
        throw membershipChanged();
      }
      await saveProfile();
      await saveAccount();
    } else {
      await saveAccount();
      await saveProfile();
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

    // DELETE opts out first and turns the consents off second. A leave that landed since the account
    // write may have run before the consent write above, so undo it and report the change.
    const afterSave = await readSocialAccount(client, userId);
    if (afterSave?.social_opted_in !== true) {
      const { error: revokeErr } = await client
        .from("social_metric_consents")
        .update({ enabled: false, enabled_at: null, revoked_at: nowIso, updated_at: nowIso })
        .eq("user_id", userId)
        .eq("enabled", true);
      if (revokeErr) {
        throw new HttpError(503, "social_unavailable", "Could not turn off community metric consents.");
      }
      throw membershipChanged();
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
    const [profilesMap, updatedConsents] = await Promise.all([
      hydrateProfiles(admin, [publicProfileId], publicProfileId, createOptInCache([userId])),
      readConsentMap(client, userId),
    ]);
    const hydratedProfile = profilesMap.get(publicProfileId) ?? null;
    const avatarUrl = hydratedProfile
      ? await signSocialMediaUrl(admin, existingProfile?.avatar_path, true)
      : null;

    return socialJson({
      adultVerified: true,
      hasProfile: hydratedProfile !== null,
      tribe: input.tribe,
      socialOptedIn: true,
      profile: hydratedProfile,
      avatarUrl,
      consents: updatedConsents.flags,
      badges,
    });
  } catch (err) {
    return socialError(err);
  }
}

export async function DELETE(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`social:profile:write:${userId}`, 20, 60);

    const nowIso = new Date().toISOString();

    // End community access first so a subsequent consent-revocation failure leaves the member out
    // and retrying DELETE finishes turning off consents idempotently.
    const { error: accountErr } = await client
      .from("social_accounts")
      .update({
        social_opted_in: false,
        updated_at: nowIso,
      })
      .eq("user_id", userId);
    if (accountErr) {
      throw new HttpError(503, "social_unavailable", "Could not leave the community.");
    }

    const { error: consentErr } = await client
      .from("social_metric_consents")
      .update({
        enabled: false,
        enabled_at: null,
        revoked_at: nowIso,
        updated_at: nowIso,
      })
      .eq("user_id", userId)
      .eq("enabled", true);
    if (consentErr) {
      throw new HttpError(503, "social_unavailable", "Could not turn off community metric consents.");
    }

    return socialJson({
      ok: true,
      socialOptedIn: false,
      consents: {
        weight_milestone: false,
        avg_meal_cost: false,
        active_streak: false,
      },
    });
  } catch (err) {
    return socialError(err);
  }
}
