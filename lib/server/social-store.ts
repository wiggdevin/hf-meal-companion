import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { baseFoodName } from "@/lib/foods/base-name";
import { dbFood, type DbFood } from "@/lib/food-db";
import { uuidV5 } from "@/lib/foods/uuid5";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { reasonFragment } from "@/lib/policy/reason-words";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { macroKcal } from "@/lib/scaling";
import { isoDateIn } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { readAvoidList } from "@/lib/server/avoid-list";
import { candidateFoods, type AdmittedFact } from "@/lib/server/candidate-foods";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { chunk, fetchAllRows, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { readWeightSharingAllowed } from "@/lib/server/target-eligibility";
import { universeFoodRefs } from "@/lib/server/universe-refs";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import { assertDmDeliveryAllowed } from "@/lib/server/social-moderation-07b";
import {
  JadasQualityGateError,
  ModerationUnavailableError,
  moderateSocialMedia,
  moderateSocialText,
  type ModerateMediaImage,
} from "@/lib/social/moderation";
import {
  decodeCursor,
  encodeCursor,
  rankSocialFeed,
  type CandidatePost,
  type RankViewerContext,
} from "@/lib/social/ranker";
import {
  JADAS_SPECTRUM_PASS_THRESHOLD,
  type FlexChip,
  type ModerationResult,
  type ModerationTextKind,
  type PostKind,
  type SocialCircle,
  type SocialCommentView,
  type SocialMessageView,
  type SocialPostView,
  type SocialProfilePublic,
  type Tribe,
} from "@/lib/social/types";

export const SOCIAL_MEDIA_BUCKET = "social-media";
export const SIGNED_URL_TTL_SEC = 300;
const POLICY_VERSION = "jadas-1";

export type RecipeIngredientInput = {
  name: string;
  grams?: number | null;
};

export type RecipePayload = {
  title: string;
  kcal?: number | null;
  proteinG?: number | null;
  carbsG?: number | null;
  fatG?: number | null;
  ingredients?: RecipeIngredientInput[];
  steps?: string[];
};

export type SocialPostDbRow = {
  id: string;
  author_profile_id: string;
  kind: PostKind;
  caption: string;
  media_path: string | null;
  poster_path: string | null;
  mime_type: string | null;
  duration_sec: number | null;
  tribe: Tribe;
  city: string | null;
  tags: string[] | null;
  recipe_payload: RecipePayload | null;
  meal_cost_cents: number | null;
  status: "pending_review" | "published" | "rejected" | "removed";
  spectrum_score: number | null;
  created_at: string;
};

type ProfileRow = {
  public_profile_id: string;
  user_id: string;
  handle: string;
  display_name: string;
  bio: string;
  avatar_path: string | null;
  tribe: Tribe;
  city: string | null;
  is_adult: boolean;
  is_active: boolean;
};

type BadgeRow = {
  public_profile_id: string;
  metric: FlexChip["metric"];
  label: string;
  display_value: string;
  window_label: string;
  as_of: string;
};

type CircleRow = {
  id: string;
  slug: string;
  name: string;
  tribe: Tribe | null;
  city: string | null;
  description: string;
};

export function normalizeSocialTags(rawTags: readonly string[] | undefined): string[] {
  if (!rawTags || rawTags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const clean = raw.trim().toLowerCase().replace(/^#+/, "");
    if (!clean || clean.length > 32 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

export function assertOwnedMediaPath(profileId: string, path: string, label: string): string {
  const trimmed = path.trim();
  const prefix = `${profileId}/`;
  if (!trimmed.startsWith(prefix) || trimmed.length <= prefix.length || trimmed.includes("..")) {
    throw new HttpError(400, "invalid_media_path", `${label} must belong to your profile folder.`);
  }
  return trimmed;
}

export async function signSocialMediaUrl(
  admin: SupabaseClient,
  path: string | null | undefined,
  allowed: boolean,
): Promise<string | null> {
  if (!allowed || !path) return null;
  const { data, error } = await admin.storage
    .from(SOCIAL_MEDIA_BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SEC);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

async function verifyMediaExistsInBucket(admin: SupabaseClient, path: string): Promise<void> {
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash) : "";
  const fileName = slash >= 0 ? path.slice(slash + 1) : path;
  const { data, error } = await admin.storage
    .from(SOCIAL_MEDIA_BUCKET)
    .list(folder, { search: fileName, limit: 20 });
  if (error) {
    throw new HttpError(503, "storage_unavailable", "Could not verify uploaded media.");
  }
  const found = (data ?? []).some((item: { name?: string }) => item.name === fileName);
  if (!found) {
    throw new HttpError(400, "media_not_found", "Uploaded media was not found in storage.");
  }
}

export async function removeQuarantinedMedia(
  admin: SupabaseClient,
  paths: readonly (string | null | undefined)[],
): Promise<void> {
  const clean = [...new Set(paths.filter((p): p is string => typeof p === "string" && p.length > 0))];
  if (clean.length === 0) return;
  try {
    await admin.storage.from(SOCIAL_MEDIA_BUCKET).remove(clean);
  } catch {
    // Non-fatal cleanup for quarantined objects.
  }
}

function parseBase64Frame(raw: string, fallbackMime: string | null | undefined): ModerateMediaImage | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(trimmed);
  if (match) {
    return {
      mimeType: match[1].toLowerCase(),
      dataBase64: match[2].replace(/\s+/g, ""),
    };
  }
  const mime = fallbackMime && fallbackMime.startsWith("image/") ? fallbackMime : "image/jpeg";
  return {
    mimeType: mime,
    dataBase64: trimmed.replace(/\s+/g, ""),
  };
}

async function downloadImageAsModerationFrame(
  admin: SupabaseClient,
  path: string,
  mimeType: string,
): Promise<ModerateMediaImage | null> {
  const { data, error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).download(path);
  if (error || !data) return null;
  const arrayBuf = await (data as Blob).arrayBuffer();
  if (arrayBuf.byteLength === 0) return null;
  return {
    mimeType,
    dataBase64: Buffer.from(arrayBuf).toString("base64"),
  };
}

export type ModerationAuditInput = {
  subjectType: "profile" | "post" | "media" | "comment" | "message";
  subjectId: string;
  spectrumScore: number | null;
  passed: boolean;
  domainOk: boolean;
  visualOk: boolean;
  reasonCodes: readonly string[];
};

export async function recordModerationAudit(
  admin: SupabaseClient,
  entry: ModerationAuditInput,
): Promise<void> {
  const score =
    typeof entry.spectrumScore === "number" && Number.isFinite(entry.spectrumScore)
      ? Math.max(0, Math.min(100, Math.round(entry.spectrumScore)))
      : null;

  const { error } = await admin
    .schema("social")
    .from("moderation_audit")
    .insert({
      subject_type: entry.subjectType,
      subject_id: entry.subjectId,
      spectrum_score: score,
      passed: entry.passed,
      domain_ok: entry.domainOk,
      visual_ok: entry.visualOk,
      reason_codes: [...entry.reasonCodes],
      policy_version: POLICY_VERSION,
    });
  if (error) {
    throw new HttpError(503, "moderation_unavailable", "Could not persist moderation audit log.");
  }
}

async function safeUnavailableAudit(
  admin: SupabaseClient,
  subjectType: ModerationAuditInput["subjectType"],
  subjectId: string,
): Promise<void> {
  try {
    await recordModerationAudit(admin, {
      subjectType,
      subjectId,
      spectrumScore: null,
      passed: false,
      domainOk: false,
      visualOk: false,
      reasonCodes: ["moderation_unavailable"],
    });
  } catch {
    // Preserve 503 ModerationUnavailableError for the caller.
  }
}

export async function moderateAndAuditText(
  admin: SupabaseClient,
  args: {
    subjectType: ModerationAuditInput["subjectType"];
    subjectId: string;
    text: string;
    kind: ModerationTextKind;
    parentTopic?: string;
    userId: string;
  },
  moderateTextFn: typeof moderateSocialText = moderateSocialText,
): Promise<ModerationResult> {
  let result: ModerationResult;
  try {
    result = await moderateTextFn({
      text: args.text,
      kind: args.kind,
      parentTopic: args.parentTopic,
      isAdultUser: true,
      userId: args.userId,
    });
  } catch (err) {
    if (err instanceof ModerationUnavailableError) {
      await safeUnavailableAudit(admin, args.subjectType, args.subjectId);
    }
    throw err;
  }

  await recordModerationAudit(admin, {
    subjectType: args.subjectType,
    subjectId: args.subjectId,
    spectrumScore: result.spectrumScore,
    passed: result.passed,
    domainOk: result.domainOk,
    visualOk: result.visualOk,
    reasonCodes: result.reasonCodes,
  });

  if (!result.passed || result.spectrumScore < JADAS_SPECTRUM_PASS_THRESHOLD) {
    throw new JadasQualityGateError(result.spectrumScore, result.reasonCodes);
  }
  return result;
}

export async function getMutualBlockedIds(
  admin: SupabaseClient,
  myProfileId: string,
): Promise<Set<string>> {
  const { data, error } = await admin
    .schema("social")
    .from("blocks")
    .select("blocker_profile_id, blocked_profile_id")
    .or(`blocker_profile_id.eq.${myProfileId},blocked_profile_id.eq.${myProfileId}`);
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load block list.");
  }
  const blocked = new Set<string>();
  for (const row of (data ?? []) as { blocker_profile_id: string; blocked_profile_id: string }[]) {
    if (row.blocker_profile_id && row.blocker_profile_id !== myProfileId) {
      blocked.add(row.blocker_profile_id);
    }
    if (row.blocked_profile_id && row.blocked_profile_id !== myProfileId) {
      blocked.add(row.blocked_profile_id);
    }
  }
  return blocked;
}

export async function getViewerFollowedIds(
  admin: SupabaseClient,
  viewerProfileId: string,
): Promise<Set<string>> {
  const { data, error } = await admin
    .schema("social")
    .from("follows")
    .select("following_profile_id")
    .eq("follower_profile_id", viewerProfileId);
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load follow state.");
  }
  return new Set(
    ((data ?? []) as { following_profile_id: string }[]).map((r) => r.following_profile_id),
  );
}

type ProfileVisibilityRow = {
  public_profile_id: string;
  user_id: string;
  is_adult: boolean;
  is_active: boolean;
};

export type OptInLookupCache = {
  users: Map<string, boolean>;
  failed: boolean;
};

export function createOptInCache(seedOptedInUserIds?: readonly string[]): OptInLookupCache {
  const users = new Map<string, boolean>();
  if (seedOptedInUserIds) {
    for (const uid of seedOptedInUserIds) {
      if (uid) users.set(uid, true);
    }
  }
  return { users, failed: false };
}

/**
 * Returns the subset of `userIds` whose `public.social_accounts` row exists and has
 * `social_opted_in === true`. Missing rows count as out. Runs chunks in parallel and throws on any
 * read failure so callers fail closed and hide content.
 */
async function readSocialOptedInUsers(
  admin: SupabaseClient,
  userIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return new Set();
  const batchResults = await Promise.all(
    chunk(ids).map((batch) =>
      fetchAllRows<{ user_id: string; social_opted_in: boolean }>((from, to) =>
        admin
          .from("social_accounts")
          .select("user_id, social_opted_in")
          .in("user_id", batch)
          .order("user_id")
          .range(from, to),
      ),
    ),
  );
  const optedIn = new Set<string>();
  for (const rows of batchResults) {
    for (const row of rows) {
      if (row.social_opted_in === true && typeof row.user_id === "string") {
        optedIn.add(row.user_id);
      }
    }
  }
  return optedIn;
}

/**
 * Resolves the subset of `profiles` that are currently visible in the community: `is_active`,
 * `is_adult`, and `public.social_accounts.social_opted_in === true`. Fails closed for any uncached
 * user ID if `public.social_accounts` cannot be read, while preserving already-verified entries
 * seeded in `cache.users` (e.g., the authenticated caller).
 */
async function visibleOptedInProfileIds(
  admin: SupabaseClient,
  profiles: readonly ProfileVisibilityRow[],
  cache?: OptInLookupCache,
): Promise<Set<string>> {
  const eligible = profiles.filter(
    (row) => row.is_active === true && row.is_adult === true && Boolean(row.user_id),
  );
  if (eligible.length === 0) return new Set();

  const missingUserIds = [
    ...new Set(
      eligible
        .map((row) => row.user_id)
        .filter((uid) => !cache || !cache.users.has(uid)),
    ),
  ];

  let freshlyOptedIn = new Set<string>();
  if (missingUserIds.length > 0 && !cache?.failed) {
    try {
      freshlyOptedIn = await readSocialOptedInUsers(admin, missingUserIds);
      if (cache) {
        for (const uid of missingUserIds) {
          cache.users.set(uid, freshlyOptedIn.has(uid));
        }
      }
    } catch (error) {
      if (cache) cache.failed = true;
      console.error("social opt-in check failed; hiding unverified content", {
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  return new Set(
    eligible
      .filter((row) => (cache ? cache.users.get(row.user_id) === true : freshlyOptedIn.has(row.user_id)))
      .map((row) => row.public_profile_id),
  );
}

async function fetchProfileVisibilityRows(
  admin: SupabaseClient,
  profileIds: readonly string[],
): Promise<ProfileVisibilityRow[] | null> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const batches = await Promise.all(
    chunk(uniqueIds, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("profiles")
        .select("public_profile_id, user_id, is_adult, is_active")
        .in("public_profile_id", batch),
    ),
  );
  for (const res of batches) {
    if (res.error) {
      console.error("social profile visibility read failed; hiding content", {
        error: res.error.message,
      });
      return null;
    }
  }
  return batches.flatMap((res) => (res.data ?? []) as ProfileVisibilityRow[]);
}

async function loadVisibleProfileIds(
  admin: SupabaseClient,
  profileIds: readonly string[],
  cache?: OptInLookupCache,
): Promise<Set<string>> {
  const rows = await fetchProfileVisibilityRows(admin, profileIds);
  if (!rows) return new Set();
  return visibleOptedInProfileIds(admin, rows, cache);
}

/**
 * Resolves the subset of `profileIds` that are active, verified 18+, and currently opted into
 * JADOS social (`public.social_accounts.social_opted_in === true`). Fails closed with HTTP 503
 * `social_unavailable` if either `social.profiles` or `public.social_accounts` cannot be read.
 */
export async function resolveVisibleProfileIdsStrict(
  admin: SupabaseClient,
  profileIds: readonly string[],
  cache?: OptInLookupCache,
): Promise<Set<string>> {
  const rows = await fetchProfileVisibilityRows(admin, profileIds);
  if (rows === null) {
    throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
  }
  const lookupCache = cache ?? createOptInCache();
  const visible = await visibleOptedInProfileIds(admin, rows, lookupCache);
  if (lookupCache.failed) {
    throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
  }
  return visible;
}

/**
 * The profiles whose stored weight badge may still be shown. The badge is written only when its
 * owner opens their own profile, so a hold saved since (an eating-disorder answer, a minor profile)
 * is checked again on every read. A failed check hides the figure; it never shows it.
 */
async function weightSharingProfiles(
  admin: SupabaseClient, profiles: readonly ProfileRow[], badges: readonly BadgeRow[],
): Promise<Set<string>> {
  const withWeight = new Set(badges.filter((b) => b.metric === "weight_milestone").map((b) => b.public_profile_id));
  const owners = profiles.filter((row) => withWeight.has(row.public_profile_id));
  if (owners.length === 0) return new Set();
  try {
    const allowed = await readWeightSharingAllowed(admin, owners.map((row) => row.user_id), isoDateIn("Etc/GMT+12"));
    return new Set(owners.filter((row) => allowed.has(row.user_id)).map((row) => row.public_profile_id));
  } catch (error) {
    console.error("weight badge check failed; hidden", { error: error instanceof Error ? error.message : "unknown" });
    return new Set();
  }
}

async function hydrateProfilesCore(
  admin: SupabaseClient,
  profileIds: readonly string[],
  viewerProfileId?: string | null,
  options?: {
    cache?: OptInLookupCache;
    extraVisibilityProfileIds?: readonly string[];
    preloadedProfileRows?: readonly ProfileRow[];
  },
): Promise<{ profiles: Map<string, SocialProfilePublic>; visibleIds: Set<string> }> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  const extraIds = [...new Set((options?.extraVisibilityProfileIds ?? []).filter(Boolean))];
  const map = new Map<string, SocialProfilePublic>();
  if (uniqueIds.length === 0 && extraIds.length === 0) {
    return { profiles: map, visibleIds: new Set() };
  }

  const preloadedById = new Map<string, ProfileRow>(
    (options?.preloadedProfileRows ?? []).map((r) => [r.public_profile_id, r]),
  );
  const missingProfileIds = uniqueIds.filter((id) => !preloadedById.has(id));
  const idBatches = chunk(uniqueIds, IN_CHUNK_SIZE);
  const missingProfileBatches = chunk(missingProfileIds, IN_CHUNK_SIZE);

  const [profileBatchResults, badgeBatchResults, followerBatchResults, followingBatchResults] =
    await Promise.all([
      Promise.all(
        missingProfileBatches.map((batch) =>
          admin
            .schema("social")
            .from("profiles")
            .select("public_profile_id, user_id, handle, display_name, bio, avatar_path, tribe, city, is_adult, is_active")
            .in("public_profile_id", batch),
        ),
      ),
      Promise.all(
        idBatches.map((batch) =>
          admin
            .schema("social")
            .from("profile_badges")
            .select("public_profile_id, metric, label, display_value, window_label, as_of")
            .in("public_profile_id", batch),
        ),
      ),
      Promise.all(
        idBatches.map((batch) =>
          admin
            .schema("social")
            .from("follows")
            .select("follower_profile_id, following_profile_id")
            .in("following_profile_id", batch),
        ),
      ),
      Promise.all(
        idBatches.map((batch) =>
          admin
            .schema("social")
            .from("follows")
            .select("follower_profile_id, following_profile_id")
            .in("follower_profile_id", batch),
        ),
      ),
    ]);

  for (const res of profileBatchResults) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load social profiles.");
    }
  }

  const fetchedProfileRows = profileBatchResults.flatMap((res) => (res.data ?? []) as ProfileRow[]);
  const profileRows: ProfileRow[] = [
    ...uniqueIds.map((id) => preloadedById.get(id)).filter((r): r is ProfileRow => r !== undefined),
    ...fetchedProfileRows,
  ];
  const badgeRows = badgeBatchResults.flatMap((res) => (res.data ?? []) as BadgeRow[]);
  const followerRows = followerBatchResults.flatMap(
    (res) => (res.data ?? []) as { follower_profile_id: string; following_profile_id: string }[],
  );
  const followingRows = followingBatchResults.flatMap(
    (res) => (res.data ?? []) as { follower_profile_id: string; following_profile_id: string }[],
  );

  const loadedProfileIds = new Set(profileRows.map((row) => row.public_profile_id));
  const unseenVisibilityIds = new Set<string>();
  for (const id of extraIds) {
    if (!loadedProfileIds.has(id)) unseenVisibilityIds.add(id);
  }
  for (const row of followerRows) {
    if (row.follower_profile_id && !loadedProfileIds.has(row.follower_profile_id)) {
      unseenVisibilityIds.add(row.follower_profile_id);
    }
  }
  for (const row of followingRows) {
    if (row.following_profile_id && !loadedProfileIds.has(row.following_profile_id)) {
      unseenVisibilityIds.add(row.following_profile_id);
    }
  }

  const extraVisibilityRows = unseenVisibilityIds.size > 0
    ? await fetchProfileVisibilityRows(admin, [...unseenVisibilityIds])
    : [];

  const allVisibilityRows: ProfileVisibilityRow[] = [
    ...profileRows,
    ...(extraVisibilityRows ?? []),
  ];
  const visibleIds = await visibleOptedInProfileIds(admin, allVisibilityRows, options?.cache);

  const visibleProfileRows = profileRows.filter((row) => visibleIds.has(row.public_profile_id));
  const weightAllowed = await weightSharingProfiles(admin, visibleProfileRows, badgeRows);
  const badgesByProfile = new Map<string, FlexChip[]>();
  for (const row of badgeRows) {
    if (!visibleIds.has(row.public_profile_id)) continue;
    if (row.metric === "weight_milestone" && !weightAllowed.has(row.public_profile_id)) continue;
    const list = badgesByProfile.get(row.public_profile_id) ?? [];
    list.push({
      metric: row.metric,
      label: row.label,
      displayValue: row.display_value,
      windowLabel: row.window_label,
      asOf: row.as_of,
    });
    badgesByProfile.set(row.public_profile_id, list);
  }

  const followerCounts = new Map<string, number>();
  const viewerFollowsSet = new Set<string>();
  for (const row of followerRows) {
    if (!visibleIds.has(row.follower_profile_id)) continue;
    followerCounts.set(row.following_profile_id, (followerCounts.get(row.following_profile_id) ?? 0) + 1);
    if (viewerProfileId && row.follower_profile_id === viewerProfileId) {
      viewerFollowsSet.add(row.following_profile_id);
    }
  }

  const followingCounts = new Map<string, number>();
  for (const row of followingRows) {
    if (row.following_profile_id && !visibleIds.has(row.following_profile_id)) continue;
    followingCounts.set(row.follower_profile_id, (followingCounts.get(row.follower_profile_id) ?? 0) + 1);
  }

  for (const row of visibleProfileRows) {
    map.set(row.public_profile_id, {
      publicProfileId: row.public_profile_id,
      handle: row.handle,
      displayName: row.display_name,
      bio: row.bio ?? "",
      tribe: row.tribe,
      city: row.city ?? null,
      followerCount: followerCounts.get(row.public_profile_id) ?? 0,
      followingCount: followingCounts.get(row.public_profile_id) ?? 0,
      ...(viewerProfileId ? { isFollowing: viewerFollowsSet.has(row.public_profile_id) } : {}),
      badges: badgesByProfile.get(row.public_profile_id) ?? [],
    });
  }

  return { profiles: map, visibleIds };
}

export async function hydrateProfiles(
  admin: SupabaseClient,
  profileIds: readonly string[],
  viewerProfileId?: string | null,
  cache?: OptInLookupCache,
): Promise<Map<string, SocialProfilePublic>> {
  const { profiles } = await hydrateProfilesCore(admin, profileIds, viewerProfileId, { cache });
  return profiles;
}

type PostCounts = Pick<SocialPostView, "likeCount" | "commentCount" | "saveCount" | "viewerLiked" | "viewerSaved">;

async function toPostView(
  admin: SupabaseClient,
  row: SocialPostDbRow,
  author: SocialProfilePublic,
  counts: PostCounts,
  signMedia: boolean,
): Promise<SocialPostView> {
  const sign = signMedia && row.status === "published";
  const [mediaUrl, posterUrl] = await Promise.all([
    signSocialMediaUrl(admin, row.media_path, sign),
    signSocialMediaUrl(admin, row.poster_path, sign),
  ]);
  return {
    id: row.id,
    author,
    kind: row.kind,
    caption: row.caption,
    mediaUrl,
    posterUrl,
    mimeType: row.mime_type,
    durationSec: row.duration_sec,
    tribe: row.tribe,
    city: row.city,
    tags: Array.isArray(row.tags) ? row.tags : [],
    recipePayload: row.recipe_payload ?? null,
    mealCostCents: row.meal_cost_cents,
    spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
    ...counts,
    createdAt: row.created_at,
  };
}

async function hydratePosts(
  admin: SupabaseClient,
  rows: readonly SocialPostDbRow[],
  viewerProfileId: string,
  options: {
    signMedia: boolean;
    cache?: OptInLookupCache;
    prehydratedProfiles?: Map<string, SocialProfilePublic>;
  },
): Promise<SocialPostView[]> {
  if (rows.length === 0) return [];
  const authorIds = [...new Set(rows.map((r) => r.author_profile_id).filter(Boolean))];
  const postIds = rows.map((r) => r.id);
  const postBatches = chunk(postIds, IN_CHUNK_SIZE);

  const [reactionBatches, commentBatches] = await Promise.all([
    Promise.all(
      postBatches.map((batch) =>
        admin
          .schema("social")
          .from("post_reactions")
          .select("post_id, viewer_profile_id, kind")
          .in("post_id", batch),
      ),
    ),
    Promise.all(
      postBatches.map((batch) =>
        admin
          .schema("social")
          .from("comments")
          .select("post_id, author_profile_id")
          .in("post_id", batch)
          .eq("status", "published"),
      ),
    ),
  ]);

  const reactionRows = reactionBatches.flatMap(
    (res) => (res.data ?? []) as { post_id: string; viewer_profile_id: string; kind: string }[],
  );
  const commentRows = commentBatches.flatMap(
    (res) => (res.data ?? []) as { post_id: string; author_profile_id?: string }[],
  );

  const extraVisibilityIds: string[] = [];
  for (const row of reactionRows) {
    if (row.viewer_profile_id) extraVisibilityIds.push(row.viewer_profile_id);
  }
  for (const row of commentRows) {
    if (row.author_profile_id) extraVisibilityIds.push(row.author_profile_id);
  }

  const missingAuthorIds = options.prehydratedProfiles
    ? authorIds.filter((id) => !options.prehydratedProfiles!.has(id))
    : authorIds;

  let profiles: Map<string, SocialProfilePublic>;
  let visibleIds: Set<string>;
  if (missingAuthorIds.length === 0 && options.prehydratedProfiles) {
    profiles = options.prehydratedProfiles;
    const prehydratedIds = new Set(options.prehydratedProfiles.keys());
    const extraNeeded = extraVisibilityIds.filter((id) => !prehydratedIds.has(id));
    const extraVisible = extraNeeded.length > 0
      ? await loadVisibleProfileIds(admin, extraNeeded, options.cache)
      : new Set<string>();
    visibleIds = new Set([...prehydratedIds, ...extraVisible]);
  } else {
    const core = await hydrateProfilesCore(admin, authorIds, viewerProfileId, {
      cache: options.cache,
      extraVisibilityProfileIds: extraVisibilityIds,
    });
    profiles = core.profiles;
    visibleIds = core.visibleIds;
  }

  const likeCounts = new Map<string, number>();
  const saveCounts = new Map<string, number>();
  const viewerLiked = new Set<string>();
  const viewerSaved = new Set<string>();

  for (const row of reactionRows) {
    if (!visibleIds.has(row.viewer_profile_id)) continue;
    if (row.kind === "like") {
      likeCounts.set(row.post_id, (likeCounts.get(row.post_id) ?? 0) + 1);
      if (row.viewer_profile_id === viewerProfileId) viewerLiked.add(row.post_id);
    } else if (row.kind === "save_recipe") {
      saveCounts.set(row.post_id, (saveCounts.get(row.post_id) ?? 0) + 1);
      if (row.viewer_profile_id === viewerProfileId) viewerSaved.add(row.post_id);
    }
  }

  const commentCounts = new Map<string, number>();
  for (const row of commentRows) {
    if (row.author_profile_id && !visibleIds.has(row.author_profile_id)) continue;
    commentCounts.set(row.post_id, (commentCounts.get(row.post_id) ?? 0) + 1);
  }

  const views: SocialPostView[] = [];
  for (const row of rows) {
    if (row.status !== "published") continue;
    const author = profiles.get(row.author_profile_id);
    if (!author) continue;
    views.push(await toPostView(admin, row, author, {
      likeCount: likeCounts.get(row.id) ?? 0,
      commentCount: commentCounts.get(row.id) ?? 0,
      saveCount: saveCounts.get(row.id) ?? 0,
      viewerLiked: viewerLiked.has(row.id),
      viewerSaved: viewerSaved.has(row.id),
    }, options.signMedia));
  }
  return views;
}

async function attachSignedUrls(
  admin: SupabaseClient,
  posts: SocialPostView[],
  rowById: Map<string, SocialPostDbRow>,
): Promise<SocialPostView[]> {
  return Promise.all(
    posts.map(async (post) => {
      const row = rowById.get(post.id);
      if (!row || row.status !== "published") return post;
      const [mediaUrl, posterUrl] = await Promise.all([
        signSocialMediaUrl(admin, row.media_path, true),
        signSocialMediaUrl(admin, row.poster_path, true),
      ]);
      return { ...post, mediaUrl, posterUrl };
    }),
  );
}

export type FeedQuery = {
  filter?: "for_you" | "following" | "sweet" | "salty";
  city?: string;
  circle?: string;
  tag?: string;
  cursor?: string;
  limit?: number;
};

const MAX_FEED_CANDIDATE_SCAN = 2000;

async function fetchPublishedFeedCandidateRows(
  admin: SupabaseClient,
  startOffset: number,
  targetCount: number,
  asOfIso?: string | null,
): Promise<SocialPostDbRow[]> {
  const out: SocialPostDbRow[] = [];
  const endExclusive = startOffset + targetCount;
  const pageSize = Math.min(1000, targetCount);
  for (let offset = startOffset; offset < endExclusive; offset += pageSize) {
    const to = Math.min(endExclusive - 1, offset + pageSize - 1);
    let q = admin
      .schema("social")
      .from("posts")
      .select(
        "id, author_profile_id, kind, caption, media_path, poster_path, mime_type, duration_sec, tribe, city, tags, recipe_payload, meal_cost_cents, status, spectrum_score, created_at",
      )
      .eq("status", "published");
    if (asOfIso) {
      q = q.lte("created_at", asOfIso);
    }
    const { data, error } = await q
      .order("created_at", { ascending: false })
      .range(offset, to);
    if (error) {
      throw new HttpError(503, "social_unavailable", "Could not load social feed.");
    }
    const rows = (data ?? []) as SocialPostDbRow[];
    out.push(...rows);
    if (rows.length < to - offset + 1) break;
  }
  return out;
}

export async function listFeedPosts(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string; profile: SocialProfilePublic },
  query: FeedQuery,
): Promise<{ items: SocialPostView[]; nextCursor: string | null; totalEligible: number }> {
  const viewerId = ctx.publicProfileId;
  const limit = Math.max(1, Math.min(50, query.limit ?? 20));

  const decodedCursor = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !decodedCursor) {
    throw new HttpError(400, "invalid_cursor", "Invalid feed cursor.");
  }
  const snapshotNowMs = decodedCursor ? Date.parse(decodedCursor.asOf) : Date.now();
  const asOfIso = decodedCursor ? decodedCursor.asOf : null;
  const asOfMs = decodedCursor ? Date.parse(decodedCursor.asOf) : null;

  // Always scan the same fixed-size window (up to MAX_FEED_CANDIDATE_SCAN) for a cursor snapshot
  // so the ranked pool never shifts mid-pagination (JF-015).
  const [blockedIds, followedIds, viewerCirclesRes, hiddenRes, viewerLikesRes, allCirclesRes, rawWindow] =
    await Promise.all([
      getMutualBlockedIds(admin, viewerId),
      getViewerFollowedIds(admin, viewerId),
      admin
        .schema("social")
        .from("circle_members")
        .select("circle_id")
        .eq("public_profile_id", viewerId),
      admin
        .schema("social")
        .from("post_reactions")
        .select("post_id, kind")
        .eq("viewer_profile_id", viewerId)
        .in("kind", ["not_interested", "report"]),
      admin
        .schema("social")
        .from("post_reactions")
        .select("post_id")
        .eq("viewer_profile_id", viewerId)
        .in("kind", ["like", "save_recipe"]),
      admin
        .schema("social")
        .from("circles")
        .select("id, slug, name, tribe, city, description"),
      fetchPublishedFeedCandidateRows(admin, 0, MAX_FEED_CANDIDATE_SCAN, asOfIso),
    ]);

  const hasMoreUnscannedRows = rawWindow.length >= MAX_FEED_CANDIDATE_SCAN;
  const oldestScannedCreatedAt = rawWindow.length > 0 ? rawWindow[rawWindow.length - 1].created_at : null;

  const allCircles = (allCirclesRes.data ?? []) as CircleRow[];
  const circleById = new Map(allCircles.map((c) => [c.id, c]));

  const joinedCircleCities: string[] = [];
  for (const row of (viewerCirclesRes.data ?? []) as { circle_id: string }[]) {
    const c = circleById.get(row.circle_id);
    if (c?.city) joinedCircleCities.push(c.city);
  }

  let effectiveCityFilter = query.city;
  let matchedCircle: CircleRow | null = null;
  let circleMemberIds: Set<string> | null = null;
  if (query.circle) {
    const needle = query.circle.trim().toLowerCase();
    matchedCircle = allCircles.find(
      (c) => c.id.toLowerCase() === needle || c.slug.toLowerCase() === needle,
    ) ?? null;
    if (!matchedCircle) {
      return { items: [], nextCursor: null, totalEligible: 0 };
    }
    const { data: memberRows } = await admin
      .schema("social")
      .from("circle_members")
      .select("public_profile_id")
      .eq("circle_id", matchedCircle.id);
    circleMemberIds = new Set(
      ((memberRows ?? []) as { public_profile_id: string }[]).map((m) => m.public_profile_id),
    );
    if (matchedCircle.city && !effectiveCityFilter) {
      effectiveCityFilter = matchedCircle.city;
    }
  }

  let candidateRows = rawWindow.filter((row) => {
    if (blockedIds.has(row.author_profile_id)) return false;
    if (asOfMs !== null && Number.isFinite(asOfMs)) {
      const createdMs = Date.parse(row.created_at);
      if (Number.isFinite(createdMs) && createdMs > asOfMs) return false;
    }
    return true;
  });

  if (matchedCircle && circleMemberIds) {
    const circle = matchedCircle;
    const memberIds = circleMemberIds;
    candidateRows = candidateRows.filter((row) => {
      if (memberIds.has(row.author_profile_id)) return true;
      if (circle.tribe && row.tribe === circle.tribe) return true;
      if (circle.slug === "under-8-meals") {
        return typeof row.meal_cost_cents === "number" && row.meal_cost_cents <= 800;
      }
      if (circle.slug === "fitness-routines") {
        return row.kind === "routine" || (row.tags ?? []).some((t) => /fitness|workout|routine/.test(t));
      }
      if (circle.slug === "high-protein-recipes") {
        const protein = row.recipe_payload?.proteinG ?? 0;
        return row.kind === "recipe" && (protein >= 25 || (row.tags ?? []).some((t) => /protein/.test(t)));
      }
      return Boolean(circle.city);
    });
  }

  // Stage 1: Verify only candidate post authors (not likers/commenters/followers of unreturned
  // candidates) before ranking so large reaction counts do not explode query count.
  const optInCache = createOptInCache();
  const uniqueAuthorIds = [...new Set(candidateRows.map((r) => r.author_profile_id).filter(Boolean))];
  const authorProfileBatches = await Promise.all(
    chunk(uniqueAuthorIds, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("profiles")
        .select("public_profile_id, user_id, handle, display_name, bio, avatar_path, tribe, city, is_adult, is_active")
        .in("public_profile_id", batch),
    ),
  );
  for (const res of authorProfileBatches) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load social profiles.");
    }
  }
  const authorProfileRows = authorProfileBatches.flatMap((res) => (res.data ?? []) as ProfileRow[]);
  const visibleAuthorIds = await visibleOptedInProfileIds(admin, authorProfileRows, optInCache);
  if (optInCache.failed) {
    throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
  }

  const authorRowById = new Map(authorProfileRows.map((row) => [row.public_profile_id, row]));
  const visibleRows = candidateRows.filter((row) => visibleAuthorIds.has(row.author_profile_id));
  const rowById = new Map(visibleRows.map((r) => [r.id, r]));

  const hiddenPostIds = new Set(
    ((hiddenRes.data ?? []) as { post_id: string }[]).map((r) => r.post_id),
  );
  const likedIds = new Set(
    ((viewerLikesRes.data ?? []) as { post_id: string }[]).map((r) => r.post_id),
  );

  const preferredTags = new Set<string>();
  for (const row of visibleRows) {
    if (likedIds.has(row.id) && Array.isArray(row.tags)) {
      for (const tag of row.tags) preferredTags.add(tag);
    }
  }

  // Stage 2: Fetch ranking engagement counts in parallel chunks for visible candidates only.
  const candidatePostIds = visibleRows.map((r) => r.id);
  const candidatePostBatches = chunk(candidatePostIds, IN_CHUNK_SIZE);
  const [reactionBatches, commentBatches, eventBatches] = candidatePostIds.length > 0
    ? await Promise.all([
        Promise.all(
          candidatePostBatches.map((batch) =>
            admin
              .schema("social")
              .from("post_reactions")
              .select("post_id, viewer_profile_id, kind")
              .in("post_id", batch),
          ),
        ),
        Promise.all(
          candidatePostBatches.map((batch) =>
            admin
              .schema("social")
              .from("comments")
              .select("post_id, author_profile_id")
              .in("post_id", batch)
              .eq("status", "published"),
          ),
        ),
        Promise.all(
          candidatePostBatches.map((batch) =>
            admin
              .schema("social")
              .from("feed_events")
              .select("post_id, event_type, viewer_profile_id, created_at")
              .in("post_id", batch),
          ),
        ),
      ])
    : [[], [], []];

  const allReactionRows = reactionBatches.flatMap(
    (res) => (res.data ?? []) as { post_id: string; viewer_profile_id: string; kind: string }[],
  );
  const allCommentRows = commentBatches.flatMap(
    (res) => (res.data ?? []) as { post_id: string; author_profile_id?: string }[],
  );

  const rawLikeCounts = new Map<string, number>();
  const rawSaveCounts = new Map<string, number>();
  for (const row of allReactionRows) {
    if (row.kind === "like") {
      rawLikeCounts.set(row.post_id, (rawLikeCounts.get(row.post_id) ?? 0) + 1);
    } else if (row.kind === "save_recipe") {
      rawSaveCounts.set(row.post_id, (rawSaveCounts.get(row.post_id) ?? 0) + 1);
    }
  }
  const rawCommentCounts = new Map<string, number>();
  for (const row of allCommentRows) {
    rawCommentCounts.set(row.post_id, (rawCommentCounts.get(row.post_id) ?? 0) + 1);
  }

  const eventCounts = new Map<
    string,
    { impression: number; complete: number; quickSkip: number; follow: number; share: number; notInterested: number }
  >();
  for (const res of eventBatches) {
    for (const ev of (res.data ?? []) as {
      post_id: string;
      event_type: string;
      viewer_profile_id?: string;
      created_at?: string;
    }[]) {
      if (asOfMs !== null && Number.isFinite(asOfMs) && ev.created_at) {
        const evMs = Date.parse(ev.created_at);
        if (Number.isFinite(evMs)) {
          if (evMs > asOfMs) continue;
          // Exclude the viewer's own page-1 impressions recorded at/after the snapshot timestamp so scores don't drift across pages.
          if (ev.event_type === "impression" && ev.viewer_profile_id === viewerId && evMs >= asOfMs) {
            continue;
          }
        }
      }
      const bucket = eventCounts.get(ev.post_id) ?? {
        impression: 0,
        complete: 0,
        quickSkip: 0,
        follow: 0,
        share: 0,
        notInterested: 0,
      };
      if (ev.event_type === "impression") bucket.impression += 1;
      else if (ev.event_type === "complete") bucket.complete += 1;
      else if (ev.event_type === "quick_skip") bucket.quickSkip += 1;
      else if (ev.event_type === "follow") bucket.follow += 1;
      else if (ev.event_type === "dm_share") bucket.share += 1;
      else if (ev.event_type === "not_interested") bucket.notInterested += 1;
      eventCounts.set(ev.post_id, bucket);
    }
  }

  const candidates: CandidatePost[] = visibleRows.map((row) => {
    const authorRow = authorRowById.get(row.author_profile_id)!;
    const ev = eventCounts.get(row.id);
    const likeCount = rawLikeCounts.get(row.id) ?? 0;
    const saveCount = rawSaveCounts.get(row.id) ?? 0;
    const commentCount = rawCommentCounts.get(row.id) ?? 0;
    const postShell: SocialPostView = {
      id: row.id,
      author: {
        publicProfileId: authorRow.public_profile_id,
        handle: authorRow.handle,
        displayName: authorRow.display_name,
        bio: authorRow.bio ?? "",
        tribe: authorRow.tribe,
        city: authorRow.city ?? null,
        followerCount: 0,
        followingCount: 0,
        badges: [],
      },
      kind: row.kind,
      caption: row.caption,
      mediaUrl: null,
      posterUrl: null,
      mimeType: row.mime_type,
      durationSec: row.duration_sec,
      tribe: row.tribe,
      city: row.city,
      tags: Array.isArray(row.tags) ? row.tags : [],
      recipePayload: row.recipe_payload ?? null,
      mealCostCents: row.meal_cost_cents,
      spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
      likeCount,
      commentCount,
      saveCount,
      viewerLiked: false,
      viewerSaved: false,
      createdAt: row.created_at,
    };
    return {
      post: postShell,
      status: row.status,
      authorIsAdult: true,
      completeCount: ev?.complete ?? 0,
      impressionCount: ev?.impression ?? 0,
      likeCount,
      saveCount,
      commentCount,
      followFromPostCount: ev?.follow ?? 0,
      shareCount: ev?.share ?? 0,
      quickSkipCount: ev?.quickSkip ?? 0,
      notInterestedCount: ev?.notInterested ?? 0,
      authorQualityPrior: Math.max(0, Math.min(1, postShell.spectrumScore / 100)),
      coEngagementScore: 0,
    };
  });

  const viewer: RankViewerContext = {
    publicProfileId: viewerId,
    tribe: ctx.profile.tribe,
    city: ctx.profile.city,
    joinedCircleCities,
    followedIds,
    blockedIds,
    hiddenPostIds,
    seenPostIds: new Set<string>(),
    preferredTags,
  };

  const ranked = rankSocialFeed({
    viewer,
    candidates,
    nowMs: snapshotNowMs,
    tribeFilter: query.filter,
    cityFilter: effectiveCityFilter,
    tagFilter: query.tag,
    cursor: query.cursor,
    limit,
  });

  // Stage 3: Resolve full author profiles (badges, visible follower/following counts) and visible
  // reaction/comment counts ONLY for the <= limit returned items.
  let items: SocialPostView[] = [];
  if (ranked.items.length > 0) {
    const returnedPostIds = new Set(ranked.items.map((p) => p.id));
    const returnedReactions = allReactionRows.filter((r) => returnedPostIds.has(r.post_id));
    const returnedComments = allCommentRows.filter((r) => returnedPostIds.has(r.post_id));
    const returnedAuthorIds = [...new Set(ranked.items.map((p) => p.author.publicProfileId))];
    const extraVisibilityIds: string[] = [];
    for (const r of returnedReactions) {
      if (r.viewer_profile_id) extraVisibilityIds.push(r.viewer_profile_id);
    }
    for (const c of returnedComments) {
      if (c.author_profile_id) extraVisibilityIds.push(c.author_profile_id);
    }

    const { profiles: hydratedAuthors, visibleIds } = await hydrateProfilesCore(
      admin,
      returnedAuthorIds,
      viewerId,
      {
        cache: optInCache,
        extraVisibilityProfileIds: extraVisibilityIds,
        preloadedProfileRows: returnedAuthorIds
          .map((id) => authorRowById.get(id))
          .filter((r): r is ProfileRow => r !== undefined),
      },
    );
    if (optInCache.failed) {
      throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
    }

    const likeCounts = new Map<string, number>();
    const saveCounts = new Map<string, number>();
    const viewerLiked = new Set<string>();
    const viewerSaved = new Set<string>();
    for (const r of returnedReactions) {
      if (!visibleIds.has(r.viewer_profile_id)) continue;
      if (r.kind === "like") {
        likeCounts.set(r.post_id, (likeCounts.get(r.post_id) ?? 0) + 1);
        if (r.viewer_profile_id === viewerId) viewerLiked.add(r.post_id);
      } else if (r.kind === "save_recipe") {
        saveCounts.set(r.post_id, (saveCounts.get(r.post_id) ?? 0) + 1);
        if (r.viewer_profile_id === viewerId) viewerSaved.add(r.post_id);
      }
    }
    const commentCounts = new Map<string, number>();
    for (const c of returnedComments) {
      if (c.author_profile_id && !visibleIds.has(c.author_profile_id)) continue;
      commentCounts.set(c.post_id, (commentCounts.get(c.post_id) ?? 0) + 1);
    }

    const hydratedPage: SocialPostView[] = [];
    for (const post of ranked.items) {
      const author = hydratedAuthors.get(post.author.publicProfileId);
      if (!author) continue;
      hydratedPage.push({
        ...post,
        author,
        likeCount: likeCounts.get(post.id) ?? 0,
        commentCount: commentCounts.get(post.id) ?? 0,
        saveCount: saveCounts.get(post.id) ?? 0,
        viewerLiked: viewerLiked.has(post.id),
        viewerSaved: viewerSaved.has(post.id),
      });
    }
    items = await attachSignedUrls(admin, hydratedPage, rowById);
  }

  if (items.length > 0) {
    try {
      await admin
        .schema("social")
        .from("feed_events")
        .insert(
          items.map((item) => ({
            viewer_profile_id: viewerId,
            post_id: item.id,
            event_type: "impression",
          })),
        );
    } catch {
      // Impressions must never fail a feed read.
    }
  }

  let nextCursor = ranked.nextCursor;
  if (!nextCursor && hasMoreUnscannedRows && oldestScannedCreatedAt) {
    const oldestMs = Date.parse(oldestScannedCreatedAt);
    if (Number.isFinite(oldestMs)) {
      nextCursor = encodeCursor({
        v: 1,
        offset: 0,
        asOf: new Date(oldestMs - 1).toISOString(),
        tailAuthors: items.slice(-2).map((p) => p.author.publicProfileId),
      });
    }
  }

  return {
    items,
    nextCursor,
    totalEligible: ranked.totalEligible,
  };
}

export async function listPosts(
  admin: SupabaseClient,
  viewerProfileId: string,
  filters: { authorHandle?: string; kind?: PostKind; tribe?: Tribe; limit?: number },
  internal?: {
    cache?: OptInLookupCache;
    prehydratedProfiles?: Map<string, SocialProfilePublic>;
    authorProfileId?: string;
  },
): Promise<SocialPostView[]> {
  const limit = Math.max(1, Math.min(50, filters.limit ?? 20));
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const optInCache = internal?.cache ?? createOptInCache();

  let authorIdFilter: string | null = internal?.authorProfileId ?? null;
  if (!authorIdFilter && filters.authorHandle) {
    const cleanHandle = filters.authorHandle.trim().toLowerCase();
    const { data: authorRow, error: authorErr } = await admin
      .schema("social")
      .from("profiles")
      .select("public_profile_id, user_id, is_adult, is_active")
      .eq("handle", cleanHandle)
      .maybeSingle();
    if (authorErr) return [];
    const row = authorRow as ProfileVisibilityRow | null;
    if (!row || !row.is_adult || !row.is_active || blockedIds.has(row.public_profile_id)) {
      return [];
    }
    const visible = await visibleOptedInProfileIds(admin, [row], optInCache);
    if (optInCache.failed) {
      throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
    }
    if (!visible.has(row.public_profile_id)) {
      return [];
    }
    authorIdFilter = row.public_profile_id;
  }

  const MAX_POSTS_SCAN = 1000;
  const windowSize = authorIdFilter ? limit : Math.max(limit * 4, 100);
  const visibleRows: SocialPostDbRow[] = [];

  for (let offset = 0; offset < MAX_POSTS_SCAN && visibleRows.length < limit; offset += windowSize) {
    const to = Math.min(MAX_POSTS_SCAN - 1, offset + windowSize - 1);
    let q = admin
      .schema("social")
      .from("posts")
      .select(
        "id, author_profile_id, kind, caption, media_path, poster_path, mime_type, duration_sec, tribe, city, tags, recipe_payload, meal_cost_cents, status, spectrum_score, created_at",
      )
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .range(offset, to);

    if (authorIdFilter) q = q.eq("author_profile_id", authorIdFilter);
    if (filters.kind) q = q.eq("kind", filters.kind);
    if (filters.tribe) q = q.eq("tribe", filters.tribe);

    const { data, error } = await q;
    if (error) {
      throw new HttpError(503, "social_unavailable", "Could not load posts.");
    }

    const batch = (data ?? []) as SocialPostDbRow[];
    const nonBlocked = batch.filter((r) => !blockedIds.has(r.author_profile_id));
    if (nonBlocked.length > 0) {
      if (authorIdFilter) {
        visibleRows.push(...nonBlocked);
      } else {
        const authorRows = await fetchProfileVisibilityRows(
          admin,
          nonBlocked.map((r) => r.author_profile_id),
        );
        const visibleAuthors = await visibleOptedInProfileIds(admin, authorRows ?? [], optInCache);
        // A failed read is an error, never an empty community.
        if (!authorRows || optInCache.failed) {
          throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
        }
        for (const r of nonBlocked) {
          if (visibleAuthors.has(r.author_profile_id)) {
            visibleRows.push(r);
            if (visibleRows.length >= limit) break;
          }
        }
      }
    }

    if (batch.length < to - offset + 1) break;
  }

  const pageRows = visibleRows.slice(0, limit);
  const hydrated = await hydratePosts(admin, pageRows, viewerProfileId, {
    signMedia: true,
    cache: optInCache,
    prehydratedProfiles: internal?.prehydratedProfiles,
  });
  if (optInCache.failed) {
    throw new HttpError(503, "social_unavailable", "Could not verify community visibility.");
  }
  return hydrated;
}

export async function loadProfileByHandle(
  admin: SupabaseClient,
  viewerProfileId: string,
  rawHandle: string,
): Promise<{ profile: SocialProfilePublic; posts: SocialPostView[] } | null> {
  const cleanHandle = rawHandle.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) {
    return null;
  }
  const { data, error } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id, user_id, is_adult, is_active")
    .eq("handle", cleanHandle)
    .maybeSingle();
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load profile.");
  }
  const row = (data ?? null) as ProfileVisibilityRow | null;
  if (!row || !row.is_adult || !row.is_active) {
    return null;
  }

  const blocked = await getMutualBlockedIds(admin, viewerProfileId);
  if (blocked.has(row.public_profile_id)) {
    return null;
  }

  const optInCache = createOptInCache();
  const profilesMap = await hydrateProfiles(admin, [row.public_profile_id], viewerProfileId, optInCache);
  const profile = profilesMap.get(row.public_profile_id);
  if (!profile) return null;

  const posts = await listPosts(
    admin,
    viewerProfileId,
    { authorHandle: cleanHandle, limit: 24 },
    {
      cache: optInCache,
      prehydratedProfiles: profilesMap,
      authorProfileId: row.public_profile_id,
    },
  );
  return { profile, posts };
}

export type CreatePostInput = {
  kind: PostKind;
  caption: string;
  mediaPath?: string | null;
  posterPath?: string | null;
  mimeType?: string | null;
  durationSec?: number | null;
  previewFramesBase64?: string[];
  tribe: Tribe;
  city?: string | null;
  tags?: string[];
  recipePayload?: RecipePayload | null;
  mealCostCents?: number | null;
};

export async function createPublishedPost(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string; profile: SocialProfilePublic },
  input: CreatePostInput,
): Promise<SocialPostView> {
  const authorId = ctx.publicProfileId;
  const mediaPath = input.mediaPath ? assertOwnedMediaPath(authorId, input.mediaPath, "mediaPath") : null;
  const posterPath = input.posterPath ? assertOwnedMediaPath(authorId, input.posterPath, "posterPath") : null;

  if ((input.kind === "photo" || input.kind === "video") && !mediaPath) {
    throw new HttpError(400, "media_required", "Photo and video posts require uploaded media.");
  }

  const mediaPathsToClean = [mediaPath, posterPath];
  const postId = randomUUID();

  const cleanupAndRethrow = async (err: unknown): Promise<never> => {
    await removeQuarantinedMedia(admin, mediaPathsToClean);
    throw err;
  };

  let insertedRow: SocialPostDbRow;
  try {
    if (mediaPath) await verifyMediaExistsInBucket(admin, mediaPath);
    if (posterPath) await verifyMediaExistsInBucket(admin, posterPath);

    const parsedFrames = (input.previewFramesBase64 ?? [])
      .map((raw) => parseBase64Frame(raw, input.kind === "video" ? "image/jpeg" : input.mimeType))
      .filter((f): f is ModerateMediaImage => f !== null);

    if (mediaPath && parsedFrames.length === 0 && input.mimeType?.startsWith("image/")) {
      const downloaded = await downloadImageAsModerationFrame(admin, mediaPath, input.mimeType);
      if (downloaded) parsedFrames.push(downloaded);
    }

    if ((mediaPath || input.kind === "photo" || input.kind === "video") && parsedFrames.length === 0) {
      await recordModerationAudit(admin, {
        subjectType: "media",
        subjectId: postId,
        spectrumScore: null,
        passed: false,
        domainOk: true,
        visualOk: false,
        reasonCodes: ["media_frames_required"],
      });
      throw new HttpError(
        400,
        "media_frames_required",
        "Media posts require at least one image frame for safety review.",
      );
    }

    const recipeSegments = input.recipePayload
      ? [
          input.recipePayload.title,
          ...(input.recipePayload.ingredients ?? []).map((i) => i.name),
          ...(input.recipePayload.steps ?? []),
        ]
      : [];
    const textToModerate = [input.caption, ...recipeSegments]
      .map((s) => s.trim())
      .filter(Boolean)
      .join("\n");

    const textMod = await moderateAndAuditText(admin, {
      subjectType: "post",
      subjectId: postId,
      text: textToModerate,
      kind: "post",
      userId: ctx.userId,
    });

    let mediaScore = textMod.spectrumScore;
    if (parsedFrames.length > 0) {
      let mediaMod: ModerationResult;
      try {
        mediaMod = await moderateSocialMedia({
          images: parsedFrames,
          caption: input.caption,
          isAdultUser: true,
          userId: ctx.userId,
        });
      } catch (err) {
        if (err instanceof ModerationUnavailableError) {
          await safeUnavailableAudit(admin, "media", postId);
        }
        throw err;
      }

      await recordModerationAudit(admin, {
        subjectType: "media",
        subjectId: postId,
        spectrumScore: mediaMod.spectrumScore,
        passed: mediaMod.passed,
        domainOk: mediaMod.domainOk,
        visualOk: mediaMod.visualOk,
        reasonCodes: mediaMod.reasonCodes,
      });

      if (!mediaMod.passed || mediaMod.spectrumScore < JADAS_SPECTRUM_PASS_THRESHOLD) {
        throw new JadasQualityGateError(mediaMod.spectrumScore, mediaMod.reasonCodes);
      }
      mediaScore = mediaMod.spectrumScore;
    }

    const finalScore = Math.min(textMod.spectrumScore, mediaScore);
    const cleanTags = normalizeSocialTags(input.tags);
    const cleanCity = input.city ? input.city.trim().slice(0, 60) || null : null;

    const { data, error } = await admin
      .schema("social")
      .from("posts")
      .insert({
        id: postId,
        author_profile_id: authorId,
        kind: input.kind,
        caption: input.caption.trim(),
        media_path: mediaPath,
        poster_path: posterPath,
        mime_type: input.mimeType ?? null,
        duration_sec: typeof input.durationSec === "number" ? Math.round(input.durationSec) : null,
        tribe: input.tribe,
        city: cleanCity,
        tags: cleanTags,
        recipe_payload: input.recipePayload ?? null,
        meal_cost_cents: typeof input.mealCostCents === "number" ? Math.round(input.mealCostCents) : null,
        status: "published",
        spectrum_score: finalScore,
      })
      .select(
        "id, author_profile_id, kind, caption, media_path, poster_path, mime_type, duration_sec, tribe, city, tags, recipe_payload, meal_cost_cents, status, spectrum_score, created_at",
      )
      .single();

    if (error || !data) {
      throw new HttpError(503, "social_unavailable", "Could not publish post.");
    }
    insertedRow = data as SocialPostDbRow;
  } catch (err) {
    return cleanupAndRethrow(err);
  }

  // Post-insert hydration runs outside quarantine cleanup so transient read errors never delete published media.
  // The post is stored by now, so no read failure may answer an error: the person would post it twice.
  // Fall back to the author profile this request already verified; a new post has no counts yet.
  try {
    const [hydrated] = await hydratePosts(admin, [insertedRow], authorId, {
      signMedia: true,
      cache: createOptInCache([ctx.userId]),
    });
    if (hydrated) return hydrated;
  } catch (error) {
    console.error("published post could not be re-read; answering from the stored row", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  return toPostView(admin, insertedRow, ctx.profile, {
    likeCount: 0, commentCount: 0, saveCount: 0, viewerLiked: false, viewerSaved: false,
  }, true);
}

const WITHDRAWABLE_POST_STATUSES: readonly SocialPostDbRow["status"][] = [
  "published",
  "pending_review",
];

/**
 * Marks the authenticated caller's own post `'removed'` in one conditional write scoped by
 * `(id, author_profile_id, status in ('published', 'pending_review'))`.
 *
 * - Another member's post and an unknown post both return 404 and change nothing.
 * - A repeat call on an already `'removed'` post (owner-withdrawn or moderator-removed) updates
 *   zero rows and returns success without mutating `updated_at` or moderation history.
 * - A moderator-`'rejected'` post updates zero rows and returns 409 so the rejection record is
 *   never relabelled as `'removed'`.
 */
export async function withdrawOwnPost(
  admin: SupabaseClient,
  userId: string,
  postId: string,
): Promise<{ ok: true; id: string; status: "removed" }> {
  const { data: profileData, error: profileErr } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (profileErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify post ownership.");
  }
  const authorProfileId =
    (profileData as { public_profile_id?: string } | null)?.public_profile_id ?? null;
  if (!authorProfileId) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRows, error: updateErr } = await admin
    .schema("social")
    .from("posts")
    .update({ status: "removed", updated_at: nowIso })
    .eq("id", postId)
    .eq("author_profile_id", authorProfileId)
    .in("status", [...WITHDRAWABLE_POST_STATUSES])
    .select("id, status");
  if (updateErr) {
    throw new HttpError(503, "social_unavailable", "Could not withdraw post.");
  }
  if ((updatedRows ?? []).length > 0) {
    return { ok: true, id: postId, status: "removed" };
  }

  const { data: existingData, error: existingErr } = await admin
    .schema("social")
    .from("posts")
    .select("id, status")
    .eq("id", postId)
    .eq("author_profile_id", authorProfileId)
    .maybeSingle();
  if (existingErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify post state.");
  }
  const existing = (existingData ?? null) as { id: string; status: SocialPostDbRow["status"] } | null;
  if (!existing) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }
  if (existing.status === "removed") {
    return { ok: true, id: postId, status: "removed" };
  }
  if (existing.status === "rejected") {
    throw new HttpError(
      409,
      "post_moderated",
      "This post was already removed by moderation and cannot be withdrawn.",
    );
  }
  throw new HttpError(404, "post_not_found", "Post not found.");
}

export type PublishedPostCreator = {
  handle: string;
  displayName: string;
};

export async function readPublishedPostWithCreator(
  admin: SupabaseClient,
  postId: string,
  viewerProfileId: string,
  cache?: OptInLookupCache,
): Promise<{ post: SocialPostDbRow; creator: PublishedPostCreator }> {
  const { data, error } = await admin
    .schema("social")
    .from("posts")
    .select(
      "id, author_profile_id, kind, caption, media_path, poster_path, mime_type, duration_sec, tribe, city, tags, recipe_payload, meal_cost_cents, status, spectrum_score, created_at",
    )
    .eq("id", postId)
    .maybeSingle();

  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load post.");
  }
  const row = (data ?? null) as SocialPostDbRow | null;
  if (!row || row.status !== "published") {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  const blocked = await getMutualBlockedIds(admin, viewerProfileId);
  if (blocked.has(row.author_profile_id)) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  const { data: authorRow, error: authorErr } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id, user_id, handle, display_name, is_adult, is_active")
    .eq("public_profile_id", row.author_profile_id)
    .maybeSingle();
  if (authorErr) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }
  const author = authorRow as (ProfileVisibilityRow & { handle?: string; display_name?: string }) | null;
  if (!author || author.is_adult !== true || author.is_active !== true || !author.user_id) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  const visible = await visibleOptedInProfileIds(admin, [author], cache);
  if (!visible.has(author.public_profile_id)) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  return {
    post: row,
    creator: {
      handle: String(author.handle ?? ""),
      displayName: String(author.display_name ?? ""),
    },
  };
}

async function readPublishedPostRow(
  admin: SupabaseClient,
  postId: string,
  viewerProfileId: string,
  cache?: OptInLookupCache,
): Promise<SocialPostDbRow> {
  const { post } = await readPublishedPostWithCreator(admin, postId, viewerProfileId, cache);
  return post;
}

const SOCIAL_RECIPE_CLONE_NAMESPACE = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const MAX_RECIPE_INGREDIENT_GRAMS = 5000;

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function matchAdmittedFact(
  ingredientName: string,
  facts: readonly AdmittedFact[],
): { match: AdmittedFact | null; ambiguous: boolean } {
  const norm = ingredientName.trim().toLowerCase();
  const matches = facts.filter((f) => f.name !== null && f.name.trim().toLowerCase() === norm);
  if (matches.length === 0) return { match: null, ambiguous: false };
  const distinctRefIds = new Set(matches.map((m) => m.refId));
  if (distinctRefIds.size > 1) return { match: null, ambiguous: true };
  return { match: matches[0], ambiguous: false };
}

function matchAdmittedUniverseItem(
  ingredientName: string,
  admittedUniverseSet: ReadonlySet<string>,
  avoidSet: ReadonlySet<string>,
): { match: DbFood | null; ambiguous: boolean } {
  const norm = ingredientName.trim().toLowerCase();
  const matches: DbFood[] = [];
  for (const id of admittedUniverseSet) {
    const row = dbFood(id);
    if (!row) continue;
    if (inAvoidFamily([row.name, row.sr], avoidSet)) continue;
    const itemName = row.name.trim().toLowerCase();
    const srName = row.sr.trim().toLowerCase();
    if (itemName === norm || srName === norm) {
      matches.push(row);
    }
  }
  if (matches.length === 0) return { match: null, ambiguous: false };
  if (matches.length > 1) return { match: null, ambiguous: true };
  return { match: matches[0], ambiguous: false };
}

function validPer100gMacros(
  nutrition: { protein: number; carbs: number; fat: number; kcal?: number | null } | null | undefined,
): { protein: number; carbs: number; fat: number; kcal: number } | null {
  if (!nutrition) return null;
  const { protein, carbs, fat, kcal } = nutrition;
  if (
    !Number.isFinite(protein) || protein < 0
    || !Number.isFinite(carbs) || carbs < 0
    || !Number.isFinite(fat) || fat < 0
  ) {
    return null;
  }
  const effectiveKcal = typeof kcal === "number" && Number.isFinite(kcal) && kcal >= 0
    ? kcal
    : macroKcal({ protein, carbs, fat });
  return { protein, carbs, fat, kcal: effectiveKcal };
}

export async function cloneRecipeToUserDraft(
  admin: SupabaseClient,
  userId: string,
  post: SocialPostDbRow,
  client: SupabaseClient = admin,
  options?: { authorVerifiedVisible?: boolean },
): Promise<{ recipeId: string; revisionId: string; name: string; ingredientCount: number }> {
  if (post.status !== "published") {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }
  if (!options?.authorVerifiedVisible) {
    const visible = await loadVisibleProfileIds(admin, [post.author_profile_id]);
    if (!visible.has(post.author_profile_id)) {
      throw new HttpError(404, "post_not_found", "Post not found.");
    }
  }

  const payload = post.recipe_payload;
  const title = payload?.title?.trim() ?? "";
  if (!payload || !title) {
    throw new HttpError(400, "no_recipe_payload", "This post does not contain a recipe to save.");
  }

  if (!Array.isArray(payload.ingredients) || payload.ingredients.length === 0) {
    throw new HttpError(
      422,
      "recipe_unverified",
      "This meal has no ingredients to save yet.",
    );
  }
  for (const ing of payload.ingredients) {
    if (typeof ing?.name !== "string" || ing.name.trim().length === 0) {
      throw new HttpError(
        422,
        "recipe_unverified",
        "An ingredient in this meal is missing a name, so it was not saved.",
      );
    }
    if (
      typeof ing.grams !== "number"
      || !Number.isFinite(ing.grams)
      || ing.grams <= 0
      || ing.grams > MAX_RECIPE_INGREDIENT_GRAMS
    ) {
      throw new HttpError(
        422,
        "recipe_unverified",
        `${ing.name.trim()} has no gram amount, so this meal was not saved. Adapt it instead.`,
      );
    }
  }
  const ingredients = payload.ingredients;

  let review: Awaited<ReturnType<typeof getRuleReviewStatus>>;
  try {
    review = await getRuleReviewStatus(client, userId);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Could not verify your rule review status.");
  }
  if (review.required) {
    throw new HttpError(409, "rule_review_required", "Confirm your dietary rule review first.");
  }

  let candidates: Awaited<ReturnType<typeof candidateFoods>>;
  let policy: Awaited<ReturnType<typeof readPolicyProfile>>;
  let avoidNames: string[];
  try {
    const [cand, pol, avoidList, membershipAvoids] = await Promise.all([
      candidateFoods(client, userId),
      readPolicyProfile(client, userId, new Date()),
      readAvoidList(client, userId),
      fetchAllRows<{ name_norm: string }>((from, to) =>
        client
          .from("food_membership_revisions")
          .select("name_norm")
          .eq("user_id", userId)
          .eq("status", "avoid")
          .order("name_norm")
          .range(from, to),
      ),
    ]);
    candidates = cand;
    policy = pol;
    avoidNames = [...avoidList.names, ...membershipAvoids.map((m) => m.name_norm)];
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  }

  const families = avoidFamilies(avoidNames);
  const flags = normalizePreferenceFlags(candidates.flags ?? []);
  const admittedFacts = candidates.admittedFacts ?? [];
  const admittedUniverseSet = new Set(candidates.admittedUniverseIds);

  const resolvedItems: {
    seq: number;
    grams: number;
    foodRefId: string;
    catalogRevisionId: number | null;
  }[] = [];

  const universeLookupNames: { seq: number; grams: number; universeId: string; name: string }[] = [];

  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let totalKcal = 0;

  for (let idx = 0; idx < ingredients.length; idx += 1) {
    const ing = ingredients[idx];
    const name = ing.name.trim();
    const grams = Math.round((ing.grams as number) * 100) / 100;

    if (inAvoidFamily([name, baseFoodName(name)], families)) {
      throw new HttpError(
        422,
        "recipe_policy_blocked",
        `${name} is on your Avoid list, so this meal was not saved. Adapt it instead.`,
      );
    }

    const nameVerdict = evaluatePolicy(policy.profile, {
      foodRefId: null,
      allergenTags: null,
      category: null,
      onEatsList: false,
      onAvoidList: false,
      foodName: name,
      preferenceFlags: flags,
      profileRules: policy.profile.profileRules,
    });
    if (nameVerdict.verdict === "blocked") {
      const detail = reasonFragment(nameVerdict.reason).replace(/\.$/, "");
      throw new HttpError(
        422,
        "recipe_policy_blocked",
        `${name} ${detail}, so this meal was not saved. Adapt it instead.`,
      );
    }

    const factMatch = matchAdmittedFact(name, admittedFacts);
    if (factMatch.ambiguous) {
      throw new HttpError(
        422,
        "recipe_unverified",
        `${name} matches more than one food under your rules, so this meal was not saved. Adapt it instead.`,
      );
    }
    if (factMatch.match) {
      const fact = factMatch.match;
      if (fact.name && inAvoidFamily([fact.name], families)) {
        throw new HttpError(
          422,
          "recipe_policy_blocked",
          `${name} is on your Avoid list, so this meal was not saved. Adapt it instead.`,
        );
      }
      const per100 = validPer100gMacros(
        fact.nutrition as { protein: number; carbs: number; fat: number; kcal?: number | null } | null,
      );
      if (!per100) {
        throw new HttpError(
          422,
          "recipe_unverified",
          `${name} is missing nutrition data, so this meal was not saved. Adapt it instead.`,
        );
      }
      const scale = grams / 100;
      totalProtein += per100.protein * scale;
      totalCarbs += per100.carbs * scale;
      totalFat += per100.fat * scale;
      totalKcal += per100.kcal * scale;
      resolvedItems.push({
        seq: idx,
        grams,
        foodRefId: fact.refId,
        catalogRevisionId: fact.catalogRevisionId,
      });
      continue;
    }

    const uniMatch = matchAdmittedUniverseItem(name, admittedUniverseSet, families);
    if (uniMatch.ambiguous) {
      throw new HttpError(
        422,
        "recipe_unverified",
        `${name} matches more than one food under your rules, so this meal was not saved. Adapt it instead.`,
      );
    }
    if (uniMatch.match) {
      const per100 = validPer100gMacros(uniMatch.match.per100g);
      if (!per100) {
        throw new HttpError(
          422,
          "recipe_unverified",
          `${name} is missing nutrition data, so this meal was not saved. Adapt it instead.`,
        );
      }
      const scale = grams / 100;
      totalProtein += per100.protein * scale;
      totalCarbs += per100.carbs * scale;
      totalFat += per100.fat * scale;
      totalKcal += per100.kcal * scale;
      universeLookupNames.push({
        seq: idx,
        grams,
        universeId: `universe:${uniMatch.match.id}`,
        name,
      });
      continue;
    }

    throw new HttpError(
      422,
      "recipe_unverified",
      `${name} is not verified under your food rules, so this meal was not saved. Adapt it instead.`,
    );
  }

  if (universeLookupNames.length > 0) {
    const refs = await universeFoodRefs(
      admin,
      userId,
      universeLookupNames.map((u) => u.universeId),
    );
    for (const item of universeLookupNames) {
      const ref = refs[item.universeId];
      if (!ref) {
        throw new HttpError(
          422,
          "recipe_unverified",
          `${item.name} is not in your verified foods, so this meal was not saved. Adapt it instead.`,
        );
      }
      resolvedItems.push({
        seq: item.seq,
        grams: item.grams,
        foodRefId: ref.foodRefId,
        catalogRevisionId: ref.catalogFoodRevisionId,
      });
    }
  }

  resolvedItems.sort((a, b) => a.seq - b.seq);
  const totalGrams = Math.round(resolvedItems.reduce((sum, item) => sum + item.grams, 0) * 100) / 100;
  const nutrients = {
    protein: round4(totalProtein),
    carbohydrate: round4(totalCarbs),
    fat_total: round4(totalFat),
    energy_kcal: round4(totalKcal),
  };

  const deterministicRecipeId = await uuidV5(
    SOCIAL_RECIPE_CLONE_NAMESPACE,
    `${userId}:${post.id}`,
  );

  const { data: existingRecipeData, error: existingErr } = await admin
    .from("recipes")
    .select("id, name, deleted_at")
    .eq("id", deterministicRecipeId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existingErr) {
    throw new HttpError(503, "recipe_clone_failed", "Could not check your saved recipes.");
  }

  const existingRecipe = (existingRecipeData ?? null) as {
    id: string;
    name: string;
    deleted_at: string | null;
  } | null;

  if (existingRecipe) {
    const { data: existingRev } = await admin
      .from("recipe_revisions")
      .select("id")
      .eq("recipe_id", deterministicRecipeId)
      .order("rev", { ascending: false })
      .limit(1)
      .maybeSingle();
    const existingRevId = (existingRev as { id?: string } | null)?.id ?? null;

    if (!existingRecipe.deleted_at && existingRevId) {
      const { data: existingItems } = await admin
        .from("recipe_items")
        .select("seq")
        .eq("recipe_revision_id", existingRevId);
      const count = (existingItems ?? []).length;
      if (count > 0) {
        return {
          recipeId: deterministicRecipeId,
          revisionId: existingRevId,
          name: existingRecipe.name,
          ingredientCount: count,
        };
      }
    }

    if (existingRevId) {
      await admin.from("recipe_items").delete().eq("recipe_revision_id", existingRevId);
      await admin.from("recipe_revisions").delete().eq("recipe_id", deterministicRecipeId);
    }
    await admin.from("recipes").delete().eq("id", deterministicRecipeId).eq("user_id", userId);
  }

  const recipeName = title.slice(0, 120);
  const { data: recipeRow, error: recipeErr } = await admin
    .from("recipes")
    .insert({
      id: deterministicRecipeId,
      name: recipeName,
      user_id: userId,
      rev: 1,
      servings: 1,
      yield_grams: totalGrams > 0 ? totalGrams : null,
    })
    .select("id")
    .single();
  if (recipeErr || !recipeRow) {
    throw new HttpError(503, "recipe_clone_failed", "Could not save this recipe.");
  }
  const recipeId = String((recipeRow as { id: string }).id);

  const cleanupInsertedRecipe = async () => {
    await admin.from("recipe_revisions").delete().eq("recipe_id", recipeId);
    await admin.from("recipes").delete().eq("id", recipeId).eq("user_id", userId);
  };

  const { data: revRow, error: revErr } = await admin
    .from("recipe_revisions")
    .insert({
      recipe_id: recipeId,
      rev: 1,
      nutrients_per_serving: nutrients,
    })
    .select("id")
    .single();
  if (revErr || !revRow) {
    await cleanupInsertedRecipe();
    throw new HttpError(503, "recipe_clone_failed", "Could not save recipe revision.");
  }
  const revisionId = String((revRow as { id: string }).id);

  const { error: itemsErr } = await admin.from("recipe_items").insert(
    resolvedItems.map((item) => ({
      recipe_revision_id: revisionId,
      seq: item.seq,
      qty: item.grams,
      unit: "g",
      food_ref_id: item.foodRefId,
      grams: item.grams,
      food_revision_id: item.catalogRevisionId,
      state: "raw",
    })),
  );
  if (itemsErr) {
    await admin.from("recipe_items").delete().eq("recipe_revision_id", revisionId);
    await cleanupInsertedRecipe();
    throw new HttpError(503, "recipe_clone_failed", "Could not save recipe ingredients.");
  }

  return {
    recipeId,
    revisionId,
    name: recipeName,
    ingredientCount: resolvedItems.length,
  };
}

export type PostInteractionInput =
  | { action: "like" | "unlike" | "save_recipe" | "follow" | "unfollow" | "not_interested" | "block" }
  | { action: "report"; reason?: string }
  | { action: "watch_event"; watchMs: number; completed?: boolean };

export async function interactWithPost(
  admin: SupabaseClient,
  client: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  postId: string,
  input: PostInteractionInput,
): Promise<Record<string, unknown>> {
  const viewerId = ctx.publicProfileId;

  if (input.action === "block") {
    const { data: rawPost } = await admin
      .schema("social")
      .from("posts")
      .select("author_profile_id, status")
      .eq("id", postId)
      .maybeSingle();
    const postRow = rawPost as { author_profile_id?: string; status?: string } | null;
    const targetId = postRow?.status === "published" ? postRow.author_profile_id : undefined;
    if (!targetId) throw new HttpError(404, "post_not_found", "Post not found.");
    if (targetId === viewerId) {
      throw new HttpError(400, "cannot_block_self", "You cannot block your own profile.");
    }
    const visible = await loadVisibleProfileIds(admin, [targetId]);
    if (!visible.has(targetId)) {
      throw new HttpError(404, "post_not_found", "Post not found.");
    }
    const { error: blockErr } = await admin
      .schema("social")
      .from("blocks")
      .upsert(
        { blocker_profile_id: viewerId, blocked_profile_id: targetId },
        { onConflict: "blocker_profile_id,blocked_profile_id" },
      );
    if (blockErr) throw new HttpError(503, "social_unavailable", "Could not block account.");
    await admin
      .schema("social")
      .from("follows")
      .delete()
      .or(
        `and(follower_profile_id.eq.${viewerId},following_profile_id.eq.${targetId}),and(follower_profile_id.eq.${targetId},following_profile_id.eq.${viewerId})`,
      );
    return { ok: true, action: "block", blockedProfileId: targetId };
  }

  const post = await readPublishedPostRow(admin, postId, viewerId);

  if (input.action === "like") {
    const { error } = await admin
      .schema("social")
      .from("post_reactions")
      .upsert(
        { post_id: postId, viewer_profile_id: viewerId, kind: "like" },
        { onConflict: "post_id,viewer_profile_id,kind" },
      );
    if (error) throw new HttpError(503, "social_unavailable", "Could not like post.");
    await recordFeedEventNonFatal(admin, viewerId, postId, "like");
    return { ok: true, action: "like", liked: true };
  }

  if (input.action === "unlike") {
    const { error } = await admin
      .schema("social")
      .from("post_reactions")
      .delete()
      .eq("post_id", postId)
      .eq("viewer_profile_id", viewerId)
      .eq("kind", "like");
    if (error) throw new HttpError(503, "social_unavailable", "Could not remove like.");
    return { ok: true, action: "unlike", liked: false };
  }

  if (input.action === "save_recipe") {
    const cloned = await cloneRecipeToUserDraft(admin, ctx.userId, post, client, {
      authorVerifiedVisible: true,
    });
    const { error } = await admin
      .schema("social")
      .from("post_reactions")
      .upsert(
        { post_id: postId, viewer_profile_id: viewerId, kind: "save_recipe" },
        { onConflict: "post_id,viewer_profile_id,kind" },
      );
    if (error) throw new HttpError(503, "social_unavailable", "Could not save recipe reaction.");
    await recordFeedEventNonFatal(admin, viewerId, postId, "save_recipe");
    return { ok: true, action: "save_recipe", saved: true, cloned };
  }

  if (input.action === "follow") {
    if (post.author_profile_id === viewerId) {
      throw new HttpError(400, "cannot_follow_self", "You cannot follow yourself.");
    }
    const { error } = await admin
      .schema("social")
      .from("follows")
      .upsert(
        { follower_profile_id: viewerId, following_profile_id: post.author_profile_id },
        { onConflict: "follower_profile_id,following_profile_id" },
      );
    if (error) throw new HttpError(503, "social_unavailable", "Could not follow author.");
    await recordFeedEventNonFatal(admin, viewerId, postId, "follow");
    return { ok: true, action: "follow", following: true, targetProfileId: post.author_profile_id };
  }

  if (input.action === "unfollow") {
    const { error } = await admin
      .schema("social")
      .from("follows")
      .delete()
      .eq("follower_profile_id", viewerId)
      .eq("following_profile_id", post.author_profile_id);
    if (error) throw new HttpError(503, "social_unavailable", "Could not unfollow author.");
    return { ok: true, action: "unfollow", following: false, targetProfileId: post.author_profile_id };
  }

  if (input.action === "not_interested") {
    const { error } = await admin
      .schema("social")
      .from("post_reactions")
      .upsert(
        { post_id: postId, viewer_profile_id: viewerId, kind: "not_interested" },
        { onConflict: "post_id,viewer_profile_id,kind" },
      );
    if (error) throw new HttpError(503, "social_unavailable", "Could not record preference.");
    await recordFeedEventNonFatal(admin, viewerId, postId, "not_interested");
    return { ok: true, action: "not_interested" };
  }

  if (input.action === "report") {
    const { error } = await admin
      .schema("social")
      .from("post_reactions")
      .upsert(
        {
          post_id: postId,
          viewer_profile_id: viewerId,
          kind: "report",
          reason: input.reason?.trim().slice(0, 200) || null,
        },
        { onConflict: "post_id,viewer_profile_id,kind" },
      );
    if (error) throw new HttpError(503, "social_unavailable", "Could not submit report.");
    return { ok: true, action: "report" };
  }

  if (input.action === "watch_event") {
    const eventType = input.completed
      ? "complete"
      : input.watchMs < 1500
        ? "quick_skip"
        : "watch";
    await recordFeedEventNonFatal(admin, viewerId, postId, eventType, Math.round(input.watchMs));
    return { ok: true, action: "watch_event", eventType };
  }

  throw new HttpError(400, "invalid_action", "Unsupported post interaction action.");
}

export async function recordFeedEventNonFatal(
  admin: SupabaseClient,
  viewerProfileId: string,
  postId: string,
  eventType:
    | "impression"
    | "watch"
    | "complete"
    | "quick_skip"
    | "like"
    | "save_recipe"
    | "comment"
    | "follow"
    | "dm_share"
    | "not_interested",
  watchMs?: number,
): Promise<void> {
  try {
    await admin
      .schema("social")
      .from("feed_events")
      .insert({
        viewer_profile_id: viewerProfileId,
        post_id: postId,
        event_type: eventType,
        ...(typeof watchMs === "number" ? { watch_ms: Math.max(0, watchMs) } : {}),
      });
  } catch {
    // Feed telemetry is non-fatal.
  }
}

export async function listPostComments(
  admin: SupabaseClient,
  viewerProfileId: string,
  postId: string,
  options?: { before?: string },
): Promise<SocialCommentView[]> {
  const { data: postData, error: postErr } = await admin
    .schema("social")
    .from("posts")
    .select("id, author_profile_id, status")
    .eq("id", postId)
    .maybeSingle();
  if (postErr) {
    throw new HttpError(503, "social_unavailable", "Could not load post.");
  }
  const postRow = (postData ?? null) as { id: string; author_profile_id: string; status: string } | null;
  if (!postRow || postRow.status !== "published") {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  if (blockedIds.has(postRow.author_profile_id)) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  let query = admin
    .schema("social")
    .from("comments")
    .select("id, post_id, author_profile_id, body, spectrum_score, status, created_at")
    .eq("post_id", postId)
    .eq("status", "published");
  if (options?.before) {
    query = query.lt("created_at", options.before);
  }
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load comments.");
  }

  const rows = ((data ?? []) as {
    id: string;
    post_id: string;
    author_profile_id: string;
    body: string;
    spectrum_score: number | null;
    created_at: string;
  }[])
    .filter((r) => !blockedIds.has(r.author_profile_id))
    .reverse();

  // Check post author + all commenter profiles in one batched opt-in query.
  const profiles = await hydrateProfiles(
    admin,
    [postRow.author_profile_id, ...rows.map((r) => r.author_profile_id)],
    viewerProfileId,
  );
  if (!profiles.has(postRow.author_profile_id)) {
    throw new HttpError(404, "post_not_found", "Post not found.");
  }

  const out: SocialCommentView[] = [];
  for (const r of rows) {
    const author = profiles.get(r.author_profile_id);
    if (!author) continue;
    out.push({
      id: r.id,
      postId: r.post_id,
      author: {
        publicProfileId: author.publicProfileId,
        handle: author.handle,
        displayName: author.displayName,
        tribe: author.tribe,
      },
      body: r.body,
      spectrumScore: r.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
      createdAt: r.created_at,
    });
  }
  return out;
}

export async function createPostComment(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  postId: string,
  body: string,
): Promise<SocialCommentView> {
  const optInCache = createOptInCache();
  const post = await readPublishedPostRow(admin, postId, ctx.publicProfileId, optInCache);
  const commentId = randomUUID();

  const mod = await moderateAndAuditText(admin, {
    subjectType: "comment",
    subjectId: commentId,
    text: body,
    kind: "comment",
    parentTopic: post.caption,
    userId: ctx.userId,
  });

  const { data, error } = await admin
    .schema("social")
    .from("comments")
    .insert({
      id: commentId,
      post_id: postId,
      author_profile_id: ctx.publicProfileId,
      body: body.trim(),
      spectrum_score: mod.spectrumScore,
      status: "published",
    })
    .select("id, post_id, author_profile_id, body, spectrum_score, created_at")
    .single();

  if (error || !data) {
    throw new HttpError(503, "social_unavailable", "Could not publish comment.");
  }

  await recordFeedEventNonFatal(admin, ctx.publicProfileId, postId, "comment");

  optInCache.users.set(ctx.userId, true);
  const profiles = await hydrateProfiles(admin, [ctx.publicProfileId], ctx.publicProfileId, optInCache);
  const author = profiles.get(ctx.publicProfileId);
  const row = data as {
    id: string;
    post_id: string;
    author_profile_id: string;
    body: string;
    spectrum_score: number | null;
    created_at: string;
  };

  return {
    id: row.id,
    postId: row.post_id,
    author: {
      publicProfileId: author?.publicProfileId ?? ctx.publicProfileId,
      handle: author?.handle ?? ctx.profile?.handle ?? "",
      displayName: author?.displayName ?? ctx.profile?.displayName ?? "",
      tribe: author?.tribe ?? ctx.profile?.tribe ?? "sweet",
    },
    body: row.body,
    spectrumScore: row.spectrum_score ?? mod.spectrumScore,
    createdAt: row.created_at,
  };
}

type MessageDbRow = {
  id: string;
  conversation_id: string;
  sender_profile_id: string;
  body: string;
  shared_post_id: string | null;
  spectrum_score: number | null;
  created_at: string;
};

/**
 * Returns the subset of `sharedPostIds` that still point to a `'published'` post by a visible,
 * non-blocked author. Fails closed to an empty set on read error so withdrawn or hidden posts
 * are never leaked through existing message records.
 */
async function visibleSharedPostIds(
  admin: SupabaseClient,
  sharedPostIds: readonly (string | null | undefined)[],
  blockedIds: ReadonlySet<string>,
  cache?: OptInLookupCache,
): Promise<Set<string>> {
  const uniqueIds = [
    ...new Set(sharedPostIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
  ];
  if (uniqueIds.length === 0) return new Set();

  const batches = await Promise.all(
    chunk(uniqueIds, IN_CHUNK_SIZE).map((batch) =>
      admin
        .schema("social")
        .from("posts")
        .select("id, author_profile_id, status")
        .in("id", batch),
    ),
  );
  for (const res of batches) {
    if (res.error) {
      console.error("social shared post visibility read failed; hiding shared post references", {
        error: res.error.message,
      });
      return new Set();
    }
  }

  const publishedRows = batches
    .flatMap((res) => (res.data ?? []) as { id: string; author_profile_id: string; status: string }[])
    .filter((row) => row.status === "published" && !blockedIds.has(row.author_profile_id));
  if (publishedRows.length === 0) return new Set();

  const visibleAuthors = await loadVisibleProfileIds(
    admin,
    publishedRows.map((row) => row.author_profile_id),
    cache,
  );
  return new Set(
    publishedRows
      .filter((row) => visibleAuthors.has(row.author_profile_id))
      .map((row) => row.id),
  );
}

export async function listConversations(
  admin: SupabaseClient,
  viewerProfileId: string,
): Promise<
  {
    conversationId: string;
    peer: SocialProfilePublic;
    lastMessage: SocialMessageView | null;
    updatedAt: string;
  }[]
> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const { data: myMemberships, error: memErr } = await admin
    .schema("social")
    .from("conversation_members")
    .select("conversation_id")
    .eq("profile_id", viewerProfileId);
  if (memErr) {
    throw new HttpError(503, "social_unavailable", "Could not load conversations.");
  }
  const convIds = ((myMemberships ?? []) as { conversation_id: string }[]).map(
    (m) => m.conversation_id,
  );
  if (convIds.length === 0) return [];

  const convBatches = chunk(convIds, IN_CHUNK_SIZE);
  const [convsBatchResults, membersBatchResults] = await Promise.all([
    Promise.all(
      convBatches.map((batch) =>
        admin
          .schema("social")
          .from("conversations")
          .select("id, updated_at")
          .in("id", batch)
          .order("updated_at", { ascending: false }),
      ),
    ),
    Promise.all(
      convBatches.map((batch) =>
        admin
          .schema("social")
          .from("conversation_members")
          .select("conversation_id, profile_id")
          .in("conversation_id", batch),
      ),
    ),
  ]);

  for (const res of convsBatchResults) {
    if (res.error) {
      throw new HttpError(503, "social_unavailable", "Could not load conversation metadata.");
    }
  }

  const allConvs = convsBatchResults
    .flatMap((res) => (res.data ?? []) as { id: string; updated_at: string }[])
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const peerByConv = new Map<string, string>();
  for (const res of membersBatchResults) {
    for (const m of (res.data ?? []) as { conversation_id: string; profile_id: string }[]) {
      if (m.profile_id !== viewerProfileId) {
        peerByConv.set(m.conversation_id, m.profile_id);
      }
    }
  }

  const candidateConvs = allConvs.filter((conv) => {
    const peerId = peerByConv.get(conv.id);
    return Boolean(peerId && !blockedIds.has(peerId));
  });

  if (candidateConvs.length === 0) return [];

  const allPeerIds = [...new Set(candidateConvs.map((c) => peerByConv.get(c.id)!))];
  const optInCache = createOptInCache();
  const profiles = await hydrateProfiles(
    admin,
    [viewerProfileId, ...allPeerIds],
    viewerProfileId,
    optInCache,
  );

  const visibleConvs = candidateConvs
    .filter((conv) => {
      const peerId = peerByConv.get(conv.id);
      return Boolean(peerId && profiles.has(peerId));
    })
    .slice(0, 50);

  if (visibleConvs.length === 0) return [];

  const latestMsgRows = (
    await Promise.all(
      visibleConvs.map(async (conv) => {
        const { data, error } = await admin
          .schema("social")
          .from("messages")
          .select("id, conversation_id, sender_profile_id, body, shared_post_id, spectrum_score, created_at")
          .eq("conversation_id", conv.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) {
          throw new HttpError(503, "social_unavailable", "Could not load conversation previews.");
        }
        return (data ?? null) as MessageDbRow | null;
      }),
    )
  ).filter((row): row is MessageDbRow => row !== null);

  const liveSharedPostIds = await visibleSharedPostIds(
    admin,
    latestMsgRows.map((row) => row.shared_post_id),
    blockedIds,
    optInCache,
  );

  const lastMsgByConv = new Map<string, SocialMessageView>();
  for (const row of latestMsgRows) {
    const sender = profiles.get(row.sender_profile_id);
    if (!sender) continue;
    lastMsgByConv.set(row.conversation_id, {
      id: row.id,
      conversationId: row.conversation_id,
      senderProfileId: row.sender_profile_id,
      senderHandle: sender.handle,
      senderDisplayName: sender.displayName,
      body: row.body,
      sharedPostId: row.shared_post_id && liveSharedPostIds.has(row.shared_post_id) ? row.shared_post_id : null,
      spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
      createdAt: row.created_at,
    });
  }

  const result: {
    conversationId: string;
    peer: SocialProfilePublic;
    lastMessage: SocialMessageView | null;
    updatedAt: string;
  }[] = [];

  for (const conv of visibleConvs) {
    const peerId = peerByConv.get(conv.id);
    if (!peerId || blockedIds.has(peerId)) continue;
    const peer = profiles.get(peerId);
    if (!peer) continue;
    result.push({
      conversationId: conv.id,
      peer,
      lastMessage: lastMsgByConv.get(conv.id) ?? null,
      updatedAt: conv.updated_at,
    });
  }
  return result;
}

export async function listConversationMessages(
  admin: SupabaseClient,
  viewerProfileId: string,
  conversationId: string,
  options?: { before?: string },
): Promise<SocialMessageView[]> {
  const { data: members, error: memErr } = await admin
    .schema("social")
    .from("conversation_members")
    .select("profile_id")
    .eq("conversation_id", conversationId);
  if (memErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify conversation access.");
  }
  const memberIds = ((members ?? []) as { profile_id: string }[]).map((m) => m.profile_id);
  if (!memberIds.includes(viewerProfileId)) {
    throw new HttpError(404, "conversation_not_found", "Conversation not found.");
  }

  const peerIds = memberIds.filter((id) => id !== viewerProfileId);
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  if (peerIds.some((id) => blockedIds.has(id))) {
    throw new HttpError(403, "blocked", "Messaging is unavailable with this account.");
  }

  if (peerIds.length === 0) {
    throw new HttpError(403, "social_profile_inactive", "Messaging is unavailable with this account.");
  }
  const participantIds = [...new Set([viewerProfileId, ...peerIds])];
  const { data: participantProfiles, error: peerErr } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id, user_id, is_active, is_adult")
    .in("public_profile_id", participantIds);
  if (peerErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify conversation participants.");
  }
  const participantRows = (participantProfiles ?? []) as ProfileVisibilityRow[];
  const peerById = new Map(participantRows.map((p) => [p.public_profile_id, p]));
  for (const peerId of peerIds) {
    const peer = peerById.get(peerId);
    if (!peer || peer.is_active !== true) {
      throw new HttpError(403, "social_profile_inactive", "Messaging is unavailable with this account.");
    }
    if (peer.is_adult !== true) {
      throw new HttpError(403, "adult_required", "Messaging is strictly limited to verified 18+ accounts.");
    }
  }

  const optInCache = createOptInCache();
  const visibleParticipants = await visibleOptedInProfileIds(admin, participantRows, optInCache);
  for (const peerId of peerIds) {
    if (!visibleParticipants.has(peerId)) {
      throw new HttpError(404, "conversation_not_found", "Conversation not found.");
    }
  }

  let msgQuery = admin
    .schema("social")
    .from("messages")
    .select("id, conversation_id, sender_profile_id, body, shared_post_id, spectrum_score, created_at")
    .eq("conversation_id", conversationId);
  if (options?.before) {
    msgQuery = msgQuery.lt("created_at", options.before);
  }
  const { data: msgRows, error: msgErr } = await msgQuery
    .order("created_at", { ascending: false })
    .limit(100);
  if (msgErr) {
    throw new HttpError(503, "social_unavailable", "Could not load messages.");
  }

  await admin
    .schema("social")
    .from("conversation_members")
    .update({ last_read_at: new Date().toISOString() })
    .eq("conversation_id", conversationId)
    .eq("profile_id", viewerProfileId);

  const rows = ([...(msgRows ?? [])] as MessageDbRow[]).reverse();
  const profiles = await hydrateProfiles(
    admin,
    rows.map((r) => r.sender_profile_id),
    viewerProfileId,
    optInCache,
  );
  const liveSharedPostIds = await visibleSharedPostIds(
    admin,
    rows.map((r) => r.shared_post_id),
    blockedIds,
    optInCache,
  );

  const out: SocialMessageView[] = [];
  for (const row of rows) {
    const sender = profiles.get(row.sender_profile_id);
    if (!sender) continue;
    out.push({
      id: row.id,
      conversationId: row.conversation_id,
      senderProfileId: row.sender_profile_id,
      senderHandle: sender.handle,
      senderDisplayName: sender.displayName,
      body: row.body,
      sharedPostId: row.shared_post_id && liveSharedPostIds.has(row.shared_post_id) ? row.shared_post_id : null,
      spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
      createdAt: row.created_at,
    });
  }
  return out;
}

export async function sendDirectMessage(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  input: {
    conversationId?: string;
    recipientProfileId?: string;
    recipientHandle?: string;
    body: string;
    sharedPostId?: string | null;
  },
): Promise<SocialMessageView> {
  const senderId = ctx.publicProfileId;
  const blockedIds = await getMutualBlockedIds(admin, senderId);

  let conversationId = input.conversationId ?? null;
  let recipientId = input.recipientProfileId ?? null;

  if (conversationId) {
    const { data: members } = await admin
      .schema("social")
      .from("conversation_members")
      .select("profile_id")
      .eq("conversation_id", conversationId);
    const memberIds = ((members ?? []) as { profile_id: string }[]).map((m) => m.profile_id);
    if (!memberIds.includes(senderId)) {
      throw new HttpError(404, "conversation_not_found", "Conversation not found.");
    }
    recipientId = memberIds.find((id) => id !== senderId) ?? null;
  } else if (!recipientId && input.recipientHandle) {
    const { data: targetRow } = await admin
      .schema("social")
      .from("profiles")
      .select("public_profile_id")
      .eq("handle", input.recipientHandle.trim().toLowerCase())
      .maybeSingle();
    recipientId = (targetRow as { public_profile_id?: string } | null)?.public_profile_id ?? null;
  }

  if (!recipientId || recipientId === senderId) {
    throw new HttpError(404, "recipient_not_found", "Recipient profile not found.");
  }
  if (blockedIds.has(recipientId)) {
    throw new HttpError(403, "blocked", "Messaging is unavailable with this account.");
  }

  const { data: recipientRow, error: recErr } = await admin
    .schema("social")
    .from("profiles")
    .select("public_profile_id, user_id, is_adult, is_active")
    .eq("public_profile_id", recipientId)
    .maybeSingle();
  if (recErr) {
    throw new HttpError(503, "social_unavailable", "Could not verify recipient.");
  }
  const recipient = recipientRow as ProfileVisibilityRow | null;
  if (!recipient || !recipient.is_active) {
    throw new HttpError(404, "recipient_not_found", "Recipient profile not found.");
  }
  if (!recipient.is_adult) {
    throw new HttpError(403, "adult_required", "Messaging is strictly limited to verified 18+ accounts.");
  }

  const optInCache = createOptInCache();
  const visibleRecipients = await visibleOptedInProfileIds(admin, [recipient], optInCache);
  if (!visibleRecipients.has(recipient.public_profile_id)) {
    throw new HttpError(404, "recipient_not_found", "Recipient profile not found.");
  }

  if (input.sharedPostId) {
    await readPublishedPostRow(admin, input.sharedPostId, senderId, optInCache);
  }

  await assertDmDeliveryAllowed(admin, senderId, recipientId);

  const messageId = randomUUID();
  const mod = await moderateAndAuditText(admin, {
    subjectType: "message",
    subjectId: messageId,
    text: input.body,
    kind: "dm",
    userId: ctx.userId,
  });

  if (!conversationId) {
    const { data: myConvs } = await admin
      .schema("social")
      .from("conversation_members")
      .select("conversation_id")
      .eq("profile_id", senderId);
    const myConvIds = ((myConvs ?? []) as { conversation_id: string }[]).map((c) => c.conversation_id);
    if (myConvIds.length > 0) {
      const { data: shared } = await admin
        .schema("social")
        .from("conversation_members")
        .select("conversation_id")
        .in("conversation_id", myConvIds)
        .eq("profile_id", recipientId)
        .limit(1);
      conversationId = ((shared ?? []) as { conversation_id: string }[])[0]?.conversation_id ?? null;
    }
  }

  if (!conversationId) {
    const newConvId = randomUUID();
    const { error: convErr } = await admin
      .schema("social")
      .from("conversations")
      .insert({ id: newConvId });
    if (convErr) {
      throw new HttpError(503, "social_unavailable", "Could not start conversation.");
    }
    const { error: memInsertErr } = await admin
      .schema("social")
      .from("conversation_members")
      .insert([
        { conversation_id: newConvId, profile_id: senderId },
        { conversation_id: newConvId, profile_id: recipientId },
      ]);
    if (memInsertErr) {
      throw new HttpError(503, "social_unavailable", "Could not register conversation members.");
    }
    conversationId = newConvId;
  }

  const nowIso = new Date().toISOString();
  const { data: msgData, error: msgErr } = await admin
    .schema("social")
    .from("messages")
    .insert({
      id: messageId,
      conversation_id: conversationId,
      sender_profile_id: senderId,
      body: input.body.trim(),
      shared_post_id: input.sharedPostId ?? null,
      spectrum_score: mod.spectrumScore,
    })
    .select("id, conversation_id, sender_profile_id, body, shared_post_id, spectrum_score, created_at")
    .single();
  if (msgErr || !msgData) {
    throw new HttpError(503, "social_unavailable", "Could not send message.");
  }

  await admin
    .schema("social")
    .from("conversations")
    .update({ updated_at: nowIso })
    .eq("id", conversationId);
  await admin
    .schema("social")
    .from("conversation_members")
    .update({ last_read_at: nowIso })
    .eq("conversation_id", conversationId)
    .eq("profile_id", senderId);

  if (input.sharedPostId) {
    await recordFeedEventNonFatal(admin, senderId, input.sharedPostId, "dm_share");
  }

  optInCache.users.set(ctx.userId, true);
  const profiles = await hydrateProfiles(admin, [senderId], senderId, optInCache);
  const sender = profiles.get(senderId);
  const row = msgData as {
    id: string;
    conversation_id: string;
    sender_profile_id: string;
    body: string;
    shared_post_id: string | null;
    spectrum_score: number | null;
    created_at: string;
  };

  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderProfileId: row.sender_profile_id,
    senderHandle: sender?.handle ?? ctx.profile?.handle ?? "",
    senderDisplayName: sender?.displayName ?? ctx.profile?.displayName ?? "",
    body: row.body,
    sharedPostId: row.shared_post_id,
    spectrumScore: row.spectrum_score ?? mod.spectrumScore,
    createdAt: row.created_at,
  };
}

export async function listCircles(
  admin: SupabaseClient,
  viewerProfileId: string,
): Promise<SocialCircle[]> {
  const [circlesRes, membersRes] = await Promise.all([
    admin
      .schema("social")
      .from("circles")
      .select("id, slug, name, tribe, city, description")
      .order("name", { ascending: true }),
    admin
      .schema("social")
      .from("circle_members")
      .select("circle_id, public_profile_id"),
  ]);
  if (circlesRes.error) {
    throw new HttpError(503, "social_unavailable", "Could not load circles.");
  }

  const memberRows = membersRes.error
    ? []
    : ((membersRes.data ?? []) as { circle_id: string; public_profile_id: string }[]);
  const visibleMembers = await loadVisibleProfileIds(
    admin,
    memberRows.map((row) => row.public_profile_id),
  );

  const counts = new Map<string, number>();
  const joined = new Set<string>();
  for (const row of memberRows) {
    if (visibleMembers.has(row.public_profile_id)) {
      counts.set(row.circle_id, (counts.get(row.circle_id) ?? 0) + 1);
    }
    if (row.public_profile_id === viewerProfileId) joined.add(row.circle_id);
  }

  return ((circlesRes.data ?? []) as CircleRow[]).map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    tribe: c.tribe,
    city: c.city,
    description: c.description,
    memberCount: counts.get(c.id) ?? 0,
    joined: joined.has(c.id),
  }));
}

export async function toggleCircleMembership(
  admin: SupabaseClient,
  viewerProfileId: string,
  circleKey: string,
  join: boolean,
): Promise<SocialCircle> {
  const { data: circlesData, error } = await admin
    .schema("social")
    .from("circles")
    .select("id, slug, name, tribe, city, description");
  if (error) {
    throw new HttpError(503, "social_unavailable", "Could not load circle.");
  }
  const needle = circleKey.trim().toLowerCase();
  const circle = ((circlesData ?? []) as CircleRow[]).find(
    (c) => c.id.toLowerCase() === needle || c.slug.toLowerCase() === needle,
  );
  if (!circle) {
    throw new HttpError(404, "circle_not_found", "Circle not found.");
  }

  if (join) {
    const { error: joinErr } = await admin
      .schema("social")
      .from("circle_members")
      .upsert(
        { circle_id: circle.id, public_profile_id: viewerProfileId },
        { onConflict: "circle_id,public_profile_id" },
      );
    if (joinErr) throw new HttpError(503, "social_unavailable", "Could not join circle.");
  } else {
    const { error: leaveErr } = await admin
      .schema("social")
      .from("circle_members")
      .delete()
      .eq("circle_id", circle.id)
      .eq("public_profile_id", viewerProfileId);
    if (leaveErr) throw new HttpError(503, "social_unavailable", "Could not leave circle.");
  }

  const all = await listCircles(admin, viewerProfileId);
  return (
    all.find((c) => c.id === circle.id) ?? {
      ...circle,
      memberCount: join ? 1 : 0,
      joined: join,
    }
  );
}
