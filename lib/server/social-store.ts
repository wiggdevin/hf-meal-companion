import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbFood, type DbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { uuidV5 } from "@/lib/foods/uuid5";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { parseRulesToken, sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import { evaluatePolicy } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { reasonFragment } from "@/lib/policy/reason-words";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { macroKcal } from "@/lib/scaling";
import { isoDateIn } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { readAvoidList } from "@/lib/server/avoid-list";
import { candidateFoods, type AdmittedFact } from "@/lib/server/candidate-foods";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { fetchAllChunked, fetchAllRows, fetchByKeyChunks } from "@/lib/server/paged-read";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { readRulesToken } from "@/lib/server/rules-clock";
import type { AdultSocialContext } from "@/lib/server/social-auth";
import { assertDmDeliveryAllowed } from "@/lib/server/social-moderation-07b";
import { readSwapFoods, type SwapFood } from "@/lib/server/swap-evidence";
import { readWeightSharingAllowed } from "@/lib/server/target-eligibility";
import { universeFoodRefs } from "@/lib/server/universe-refs";
import type { AdaptMacros } from "@/lib/social/adapt-types";
import {
  JadasQualityGateError, ModerationUnavailableError, moderateSocialMedia, moderateSocialText, type ModerateMediaImage,
} from "@/lib/social/moderation";
import { decodeCursor, encodeCursor, rankSocialFeed, type CandidatePost } from "@/lib/social/ranker";
import {
  JADAS_SPECTRUM_PASS_THRESHOLD, type FlexChip, type ModerationResult, type ModerationTextKind, type PostKind,
  type SocialCircle, type SocialCommentView, type SocialMessageView, type SocialPostView, type SocialProfilePublic, type Tribe,
} from "@/lib/social/types";

export const SOCIAL_MEDIA_BUCKET = "social-media";
export const SIGNED_URL_TTL_SEC = 300;
const POLICY_VERSION = "jadas-1";
const MAX_MODERATION_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_FEED_CANDIDATE_SCAN = 2000;
export const MAX_RECIPE_INGREDIENT_GRAMS = 5000;
const SOCIAL_RECIPE_CLONE_NAMESPACE = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const POST_COLS = "id, author_profile_id, kind, caption, media_path, poster_path, mime_type, duration_sec, tribe, city, tags, recipe_payload, meal_cost_cents, status, spectrum_score, created_at";
const PROFILE_COLS = "public_profile_id, user_id, handle, display_name, bio, avatar_path, tribe, city, is_adult, is_active";
const VIS_COLS = "public_profile_id, user_id, is_adult, is_active";
const MSG_COLS = "id, conversation_id, sender_profile_id, body, shared_post_id, spectrum_score, created_at";
const CIRCLE_COLS = "id, slug, name, tribe, city, description";
const WITHDRAWABLE_STATUSES = ["published", "pending_review"] as const;

export type RecipeIngredientInput = { name: string; grams?: number | null };
export type RecipePayload = {
  title: string; kcal?: number | null; proteinG?: number | null; carbsG?: number | null; fatG?: number | null;
  ingredients?: RecipeIngredientInput[]; steps?: string[];
};
export type SocialPostDbRow = {
  id: string; author_profile_id: string; kind: PostKind; caption: string; media_path: string | null; poster_path: string | null;
  mime_type: string | null; duration_sec: number | null; tribe: Tribe; city: string | null; tags: string[] | null;
  recipe_payload: RecipePayload | null; meal_cost_cents: number | null;
  status: "pending_review" | "published" | "rejected" | "removed"; spectrum_score: number | null; created_at: string;
};
type ProfileRow = {
  public_profile_id: string; user_id: string; handle: string; display_name: string; bio: string;
  avatar_path: string | null; tribe: Tribe; city: string | null; is_adult: boolean; is_active: boolean;
};
type ProfileVisibilityRow = { public_profile_id: string; user_id: string; is_adult: boolean; is_active: boolean };
type BadgeRow = { public_profile_id: string; metric: FlexChip["metric"]; label: string; display_value: string; window_label: string; as_of: string };
type CircleRow = { id: string; slug: string; name: string; tribe: Tribe | null; city: string | null; description: string };
type MessageDbRow = { id: string; conversation_id: string; sender_profile_id: string; body: string; shared_post_id: string | null; spectrum_score: number | null; created_at: string };
type PostCounts = Pick<SocialPostView, "likeCount" | "commentCount" | "saveCount" | "viewerLiked" | "viewerSaved">;
export type ModerationAuditInput = {
  subjectType: "profile" | "post" | "media" | "comment" | "message"; subjectId: string;
  spectrumScore: number | null; passed: boolean; domainOk: boolean; visualOk: boolean; reasonCodes: readonly string[];
};
export type OptInLookupCache = { users: Map<string, boolean>; failed: boolean };
export type FeedQuery = { filter?: "for_you" | "following" | "sweet" | "salty"; city?: string; circle?: string; tag?: string; cursor?: string; limit?: number };
export type CreatePostInput = {
  kind: PostKind; caption: string; mediaPath?: string | null; posterPath?: string | null; mimeType?: string | null;
  durationSec?: number | null; previewFramesBase64?: string[]; tribe: Tribe; city?: string | null;
  tags?: string[]; recipePayload?: RecipePayload | null; mealCostCents?: number | null;
};
export type PublishedPostCreator = { handle: string; displayName: string };
export type PostInteractionInput =
  | { action: "like" | "unlike" | "save_recipe" | "follow" | "unfollow" | "not_interested" | "block" }
  | { action: "report"; reason?: string }
  | { action: "watch_event"; watchMs: number; completed?: boolean };
export type ValidPer100g = { protein: number; carbs: number; fat: number; kcal: number };
export type ViewerAdmission = {
  token: RulesToken | null; policy: Awaited<ReturnType<typeof readPolicyProfile>>; families: Set<string>;
  flags: PolicyPreferenceFlag[]; admittedFacts: AdmittedFact[]; admittedUniverseSet: Set<string>;
  swapFacts: AdmittedFact[]; swapRefFoods: Map<string, SwapFood>;
};
export type ResolvedRecipeItem = { seq: number; grams: number; foodRefId: string; catalogRevisionId: number | null };
export type UniverseItemLookup = { seq: number; grams: number; universeId: string; name: string };
export type RecipePersistResult =
  | { outcome: "existing" | "created"; recipeId: string; revisionId: string; name: string; ingredientCount: number; nutrition: AdaptMacros }
  | { outcome: "conflict"; reason: "deleted" | "mismatch" }
  | { outcome: "unavailable"; message: string };
export type AdmittedIngredientMatch =
  | { ok: true; per100g: ValidPer100g; foodRefId: string | null; catalogRevisionId: number | null; universeId: string | null; dbId: string | null; name: string }
  | { ok: false; code: "avoid" | "policy" | "ambiguous" | "missing_nutrition" | "unverified"; reason: string };

export const round2 = (v: number): number => Math.round(v * 100) / 100;
export const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;
const soc = (admin: SupabaseClient, table: string) => admin.schema("social").from(table);
const fail503 = (msg: string) => new HttpError(503, "social_unavailable", msg);
const fail404 = (code: string, msg: string) => new HttpError(404, code, msg);
const errCodeOf = (err: unknown): string | undefined => (err as { code?: string } | null)?.code;
const runPaged = async <T>(fn: () => Promise<T>, msg: string): Promise<T> => { try { return await fn(); } catch { throw fail503(msg); } };
const authorShell = (r: ProfileRow): SocialProfilePublic => ({
  publicProfileId: r.public_profile_id, handle: r.handle, displayName: r.display_name, bio: r.bio ?? "",
  tribe: r.tribe, city: r.city ?? null, followerCount: 0, followingCount: 0, badges: [],
});

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

export function normalizeSocialTags(rawTags: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags ?? []) {
    const clean = raw.trim().toLowerCase().replace(/^#+/, "");
    if (!clean || clean.length > 32 || seen.has(clean)) continue;
    seen.add(clean); out.push(clean);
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

export async function signSocialMediaUrl(admin: SupabaseClient, path: string | null | undefined, allowed: boolean): Promise<string | null> {
  if (!allowed || !path) return null;
  const { data, error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SEC);
  return error || !data?.signedUrl ? null : data.signedUrl;
}

async function verifyMediaExistsInBucket(admin: SupabaseClient, path: string): Promise<void> {
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash) : "";
  const fileName = slash >= 0 ? path.slice(slash + 1) : path;
  const { data, error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).list(folder, { search: fileName, limit: 20 });
  if (error) throw new HttpError(503, "storage_unavailable", "Could not verify uploaded media.");
  if (!(data ?? []).some((item: { name?: string }) => item.name === fileName)) {
    throw new HttpError(400, "media_not_found", "Uploaded media was not found in storage.");
  }
}

export async function removeQuarantinedMedia(admin: SupabaseClient, paths: readonly (string | null | undefined)[]): Promise<void> {
  const clean = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  if (clean.length) try { await admin.storage.from(SOCIAL_MEDIA_BUCKET).remove(clean); } catch { /* Best-effort cleanup. */ }
}

function parseBase64Frame(raw: string, fallbackMime: string | null | undefined): ModerateMediaImage | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(trimmed);
  if (match) return { mimeType: match[1].toLowerCase(), dataBase64: match[2].replace(/\s+/g, "") };
  return { mimeType: fallbackMime?.startsWith("image/") ? fallbackMime : "image/jpeg", dataBase64: trimmed.replace(/\s+/g, "") };
}

async function readBlobBounded(blob: Blob, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpError(413, "file_too_large", "Uploaded image exceeds the moderation size limit.");
  if (blob.size > maxBytes) throw tooLarge();
  if (typeof blob.stream === "function") {
    const reader = blob.stream().getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { await reader.cancel().catch(() => {}); throw tooLarge(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
    return merged;
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.byteLength > maxBytes) throw tooLarge();
  return buf;
}

async function downloadImageAsModerationFrame(admin: SupabaseClient, path: string, mimeType: string): Promise<ModerateMediaImage | null> {
  const { data, error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).download(path);
  if (error || !data) return null;
  const bytes = await readBlobBounded(data as Blob, MAX_MODERATION_IMAGE_BYTES);
  if (bytes.byteLength === 0) return null;
  return { mimeType: (data as Blob).type?.startsWith("image/") ? (data as Blob).type : mimeType, dataBase64: Buffer.from(bytes).toString("base64") };
}

export async function recordModerationAudit(admin: SupabaseClient, entry: ModerationAuditInput): Promise<void> {
  const score = typeof entry.spectrumScore === "number" && Number.isFinite(entry.spectrumScore)
    ? Math.max(0, Math.min(100, Math.round(entry.spectrumScore))) : null;
  const { error } = await soc(admin, "moderation_audit").insert({
    subject_type: entry.subjectType, subject_id: entry.subjectId, spectrum_score: score,
    passed: entry.passed, domain_ok: entry.domainOk, visual_ok: entry.visualOk,
    reason_codes: [...entry.reasonCodes], policy_version: POLICY_VERSION,
  });
  if (error) throw new HttpError(503, "moderation_unavailable", "Could not persist moderation audit log.");
}

async function safeUnavailableAudit(admin: SupabaseClient, subjectType: ModerationAuditInput["subjectType"], subjectId: string): Promise<void> {
  try {
    await recordModerationAudit(admin, {
      subjectType, subjectId, spectrumScore: null, passed: false, domainOk: false, visualOk: false, reasonCodes: ["moderation_unavailable"],
    });
  } catch { /* Preserve 503 ModerationUnavailableError for the caller. */ }
}

async function runAuditedModeration(
  admin: SupabaseClient,
  subjectType: ModerationAuditInput["subjectType"],
  subjectId: string,
  run: () => Promise<ModerationResult>,
): Promise<ModerationResult> {
  let result: ModerationResult;
  try { result = await run(); } catch (err) {
    if (err instanceof ModerationUnavailableError) await safeUnavailableAudit(admin, subjectType, subjectId);
    throw err;
  }
  await recordModerationAudit(admin, {
    subjectType, subjectId, spectrumScore: result.spectrumScore, passed: result.passed,
    domainOk: result.domainOk, visualOk: result.visualOk, reasonCodes: result.reasonCodes,
  });
  if (!result.passed || result.spectrumScore < JADAS_SPECTRUM_PASS_THRESHOLD) {
    throw new JadasQualityGateError(result.spectrumScore, result.reasonCodes);
  }
  return result;
}

export function moderateAndAuditText(
  admin: SupabaseClient,
  args: { subjectType: ModerationAuditInput["subjectType"]; subjectId: string; text: string; kind: ModerationTextKind; parentTopic?: string; userId: string },
  moderateTextFn: typeof moderateSocialText = moderateSocialText,
): Promise<ModerationResult> {
  return runAuditedModeration(admin, args.subjectType, args.subjectId, () =>
    moderateTextFn({ text: args.text, kind: args.kind, parentTopic: args.parentTopic, isAdultUser: true, userId: args.userId }),
  );
}

export async function getMutualBlockedIds(admin: SupabaseClient, myProfileId: string): Promise<Set<string>> {
  const rows = await runPaged(() => fetchAllRows<{ blocker_profile_id: string; blocked_profile_id: string }>((from, to) =>
    soc(admin, "blocks").select("blocker_profile_id, blocked_profile_id")
      .or(`blocker_profile_id.eq.${myProfileId},blocked_profile_id.eq.${myProfileId}`)
      .order("blocker_profile_id").order("blocked_profile_id").range(from, to),
  ), "Could not load block list.");
  const blocked = new Set<string>();
  for (const r of rows) {
    if (r.blocker_profile_id && r.blocker_profile_id !== myProfileId) blocked.add(r.blocker_profile_id);
    if (r.blocked_profile_id && r.blocked_profile_id !== myProfileId) blocked.add(r.blocked_profile_id);
  }
  return blocked;
}

export async function getViewerFollowedIds(admin: SupabaseClient, viewerProfileId: string): Promise<Set<string>> {
  const rows = await runPaged(() => fetchAllRows<{ following_profile_id: string }>((from, to) =>
    soc(admin, "follows").select("following_profile_id").eq("follower_profile_id", viewerProfileId).order("following_profile_id").range(from, to),
  ), "Could not load follow state.");
  return new Set(rows.map((r) => r.following_profile_id));
}

export function createOptInCache(seedOptedInUserIds?: readonly string[]): OptInLookupCache {
  const users = new Map<string, boolean>();
  for (const uid of seedOptedInUserIds ?? []) if (uid) users.set(uid, true);
  return { users, failed: false };
}

async function readSocialOptedInUsers(admin: SupabaseClient, userIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return new Set();
  const rows = await fetchByKeyChunks<string, { user_id: string; social_opted_in: boolean }>(ids, (batch) =>
    admin.from("social_accounts").select("user_id, social_opted_in").in("user_id", batch),
  );
  return new Set(rows.filter((r) => r.social_opted_in === true && typeof r.user_id === "string").map((r) => r.user_id));
}

async function visibleOptedInProfileIds(admin: SupabaseClient, profiles: readonly ProfileVisibilityRow[], cache?: OptInLookupCache): Promise<Set<string>> {
  const eligible = profiles.filter((r) => r.is_active === true && r.is_adult === true && Boolean(r.user_id));
  if (!eligible.length) return new Set();
  const missing = [...new Set(eligible.map((r) => r.user_id).filter((uid) => !cache || !cache.users.has(uid)))];
  let fresh = new Set<string>();
  if (missing.length && !cache?.failed) {
    try {
      fresh = await readSocialOptedInUsers(admin, missing);
      if (cache) for (const uid of missing) cache.users.set(uid, fresh.has(uid));
    } catch (error) {
      if (cache) cache.failed = true;
      console.error("social opt-in check failed; hiding unverified content", { error: error instanceof Error ? error.message : "unknown" });
    }
  }
  return new Set(eligible.filter((r) => (cache ? cache.users.get(r.user_id) === true : fresh.has(r.user_id))).map((r) => r.public_profile_id));
}

async function fetchProfileVisibilityRows(admin: SupabaseClient, profileIds: readonly string[]): Promise<ProfileVisibilityRow[] | null> {
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (!ids.length) return [];
  try {
    return await fetchByKeyChunks<string, ProfileVisibilityRow>(ids, (batch) => soc(admin, "profiles").select(VIS_COLS).in("public_profile_id", batch));
  } catch (error) {
    console.error("social profile visibility read failed; hiding content", { error: error instanceof Error ? error.message : "unknown" });
    return null;
  }
}

async function loadVisibleProfileIds(admin: SupabaseClient, profileIds: readonly string[], cache?: OptInLookupCache): Promise<Set<string>> {
  const rows = await fetchProfileVisibilityRows(admin, profileIds);
  return rows ? visibleOptedInProfileIds(admin, rows, cache) : new Set();
}

export async function resolveVisibleProfileIdsStrict(admin: SupabaseClient, profileIds: readonly string[], cache?: OptInLookupCache): Promise<Set<string>> {
  const rows = await fetchProfileVisibilityRows(admin, profileIds);
  if (rows === null) throw fail503("Could not verify community visibility.");
  const lookupCache = cache ?? createOptInCache();
  const visible = await visibleOptedInProfileIds(admin, rows, lookupCache);
  if (lookupCache.failed) throw fail503("Could not verify community visibility.");
  return visible;
}

async function weightSharingProfiles(admin: SupabaseClient, profiles: readonly ProfileRow[], badges: readonly BadgeRow[]): Promise<Set<string>> {
  const withWeight = new Set(badges.filter((b) => b.metric === "weight_milestone").map((b) => b.public_profile_id));
  const owners = profiles.filter((r) => withWeight.has(r.public_profile_id));
  if (!owners.length) return new Set();
  try {
    const allowed = await readWeightSharingAllowed(admin, owners.map((r) => r.user_id), isoDateIn("Etc/GMT+12"));
    return new Set(owners.filter((r) => allowed.has(r.user_id)).map((r) => r.public_profile_id));
  } catch (error) {
    console.error("weight badge check failed; hidden", { error: error instanceof Error ? error.message : "unknown" });
    return new Set();
  }
}

function tallyEngagement(
  reactions: readonly { post_id: string; viewer_profile_id: string; kind: string }[],
  comments: readonly { post_id: string; author_profile_id?: string }[],
  viewerProfileId: string,
  visibleIds: ReadonlySet<string> | null,
) {
  const likes = new Map<string, number>();
  const saves = new Map<string, number>();
  const coms = new Map<string, number>();
  const viewerLiked = new Set<string>();
  const viewerSaved = new Set<string>();
  for (const r of reactions) {
    if (visibleIds && !visibleIds.has(r.viewer_profile_id)) continue;
    if (r.kind === "like") {
      likes.set(r.post_id, (likes.get(r.post_id) ?? 0) + 1);
      if (r.viewer_profile_id === viewerProfileId) viewerLiked.add(r.post_id);
    } else if (r.kind === "save_recipe") {
      saves.set(r.post_id, (saves.get(r.post_id) ?? 0) + 1);
      if (r.viewer_profile_id === viewerProfileId) viewerSaved.add(r.post_id);
    }
  }
  for (const c of comments) {
    if (!visibleIds || !c.author_profile_id || visibleIds.has(c.author_profile_id)) coms.set(c.post_id, (coms.get(c.post_id) ?? 0) + 1);
  }
  return { likes, saves, coms, viewerLiked, viewerSaved };
}

async function fetchPostEngagement(admin: SupabaseClient, postIds: readonly string[]) {
  if (!postIds.length) return { reactions: [], comments: [] };
  const [reactions, comments] = await Promise.all([
    runPaged(() => fetchAllChunked<string, { post_id: string; viewer_profile_id: string; kind: string }>(postIds, (batch, from, to) =>
      soc(admin, "post_reactions").select("post_id, viewer_profile_id, kind").in("post_id", batch).order("post_id").order("viewer_profile_id").order("kind").range(from, to),
    ), "Could not load post reactions."),
    runPaged(() => fetchAllChunked<string, { post_id: string; author_profile_id?: string }>(postIds, (batch, from, to) =>
      soc(admin, "comments").select("post_id, author_profile_id").in("post_id", batch).eq("status", "published").order("id").range(from, to),
    ), "Could not load post comments."),
  ]);
  return { reactions, comments };
}

async function hydrateProfilesCore(
  admin: SupabaseClient,
  profileIds: readonly string[],
  viewerProfileId?: string | null,
  options?: { cache?: OptInLookupCache; extraVisibilityProfileIds?: readonly string[]; preloadedProfileRows?: readonly ProfileRow[] },
): Promise<{ profiles: Map<string, SocialProfilePublic>; visibleIds: Set<string> }> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  const extraIds = [...new Set((options?.extraVisibilityProfileIds ?? []).filter(Boolean))];
  const map = new Map<string, SocialProfilePublic>();
  if (!uniqueIds.length && !extraIds.length) return { profiles: map, visibleIds: new Set() };

  const preloaded = new Map((options?.preloadedProfileRows ?? []).map((r) => [r.public_profile_id, r]));
  const missingIds = uniqueIds.filter((id) => !preloaded.has(id));
  const [fetchedProfiles, badgeRows, followerRows, followingRows] = await Promise.all([
    missingIds.length ? runPaged(() => fetchByKeyChunks<string, ProfileRow>(missingIds, (b) => soc(admin, "profiles").select(PROFILE_COLS).in("public_profile_id", b)), "Could not load social profiles.") : Promise.resolve([]),
    uniqueIds.length ? runPaged(() => fetchAllChunked<string, BadgeRow>(uniqueIds, (b, f, t) => soc(admin, "profile_badges").select("public_profile_id, metric, label, display_value, window_label, as_of").in("public_profile_id", b).order("public_profile_id").order("metric").range(f, t)), "Could not load profile badges.") : Promise.resolve([]),
    uniqueIds.length ? runPaged(() => fetchAllChunked<string, { follower_profile_id: string; following_profile_id: string }>(uniqueIds, (b, f, t) => soc(admin, "follows").select("follower_profile_id, following_profile_id").in("following_profile_id", b).order("follower_profile_id").order("following_profile_id").range(f, t)), "Could not load follower counts.") : Promise.resolve([]),
    uniqueIds.length ? runPaged(() => fetchAllChunked<string, { follower_profile_id: string; following_profile_id: string }>(uniqueIds, (b, f, t) => soc(admin, "follows").select("follower_profile_id, following_profile_id").in("follower_profile_id", b).order("follower_profile_id").order("following_profile_id").range(f, t)), "Could not load following counts.") : Promise.resolve([]),
  ]);

  const profileRows = [...uniqueIds.map((id) => preloaded.get(id)).filter((r): r is ProfileRow => Boolean(r)), ...fetchedProfiles];
  const loadedIds = new Set(profileRows.map((r) => r.public_profile_id));
  const unseenIds = new Set([...extraIds, ...followerRows.map((r) => r.follower_profile_id), ...followingRows.map((r) => r.following_profile_id)].filter((id) => id && !loadedIds.has(id)));
  const extraVis = unseenIds.size ? await fetchProfileVisibilityRows(admin, [...unseenIds]) : [];
  if (extraVis === null) throw fail503("Could not verify community visibility.");
  const visibleIds = await visibleOptedInProfileIds(admin, [...profileRows, ...extraVis], options?.cache);

  const visibleRows = profileRows.filter((r) => visibleIds.has(r.public_profile_id));
  const weightAllowed = await weightSharingProfiles(admin, visibleRows, badgeRows);
  const badgesByProfile = new Map<string, FlexChip[]>();
  for (const r of badgeRows) {
    if (!visibleIds.has(r.public_profile_id) || (r.metric === "weight_milestone" && !weightAllowed.has(r.public_profile_id))) continue;
    const list = badgesByProfile.get(r.public_profile_id) ?? [];
    list.push({ metric: r.metric, label: r.label, displayValue: r.display_value, windowLabel: r.window_label, asOf: r.as_of });
    badgesByProfile.set(r.public_profile_id, list);
  }
  const followerCounts = new Map<string, number>();
  const viewerFollows = new Set<string>();
  for (const r of followerRows) {
    if (!visibleIds.has(r.follower_profile_id)) continue;
    followerCounts.set(r.following_profile_id, (followerCounts.get(r.following_profile_id) ?? 0) + 1);
    if (viewerProfileId && r.follower_profile_id === viewerProfileId) viewerFollows.add(r.following_profile_id);
  }
  const followingCounts = new Map<string, number>();
  for (const r of followingRows) {
    if (!r.following_profile_id || visibleIds.has(r.following_profile_id)) followingCounts.set(r.follower_profile_id, (followingCounts.get(r.follower_profile_id) ?? 0) + 1);
  }
  for (const r of visibleRows) {
    map.set(r.public_profile_id, {
      ...authorShell(r), followerCount: followerCounts.get(r.public_profile_id) ?? 0, followingCount: followingCounts.get(r.public_profile_id) ?? 0,
      ...(viewerProfileId ? { isFollowing: viewerFollows.has(r.public_profile_id) } : {}), badges: badgesByProfile.get(r.public_profile_id) ?? [],
    });
  }
  return { profiles: map, visibleIds };
}

export async function hydrateProfiles(admin: SupabaseClient, profileIds: readonly string[], viewerProfileId?: string | null, cache?: OptInLookupCache): Promise<Map<string, SocialProfilePublic>> {
  return (await hydrateProfilesCore(admin, profileIds, viewerProfileId, { cache })).profiles;
}

const buildPostShell = (row: SocialPostDbRow, author: SocialProfilePublic, counts: PostCounts): SocialPostView => ({
  id: row.id, author, kind: row.kind, caption: row.caption, mediaUrl: null, posterUrl: null,
  mimeType: row.mime_type, durationSec: row.duration_sec, tribe: row.tribe, city: row.city,
  tags: Array.isArray(row.tags) ? row.tags : [], recipePayload: row.recipe_payload ?? null,
  mealCostCents: row.meal_cost_cents, spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
  ...counts, createdAt: row.created_at,
});

async function attachSignedUrls(admin: SupabaseClient, posts: SocialPostView[], rowById: ReadonlyMap<string, SocialPostDbRow>): Promise<SocialPostView[]> {
  return mapWithConcurrency(posts, 8, async (post) => {
    const row = rowById.get(post.id);
    if (!row || row.status !== "published") return post;
    const [mediaUrl, posterUrl] = await Promise.all([signSocialMediaUrl(admin, row.media_path, true), signSocialMediaUrl(admin, row.poster_path, true)]);
    return { ...post, mediaUrl, posterUrl };
  });
}

async function hydratePosts(
  admin: SupabaseClient,
  rows: readonly SocialPostDbRow[],
  viewerProfileId: string,
  options: { signMedia: boolean; cache?: OptInLookupCache; prehydratedProfiles?: Map<string, SocialProfilePublic> },
): Promise<SocialPostView[]> {
  if (!rows.length) return [];
  const authorIds = [...new Set(rows.map((r) => r.author_profile_id).filter(Boolean))];
  const { reactions, comments } = await fetchPostEngagement(admin, rows.map((r) => r.id));
  const extraIds = [...reactions.map((r) => r.viewer_profile_id), ...comments.map((c) => c.author_profile_id ?? "")].filter(Boolean);
  const missingAuthors = options.prehydratedProfiles ? authorIds.filter((id) => !options.prehydratedProfiles!.has(id)) : authorIds;
  let profiles: Map<string, SocialProfilePublic>;
  let visibleIds: Set<string>;
  if (!missingAuthors.length && options.prehydratedProfiles) {
    profiles = options.prehydratedProfiles;
    const preIds = new Set(profiles.keys());
    const extraNeeded = extraIds.filter((id) => !preIds.has(id));
    visibleIds = new Set([...preIds, ...(extraNeeded.length ? await resolveVisibleProfileIdsStrict(admin, extraNeeded, options.cache) : [])]);
  } else {
    ({ profiles, visibleIds } = await hydrateProfilesCore(admin, authorIds, viewerProfileId, { cache: options.cache, extraVisibilityProfileIds: extraIds }));
  }
  const c = tallyEngagement(reactions, comments, viewerProfileId, visibleIds);
  const views = rows.flatMap((row) => {
    const author = row.status === "published" ? profiles.get(row.author_profile_id) : undefined;
    return author ? [buildPostShell(row, author, {
      likeCount: c.likes.get(row.id) ?? 0, commentCount: c.coms.get(row.id) ?? 0, saveCount: c.saves.get(row.id) ?? 0,
      viewerLiked: c.viewerLiked.has(row.id), viewerSaved: c.viewerSaved.has(row.id),
    })] : [];
  });
  return options.signMedia ? attachSignedUrls(admin, views, new Map(rows.map((r) => [r.id, r]))) : views;
}

async function fetchPublishedFeedCandidateRows(admin: SupabaseClient, targetCount: number, asOfIso: string | null): Promise<SocialPostDbRow[]> {
  const out: SocialPostDbRow[] = [];
  const pageSize = Math.min(1000, targetCount);
  for (let offset = 0; offset < targetCount; offset += pageSize) {
    const to = Math.min(targetCount - 1, offset + pageSize - 1);
    let q = soc(admin, "posts").select(POST_COLS).eq("status", "published");
    if (asOfIso) q = q.lte("created_at", asOfIso);
    const { data, error } = await q.order("created_at", { ascending: false }).range(offset, to);
    if (error) throw fail503("Could not load social feed.");
    const rows = (data ?? []) as SocialPostDbRow[];
    out.push(...rows);
    if (rows.length < to - offset + 1) break;
  }
  return out;
}

function matchesCircle(row: SocialPostDbRow, circle: CircleRow, memberIds: ReadonlySet<string>): boolean {
  if (memberIds.has(row.author_profile_id) || (circle.tribe && row.tribe === circle.tribe)) return true;
  if (circle.slug === "under-8-meals") return typeof row.meal_cost_cents === "number" && row.meal_cost_cents <= 800;
  if (circle.slug === "fitness-routines") return row.kind === "routine" || (row.tags ?? []).some((t) => /fitness|workout|routine/.test(t));
  if (circle.slug === "high-protein-recipes") return row.kind === "recipe" && ((row.recipe_payload?.proteinG ?? 0) >= 25 || (row.tags ?? []).some((t) => /protein/.test(t)));
  return Boolean(circle.city);
}

export async function listFeedPosts(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string; profile: SocialProfilePublic },
  query: FeedQuery,
): Promise<{ items: SocialPostView[]; nextCursor: string | null; totalEligible: number }> {
  const viewerId = ctx.publicProfileId;
  const limit = Math.max(1, Math.min(50, query.limit ?? 20));
  const decoded = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !decoded) throw new HttpError(400, "invalid_cursor", "Invalid feed cursor.");
  const snapshotNowMs = decoded ? Date.parse(decoded.asOf) : Date.now();
  const asOfIso = decoded?.asOf ?? null;
  const beforeId = decoded?.beforeId ?? null;
  const asOfMs = asOfIso ? Date.parse(asOfIso) : null;

  const [blockedIds, followedIds, viewerCircles, hiddenRows, viewerLikeRows, allCircles, rawWindow] = await Promise.all([
    getMutualBlockedIds(admin, viewerId),
    getViewerFollowedIds(admin, viewerId),
    runPaged(() => fetchAllRows<{ circle_id: string }>((f, t) => soc(admin, "circle_members").select("circle_id").eq("public_profile_id", viewerId).order("circle_id").range(f, t)), "Could not load circle memberships."),
    runPaged(() => fetchAllRows<{ post_id: string }>((f, t) => soc(admin, "post_reactions").select("post_id").eq("viewer_profile_id", viewerId).in("kind", ["not_interested", "report"]).order("post_id").order("kind").range(f, t)), "Could not load hidden posts."),
    runPaged(() => fetchAllRows<{ post_id: string }>((f, t) => soc(admin, "post_reactions").select("post_id").eq("viewer_profile_id", viewerId).in("kind", ["like", "save_recipe"]).order("post_id").order("kind").range(f, t)), "Could not load viewer reactions."),
    runPaged(() => fetchAllRows<CircleRow>((f, t) => soc(admin, "circles").select(CIRCLE_COLS).order("id").range(f, t)), "Could not load circles."),
    fetchPublishedFeedCandidateRows(admin, MAX_FEED_CANDIDATE_SCAN, asOfIso),
  ]);

  const hasMoreUnscanned = rawWindow.length >= MAX_FEED_CANDIDATE_SCAN;
  const oldestScanned = rawWindow.at(-1) ?? null;
  const circleById = new Map(allCircles.map((c) => [c.id, c]));
  const joinedCircleCities = viewerCircles.map((r) => circleById.get(r.circle_id)?.city).filter((c): c is string => Boolean(c));

  let effectiveCityFilter = query.city;
  let candidateRows = rawWindow.filter((row) => {
    if (blockedIds.has(row.author_profile_id)) return false;
    if (asOfMs !== null && Number.isFinite(asOfMs)) {
      const createdMs = Date.parse(row.created_at);
      if (Number.isFinite(createdMs) && (createdMs > asOfMs || (beforeId && createdMs === asOfMs && row.id >= beforeId))) return false;
    }
    return true;
  });
  if (query.circle) {
    const needle = query.circle.trim().toLowerCase();
    const matchedCircle = allCircles.find((c) => c.id.toLowerCase() === needle || c.slug.toLowerCase() === needle);
    if (!matchedCircle) return { items: [], nextCursor: null, totalEligible: 0 };
    const members = await runPaged(() => fetchAllRows<{ public_profile_id: string }>((f, t) => soc(admin, "circle_members").select("public_profile_id").eq("circle_id", matchedCircle.id).order("public_profile_id").range(f, t)), "Could not load circle members.");
    const memberIds = new Set(members.map((m) => m.public_profile_id));
    if (matchedCircle.city && !effectiveCityFilter) effectiveCityFilter = matchedCircle.city;
    candidateRows = candidateRows.filter((row) => matchesCircle(row, matchedCircle, memberIds));
  }

  const optInCache = createOptInCache();
  const authorIds = [...new Set(candidateRows.map((r) => r.author_profile_id).filter(Boolean))];
  const authorProfileRows = authorIds.length
    ? await runPaged(() => fetchByKeyChunks<string, ProfileRow>(authorIds, (b) => soc(admin, "profiles").select(PROFILE_COLS).in("public_profile_id", b)), "Could not load social profiles.")
    : [];
  const visibleAuthorIds = await visibleOptedInProfileIds(admin, authorProfileRows, optInCache);
  if (optInCache.failed) throw fail503("Could not verify community visibility.");

  const authorRowById = new Map(authorProfileRows.map((r) => [r.public_profile_id, r]));
  const visibleRows = candidateRows.filter((r) => visibleAuthorIds.has(r.author_profile_id));
  const rowById = new Map(visibleRows.map((r) => [r.id, r]));
  const likedIds = new Set(viewerLikeRows.map((r) => r.post_id));
  const preferredTags = new Set<string>();
  for (const r of visibleRows) if (likedIds.has(r.id) && Array.isArray(r.tags)) for (const t of r.tags) preferredTags.add(t);

  const postIds = visibleRows.map((r) => r.id);
  const [engReactions, engComments, eventRows] = postIds.length
    ? await Promise.all([
        runPaged(() => fetchAllChunked<string, { post_id: string; kind: string }>(postIds, (b, f, t) => soc(admin, "post_reactions").select("post_id, kind").in("post_id", b).order("post_id").order("viewer_profile_id").order("kind").range(f, t)), "Could not load feed reactions."),
        runPaged(() => fetchAllChunked<string, { post_id: string }>(postIds, (b, f, t) => soc(admin, "comments").select("post_id").in("post_id", b).eq("status", "published").order("id").range(f, t)), "Could not load feed comments."),
        runPaged(() => fetchAllChunked<string, { post_id: string; event_type: string; viewer_profile_id?: string; created_at?: string }>(postIds, (b, f, t) => soc(admin, "feed_events").select("post_id, event_type, viewer_profile_id, created_at").in("post_id", b).order("id").range(f, t)), "Could not load feed engagement."),
      ])
    : [[], [], []];

  const rawCounts = tallyEngagement(engReactions.map((r) => ({ ...r, viewer_profile_id: "" })), engComments, viewerId, null);
  const evCounts = new Map<string, Record<string, number>>();
  for (const ev of eventRows) {
    if (asOfMs !== null && Number.isFinite(asOfMs) && ev.created_at) {
      const evMs = Date.parse(ev.created_at);
      if (Number.isFinite(evMs) && (evMs > asOfMs || (ev.event_type === "impression" && ev.viewer_profile_id === viewerId && evMs >= asOfMs))) continue;
    }
    const b = evCounts.get(ev.post_id) ?? {};
    b[ev.event_type] = (b[ev.event_type] ?? 0) + 1;
    evCounts.set(ev.post_id, b);
  }

  const candidates: CandidatePost[] = visibleRows.map((row) => {
    const ev = evCounts.get(row.id) ?? {};
    const likeCount = rawCounts.likes.get(row.id) ?? 0;
    const saveCount = rawCounts.saves.get(row.id) ?? 0;
    const commentCount = rawCounts.coms.get(row.id) ?? 0;
    const score = row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD;
    return {
      post: buildPostShell(row, authorShell(authorRowById.get(row.author_profile_id)!), { likeCount, commentCount, saveCount, viewerLiked: false, viewerSaved: false }),
      status: row.status, authorIsAdult: true, completeCount: ev.complete ?? 0, impressionCount: ev.impression ?? 0,
      likeCount, saveCount, commentCount, followFromPostCount: ev.follow ?? 0, shareCount: ev.dm_share ?? 0,
      quickSkipCount: ev.quick_skip ?? 0, notInterestedCount: ev.not_interested ?? 0,
      authorQualityPrior: Math.max(0, Math.min(1, score / 100)), coEngagementScore: 0,
    };
  });

  const ranked = rankSocialFeed({
    viewer: {
      publicProfileId: viewerId, tribe: ctx.profile.tribe, city: ctx.profile.city, joinedCircleCities,
      followedIds, blockedIds, hiddenPostIds: new Set(hiddenRows.map((r) => r.post_id)), seenPostIds: new Set(), preferredTags,
    },
    candidates, nowMs: snapshotNowMs, tribeFilter: query.filter, cityFilter: effectiveCityFilter, tagFilter: query.tag, cursor: query.cursor, limit,
  });

  let items: SocialPostView[] = [];
  if (ranked.items.length) {
    const { reactions: pageReactions, comments: pageComments } = await fetchPostEngagement(admin, ranked.items.map((p) => p.id));
    const retAuthors = [...new Set(ranked.items.map((p) => p.author.publicProfileId))];
    const extraIds = [...pageReactions.map((r) => r.viewer_profile_id), ...pageComments.map((c) => c.author_profile_id ?? "")].filter(Boolean);
    const { profiles: authors, visibleIds } = await hydrateProfilesCore(admin, retAuthors, viewerId, {
      cache: optInCache, extraVisibilityProfileIds: extraIds,
      preloadedProfileRows: retAuthors.map((id) => authorRowById.get(id)).filter((r): r is ProfileRow => Boolean(r)),
    });
    if (optInCache.failed) throw fail503("Could not verify community visibility.");
    const c = tallyEngagement(pageReactions, pageComments, viewerId, visibleIds);
    const page = ranked.items.flatMap((post) => {
      const author = authors.get(post.author.publicProfileId);
      return author ? [{
        ...post, author, likeCount: c.likes.get(post.id) ?? 0, commentCount: c.coms.get(post.id) ?? 0,
        saveCount: c.saves.get(post.id) ?? 0, viewerLiked: c.viewerLiked.has(post.id), viewerSaved: c.viewerSaved.has(post.id),
      }] : [];
    });
    items = await attachSignedUrls(admin, page, rowById);
    try { await soc(admin, "feed_events").insert(items.map((item) => ({ viewer_profile_id: viewerId, post_id: item.id, event_type: "impression" }))); } catch { /* Non-fatal. */ }
  }

  const nextCursor = ranked.nextCursor ?? (hasMoreUnscanned && oldestScanned
    ? encodeCursor({ v: 1, offset: 0, asOf: oldestScanned.created_at, beforeId: oldestScanned.id, tailAuthors: items.slice(-2).map((p) => p.author.publicProfileId) })
    : null);
  return { items, nextCursor, totalEligible: ranked.totalEligible };
}

export async function listPosts(
  admin: SupabaseClient,
  viewerProfileId: string,
  filters: { authorHandle?: string; kind?: PostKind; tribe?: Tribe; limit?: number },
  internal?: { cache?: OptInLookupCache; prehydratedProfiles?: Map<string, SocialProfilePublic>; authorProfileId?: string },
): Promise<SocialPostView[]> {
  const limit = Math.max(1, Math.min(50, filters.limit ?? 20));
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const optInCache = internal?.cache ?? createOptInCache();
  let authorIdFilter = internal?.authorProfileId ?? null;
  if (!authorIdFilter && filters.authorHandle) {
    const { data, error } = await soc(admin, "profiles").select(VIS_COLS).eq("handle", filters.authorHandle.trim().toLowerCase()).maybeSingle();
    if (error) throw fail503("Could not load author profile.");
    const row = (data ?? null) as ProfileVisibilityRow | null;
    if (!row || !row.is_adult || !row.is_active || blockedIds.has(row.public_profile_id)) return [];
    const visible = await visibleOptedInProfileIds(admin, [row], optInCache);
    if (optInCache.failed) throw fail503("Could not verify community visibility.");
    if (!visible.has(row.public_profile_id)) return [];
    authorIdFilter = row.public_profile_id;
  }

  const MAX_SCAN = 1000;
  const windowSize = authorIdFilter ? limit : Math.max(limit * 4, 100);
  const visibleRows: SocialPostDbRow[] = [];
  for (let offset = 0; offset < MAX_SCAN && visibleRows.length < limit; offset += windowSize) {
    const to = Math.min(MAX_SCAN - 1, offset + windowSize - 1);
    let q = soc(admin, "posts").select(POST_COLS).eq("status", "published").order("created_at", { ascending: false }).range(offset, to);
    if (authorIdFilter) q = q.eq("author_profile_id", authorIdFilter);
    if (filters.kind) q = q.eq("kind", filters.kind);
    if (filters.tribe) q = q.eq("tribe", filters.tribe);
    const { data, error } = await q;
    if (error) throw fail503("Could not load posts.");
    const batch = (data ?? []) as SocialPostDbRow[];
    const nonBlocked = batch.filter((r) => !blockedIds.has(r.author_profile_id));
    if (nonBlocked.length) {
      if (authorIdFilter) visibleRows.push(...nonBlocked);
      else {
        const authorRows = await fetchProfileVisibilityRows(admin, nonBlocked.map((r) => r.author_profile_id));
        const visibleAuthors = await visibleOptedInProfileIds(admin, authorRows ?? [], optInCache);
        if (!authorRows || optInCache.failed) throw fail503("Could not verify community visibility.");
        for (const r of nonBlocked) if (visibleAuthors.has(r.author_profile_id)) { visibleRows.push(r); if (visibleRows.length >= limit) break; }
      }
    }
    if (batch.length < to - offset + 1) break;
  }
  const hydrated = await hydratePosts(admin, visibleRows.slice(0, limit), viewerProfileId, { signMedia: true, cache: optInCache, prehydratedProfiles: internal?.prehydratedProfiles });
  if (optInCache.failed) throw fail503("Could not verify community visibility.");
  return hydrated;
}

export async function loadProfileByHandle(admin: SupabaseClient, viewerProfileId: string, rawHandle: string): Promise<{ profile: SocialProfilePublic; posts: SocialPostView[] } | null> {
  const cleanHandle = rawHandle.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) return null;
  const { data, error } = await soc(admin, "profiles").select(VIS_COLS).eq("handle", cleanHandle).maybeSingle();
  if (error) throw fail503("Could not load profile.");
  const row = (data ?? null) as ProfileVisibilityRow | null;
  if (!row || !row.is_adult || !row.is_active || (await getMutualBlockedIds(admin, viewerProfileId)).has(row.public_profile_id)) return null;
  const optInCache = createOptInCache();
  const profilesMap = await hydrateProfiles(admin, [row.public_profile_id], viewerProfileId, optInCache);
  const profile = profilesMap.get(row.public_profile_id);
  if (!profile) return null;
  const posts = await listPosts(admin, viewerProfileId, { authorHandle: cleanHandle, limit: 24 }, { cache: optInCache, prehydratedProfiles: profilesMap, authorProfileId: row.public_profile_id });
  return { profile, posts };
}

export async function createPublishedPost(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string; profile: SocialProfilePublic },
  input: CreatePostInput,
): Promise<SocialPostView> {
  const authorId = ctx.publicProfileId;
  const mediaPath = input.mediaPath ? assertOwnedMediaPath(authorId, input.mediaPath, "mediaPath") : null;
  const posterPath = input.posterPath ? assertOwnedMediaPath(authorId, input.posterPath, "posterPath") : null;
  if ((input.kind === "photo" || input.kind === "video") && !mediaPath) throw new HttpError(400, "media_required", "Photo and video posts require uploaded media.");

  const postId = randomUUID();
  let insertedRow: SocialPostDbRow;
  try {
    if (mediaPath) await verifyMediaExistsInBucket(admin, mediaPath);
    if (posterPath) await verifyMediaExistsInBucket(admin, posterPath);

    const frames: ModerateMediaImage[] = [];
    const seen = new Set<string>();
    const addFrame = (f: ModerateMediaImage | null) => {
      if (!f) return;
      const key = `${f.mimeType}:${f.dataBase64}`;
      if (!seen.has(key)) { seen.add(key); frames.push(f); }
    };
    // Always moderate stored media bytes; client preview frames cannot bypass moderation.
    if (mediaPath && (input.mimeType?.startsWith("image/") || input.kind === "photo")) {
      const stored = await downloadImageAsModerationFrame(admin, mediaPath, input.mimeType?.startsWith("image/") ? input.mimeType : "image/jpeg");
      if (!stored) throw new HttpError(503, "storage_unavailable", "Could not download uploaded media for safety review.");
      addFrame(stored);
    }
    if (posterPath) {
      const poster = await downloadImageAsModerationFrame(admin, posterPath, "image/jpeg");
      if (!poster) throw new HttpError(503, "storage_unavailable", "Could not download uploaded poster for safety review.");
      addFrame(poster);
    }
    for (const raw of input.previewFramesBase64 ?? []) addFrame(parseBase64Frame(raw, input.kind === "video" ? "image/jpeg" : input.mimeType));
    if ((mediaPath || input.kind === "photo" || input.kind === "video") && !frames.length) {
      await recordModerationAudit(admin, { subjectType: "media", subjectId: postId, spectrumScore: null, passed: false, domainOk: true, visualOk: false, reasonCodes: ["media_frames_required"] });
      throw new HttpError(400, "media_frames_required", "Media posts require at least one image frame for safety review.");
    }

    const recipeText = input.recipePayload ? [input.recipePayload.title, ...(input.recipePayload.ingredients ?? []).map((i) => i.name), ...(input.recipePayload.steps ?? [])] : [];
    const textMod = await moderateAndAuditText(admin, {
      subjectType: "post", subjectId: postId, text: [input.caption, ...recipeText].map((s) => s.trim()).filter(Boolean).join("\n"), kind: "post", userId: ctx.userId,
    });
    const mediaMod = frames.length
      ? await runAuditedModeration(admin, "media", postId, () => moderateSocialMedia({ images: frames, caption: input.caption, isAdultUser: true, userId: ctx.userId }))
      : textMod;

    const { data, error } = await soc(admin, "posts").insert({
      id: postId, author_profile_id: authorId, kind: input.kind, caption: input.caption.trim(), media_path: mediaPath, poster_path: posterPath,
      mime_type: input.mimeType ?? null, duration_sec: typeof input.durationSec === "number" ? Math.round(input.durationSec) : null,
      tribe: input.tribe, city: input.city ? input.city.trim().slice(0, 60) || null : null, tags: normalizeSocialTags(input.tags),
      recipe_payload: input.recipePayload ?? null, meal_cost_cents: typeof input.mealCostCents === "number" ? Math.round(input.mealCostCents) : null,
      status: "published", spectrum_score: Math.min(textMod.spectrumScore, mediaMod.spectrumScore),
    }).select(POST_COLS).single();
    if (error || !data) throw fail503("Could not publish post.");
    insertedRow = data as SocialPostDbRow;
  } catch (err) {
    await removeQuarantinedMedia(admin, [mediaPath, posterPath]);
    throw err;
  }

  try {
    const [hydrated] = await hydratePosts(admin, [insertedRow], authorId, { signMedia: true, cache: createOptInCache([ctx.userId]) });
    if (hydrated) return hydrated;
  } catch (error) {
    console.error("published post could not be re-read; answering from the stored row", { error: error instanceof Error ? error.message : "unknown" });
  }
  const [signed] = await attachSignedUrls(
    admin, [buildPostShell(insertedRow, ctx.profile, { likeCount: 0, commentCount: 0, saveCount: 0, viewerLiked: false, viewerSaved: false })],
    new Map([[insertedRow.id, insertedRow]]),
  );
  return signed;
}

export async function withdrawOwnPost(admin: SupabaseClient, userId: string, postId: string): Promise<{ ok: true; id: string; status: "removed" }> {
  const { data: profileData, error: profileErr } = await soc(admin, "profiles").select("public_profile_id").eq("user_id", userId).maybeSingle();
  if (profileErr) throw fail503("Could not verify post ownership.");
  const authorProfileId = (profileData as { public_profile_id?: string } | null)?.public_profile_id ?? null;
  if (!authorProfileId) throw fail404("post_not_found", "Post not found.");

  const { data: updated, error: updateErr } = await soc(admin, "posts").update({ status: "removed", updated_at: new Date().toISOString() })
    .eq("id", postId).eq("author_profile_id", authorProfileId).in("status", [...WITHDRAWABLE_STATUSES]).select("id, status");
  if (updateErr) throw fail503("Could not withdraw post.");
  if ((updated ?? []).length) return { ok: true, id: postId, status: "removed" };

  const { data: existingData, error: existingErr } = await soc(admin, "posts").select("id, status").eq("id", postId).eq("author_profile_id", authorProfileId).maybeSingle();
  if (existingErr) throw fail503("Could not verify post state.");
  const existing = (existingData ?? null) as { id: string; status: SocialPostDbRow["status"] } | null;
  if (!existing) throw fail404("post_not_found", "Post not found.");
  if (existing.status === "removed") return { ok: true, id: postId, status: "removed" };
  if (existing.status === "rejected") throw new HttpError(409, "post_moderated", "This post was already removed by moderation and cannot be withdrawn.");
  throw fail404("post_not_found", "Post not found.");
}

export async function readPublishedPostWithCreator(
  admin: SupabaseClient,
  postId: string,
  viewerProfileId: string,
  cache?: OptInLookupCache,
): Promise<{ post: SocialPostDbRow; creator: PublishedPostCreator }> {
  const { data, error } = await soc(admin, "posts").select(POST_COLS).eq("id", postId).maybeSingle();
  if (error) throw fail503("Could not load post.");
  const row = (data ?? null) as SocialPostDbRow | null;
  if (!row || row.status !== "published" || (await getMutualBlockedIds(admin, viewerProfileId)).has(row.author_profile_id)) {
    throw fail404("post_not_found", "Post not found.");
  }
  const { data: authorRow, error: authorErr } = await soc(admin, "profiles").select(`${VIS_COLS}, handle, display_name`).eq("public_profile_id", row.author_profile_id).maybeSingle();
  if (authorErr) throw fail503("Could not load post author.");
  const author = authorRow as (ProfileVisibilityRow & { handle?: string; display_name?: string }) | null;
  if (!author || author.is_adult !== true || author.is_active !== true || !author.user_id) throw fail404("post_not_found", "Post not found.");
  // Opt-in read failure fails closed as 404 (indistinguishable from opted-out/unknown author).
  if (!(await visibleOptedInProfileIds(admin, [author], cache)).has(author.public_profile_id)) throw fail404("post_not_found", "Post not found.");
  return { post: row, creator: { handle: String(author.handle ?? ""), displayName: String(author.display_name ?? "") } };
}

export function validPer100gMacros(nutrition: { protein: number; carbs: number; fat: number; kcal?: number | null } | null | undefined): ValidPer100g | null {
  if (!nutrition) return null;
  const { protein, carbs, fat, kcal } = nutrition;
  if (!Number.isFinite(protein) || protein < 0 || !Number.isFinite(carbs) || carbs < 0 || !Number.isFinite(fat) || fat < 0) return null;
  return { protein, carbs, fat, kcal: typeof kcal === "number" && Number.isFinite(kcal) && kcal >= 0 ? kcal : macroKcal({ protein, carbs, fat }) };
}

export const scaleMacros = (p: ValidPer100g, grams: number): AdaptMacros => {
  const s = grams / 100;
  return { kcal: round2(p.kcal * s), proteinG: round2(p.protein * s), carbsG: round2(p.carbs * s), fatG: round2(p.fat * s) };
};

export function matchAdmittedFact(name: string, facts: readonly AdmittedFact[]): { match: AdmittedFact | null; ambiguous: boolean } {
  const norm = name.trim().toLowerCase();
  const matches = facts.filter((f) => f.name !== null && f.name.trim().toLowerCase() === norm);
  if (!matches.length) return { match: null, ambiguous: false };
  return new Set(matches.map((m) => m.refId)).size > 1 ? { match: null, ambiguous: true } : { match: matches[0], ambiguous: false };
}

export function matchAdmittedUniverseItem(name: string, admittedUniverseSet: ReadonlySet<string>, avoidSet: ReadonlySet<string>): { match: DbFood | null; ambiguous: boolean } {
  const norm = name.trim().toLowerCase();
  const matches: DbFood[] = [];
  for (const id of admittedUniverseSet) {
    const row = dbFood(id);
    if (row && !inAvoidFamily([row.name, row.sr], avoidSet) && (row.name.trim().toLowerCase() === norm || row.sr.trim().toLowerCase() === norm)) matches.push(row);
  }
  return matches.length === 0 ? { match: null, ambiguous: false } : matches.length > 1 ? { match: null, ambiguous: true } : { match: matches[0], ambiguous: false };
}

export function resolveAdmittedIngredient(name: string, admission: ViewerAdmission): AdmittedIngredientMatch {
  if (inAvoidFamily([name, baseFoodName(name)], admission.families)) return { ok: false, code: "avoid", reason: `${name} is on your Avoid list` };
  const verdict = evaluatePolicy(admission.policy.profile, {
    foodRefId: null, allergenTags: null, category: null, onEatsList: false, onAvoidList: false,
    foodName: name, preferenceFlags: admission.flags, profileRules: admission.policy.profile.profileRules,
  });
  if (verdict.verdict === "blocked") return { ok: false, code: "policy", reason: `${name} ${reasonFragment(verdict.reason).replace(/\.$/, "")}` };

  const factMatch = matchAdmittedFact(name, admission.admittedFacts);
  if (factMatch.ambiguous) return { ok: false, code: "ambiguous", reason: `${name} matches more than one food under your rules` };
  if (factMatch.match) {
    const f = factMatch.match;
    if (f.name && inAvoidFamily([f.name], admission.families)) return { ok: false, code: "avoid", reason: `${name} is on your Avoid list` };
    const per100g = validPer100gMacros(f.nutrition as { protein: number; carbs: number; fat: number; kcal?: number | null } | null);
    return per100g
      ? { ok: true, per100g, foodRefId: f.refId, catalogRevisionId: f.catalogRevisionId, universeId: null, dbId: null, name }
      : { ok: false, code: "missing_nutrition", reason: `${name} is missing nutrition data` };
  }

  const uniMatch = matchAdmittedUniverseItem(name, admission.admittedUniverseSet, admission.families);
  if (uniMatch.ambiguous) return { ok: false, code: "ambiguous", reason: `${name} matches more than one food under your rules` };
  if (uniMatch.match) {
    const per100g = validPer100gMacros(uniMatch.match.per100g);
    return per100g
      ? { ok: true, per100g, foodRefId: null, catalogRevisionId: null, universeId: `universe:${uniMatch.match.id}`, dbId: uniMatch.match.id, name: uniMatch.match.name }
      : { ok: false, code: "missing_nutrition", reason: `${name} is missing nutrition data` };
  }
  return { ok: false, code: "unverified", reason: `${name} is not verified under your food rules` };
}

export async function resolveUniverseLookups(
  admin: SupabaseClient,
  userId: string,
  lookups: readonly UniverseItemLookup[],
  resolved: ResolvedRecipeItem[],
  suffix = "",
): Promise<void> {
  if (!lookups.length) return;
  const refs = await universeFoodRefs(admin, userId, lookups.map((u) => u.universeId));
  for (const item of lookups) {
    const ref = refs[item.universeId];
    if (!ref) throw new HttpError(422, "recipe_unverified", `${item.name} is not in your verified foods${suffix}`);
    resolved.push({ seq: item.seq, grams: item.grams, foodRefId: ref.foodRefId, catalogRevisionId: ref.catalogFoodRevisionId });
  }
}

export async function loadViewerAdmission(client: SupabaseClient, userId: string, options: { buildSwapPool?: boolean } = {}): Promise<ViewerAdmission> {
  let review: Awaited<ReturnType<typeof getRuleReviewStatus>>;
  try { review = await getRuleReviewStatus(client, userId); } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Could not verify your rule review status.");
  }
  if (review.required) throw new HttpError(409, "rule_review_required", "Confirm your dietary rule review first.");

  let candidates: Awaited<ReturnType<typeof candidateFoods>>;
  let policy: Awaited<ReturnType<typeof readPolicyProfile>>;
  let avoidNames: string[];
  try {
    const [cand, pol, avoidList, membershipAvoids] = await Promise.all([
      candidateFoods(client, userId),
      readPolicyProfile(client, userId, new Date()),
      readAvoidList(client, userId),
      fetchAllRows<{ name_norm: string }>((f, t) => client.from("food_membership_revisions").select("name_norm").eq("user_id", userId).eq("status", "avoid").order("name_norm").range(f, t)),
    ]);
    candidates = cand; policy = pol; avoidNames = [...avoidList.names, ...membershipAvoids.map((m) => m.name_norm)];
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  }

  const token = parseRulesToken(candidates.token);
  if (options.buildSwapPool && !token) throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  const families = avoidFamilies(avoidNames);
  const flags = normalizePreferenceFlags(candidates.flags ?? []);
  const admittedRefSet = new Set(candidates.admittedRefIds);
  const rawFacts = (candidates.admittedFacts ?? []).filter((f) => admittedRefSet.has(f.refId));
  const admittedUniverseSet = new Set(candidates.admittedUniverseIds);
  if (!options.buildSwapPool) return { token, policy, families, flags, admittedFacts: rawFacts, admittedUniverseSet, swapFacts: [], swapRefFoods: new Map() };

  const safeFacts = rawFacts.filter((f) => f.name && !inAvoidFamily([f.name, baseFoodName(f.name)], families)
    && evaluatePolicy(policy.profile, {
      foodRefId: f.refId, allergenTags: null, category: null, onEatsList: true, onAvoidList: false,
      foodName: f.name, preferenceFlags: flags, profileRules: policy.profile.profileRules,
    }).verdict !== "blocked");

  let refFoods: Map<string, SwapFood>;
  try {
    const swapData = await readSwapFoods(client, [], safeFacts);
    if (!sameRulesToken(await readRulesToken(client, userId), token!)) throw new HttpError(409, "rules_changed", "Your food rules just changed. Check again.");
    refFoods = swapData.refs;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.");
  }

  const swapFacts = [...safeFacts];
  const swapRefFoods = new Map(refFoods);
  const seenNames = new Set(safeFacts.map((f) => (f.name ?? "").trim().toLowerCase()));
  const seenKeys = new Set([...refFoods.values()].map((f) => f.graphKey).filter((k): k is string => Boolean(k)));
  for (const universeId of admittedUniverseSet) {
    const row = dbFood(universeId);
    if (!row || seenKeys.has(row.id) || seenNames.has(row.name.trim().toLowerCase()) || inAvoidFamily([row.name, row.sr, baseFoodName(row.name)], families)) continue;
    const per100 = validPer100gMacros(row.per100g);
    if (!per100) continue;
    const syntheticRefId = `universe:${row.id}`;
    swapFacts.push({ refId: syntheticRefId, name: row.name, nutrition: { protein: per100.protein, carbs: per100.carbs, fat: per100.fat }, kind: "user", catalogFoodId: null, catalogRevisionId: null });
    swapRefFoods.set(syntheticRefId, { identity: syntheticRefId, graphKey: row.id, plate: ownPlateEvidence(row.name) });
    seenKeys.add(row.id); seenNames.add(row.name.trim().toLowerCase());
  }
  return { token, policy, families, flags, admittedFacts: rawFacts, admittedUniverseSet, swapFacts, swapRefFoods };
}

export async function rollbackNewRecipeDraft(admin: SupabaseClient, userId: string, recipeId: string, revisionId?: string): Promise<void> {
  if (revisionId) await admin.from("recipe_items").delete().eq("recipe_revision_id", revisionId);
  await admin.from("recipe_revisions").delete().eq("recipe_id", recipeId);
  await admin.from("recipes").delete().eq("id", recipeId).eq("user_id", userId);
}

async function readExistingRecipeDraft(
  admin: SupabaseClient,
  userId: string,
  recipeId: string,
  desiredItems: readonly ResolvedRecipeItem[],
  fallbackNutrition: AdaptMacros,
  checkItemsMatch: boolean,
): Promise<RecipePersistResult | null> {
  const { data: recipeData, error: recipeErr } = await admin.from("recipes").select("id, name, deleted_at").eq("id", recipeId).eq("user_id", userId).maybeSingle();
  if (recipeErr) return { outcome: "unavailable", message: "Could not check your saved recipes." };
  const recipe = (recipeData ?? null) as { id: string; name: string; deleted_at: string | null } | null;
  if (!recipe) return null;
  if (recipe.deleted_at) return { outcome: "conflict", reason: "deleted" };

  // Never delete existing live recipes or revisions as implicit repair.
  const { data: revData, error: revErr } = await admin.from("recipe_revisions").select("id, nutrients_per_serving").eq("recipe_id", recipeId).order("rev", { ascending: false }).limit(1).maybeSingle();
  if (revErr) return { outcome: "unavailable", message: "Could not check saved recipe revisions." };
  const rev = (revData ?? null) as { id?: string; nutrients_per_serving?: Record<string, unknown> | null } | null;
  if (!rev?.id) return { outcome: "unavailable", message: "Saved recipe revision is unavailable. Try again." };

  const { data: itemsData, error: itemsErr } = await admin.from("recipe_items").select("seq, food_ref_id, grams").eq("recipe_revision_id", rev.id);
  if (itemsErr) return { outcome: "unavailable", message: "Could not check saved recipe ingredients." };
  const existingItems = (itemsData ?? []) as { seq?: unknown; food_ref_id?: unknown; grams?: unknown }[];
  if (!existingItems.length) return { outcome: "unavailable", message: "Saved recipe ingredients are unavailable. Try again." };

  if (checkItemsMatch) {
    const a = [...existingItems].sort((x, y) => Number(x.seq ?? 0) - Number(y.seq ?? 0));
    const b = [...desiredItems].sort((x, y) => x.seq - y.seq);
    const same = a.length === b.length && b.every((it, i) => Number(a[i].seq) === it.seq && String(a[i].food_ref_id ?? "") === it.foodRefId && Math.abs(Number(a[i].grams ?? NaN) - it.grams) < 0.01);
    if (!same) return { outcome: "conflict", reason: "mismatch" };
  }
  const s = rev.nutrients_per_serving ?? null;
  const numOr = (val: unknown, fb: number | null) => (typeof val === "number" && Number.isFinite(val) ? round2(val) : fb);
  return {
    outcome: "existing", recipeId, revisionId: rev.id, name: recipe.name, ingredientCount: existingItems.length,
    nutrition: s ? { kcal: numOr(s.energy_kcal, fallbackNutrition.kcal), proteinG: numOr(s.protein, fallbackNutrition.proteinG), carbsG: numOr(s.carbohydrate, fallbackNutrition.carbsG), fatG: numOr(s.fat_total, fallbackNutrition.fatG) } : fallbackNutrition,
  };
}

export async function persistVerifiedRecipeDraft(
  admin: SupabaseClient,
  input: {
    userId: string; recipeId: string; name: string; items: readonly ResolvedRecipeItem[]; totalGrams: number;
    nutrients: { protein: number; carbohydrate: number; fat_total: number; energy_kcal: number }; displayNutrition: AdaptMacros; checkItemsMatch: boolean;
  },
): Promise<RecipePersistResult> {
  const existing = await readExistingRecipeDraft(admin, input.userId, input.recipeId, input.items, input.displayNutrition, input.checkItemsMatch);
  if (existing) return existing;

  const { data: recipeRow, error: recipeErr } = await admin.from("recipes").insert({
    id: input.recipeId, name: input.name, user_id: input.userId, rev: 1, servings: 1, yield_grams: input.totalGrams > 0 ? input.totalGrams : null,
  }).select("id").single();
  if (recipeErr || !recipeRow) {
    if (errCodeOf(recipeErr) === "23505") {
      const raced = await readExistingRecipeDraft(admin, input.userId, input.recipeId, input.items, input.displayNutrition, input.checkItemsMatch);
      if (raced) return raced;
    }
    return { outcome: "unavailable", message: "Could not save this recipe." };
  }
  const recipeId = String((recipeRow as { id: string }).id);
  const { data: revRow, error: revErr } = await admin.from("recipe_revisions").insert({ recipe_id: recipeId, rev: 1, nutrients_per_serving: input.nutrients }).select("id").single();
  if (revErr || !revRow) { await rollbackNewRecipeDraft(admin, input.userId, recipeId); return { outcome: "unavailable", message: "Could not save recipe revision." }; }
  const revisionId = String((revRow as { id: string }).id);
  const { error: itemsErr } = await admin.from("recipe_items").insert(input.items.map((it) => ({
    recipe_revision_id: revisionId, seq: it.seq, qty: it.grams, unit: "g", food_ref_id: it.foodRefId, grams: it.grams, food_revision_id: it.catalogRevisionId, state: "raw",
  })));
  if (itemsErr) { await rollbackNewRecipeDraft(admin, input.userId, recipeId, revisionId); return { outcome: "unavailable", message: "Could not save recipe ingredients." }; }
  return { outcome: "created", recipeId, revisionId, name: input.name, ingredientCount: input.items.length, nutrition: input.displayNutrition };
}

export async function cloneRecipeToUserDraft(
  admin: SupabaseClient,
  userId: string,
  post: SocialPostDbRow,
  client: SupabaseClient = admin,
  options?: { authorVerifiedVisible?: boolean },
): Promise<{ recipeId: string; revisionId: string; name: string; ingredientCount: number }> {
  if (post.status !== "published" || (!options?.authorVerifiedVisible && !(await loadVisibleProfileIds(admin, [post.author_profile_id])).has(post.author_profile_id))) {
    throw fail404("post_not_found", "Post not found.");
  }
  const payload = post.recipe_payload;
  const title = payload?.title?.trim() ?? "";
  if (!payload || !title) throw new HttpError(400, "no_recipe_payload", "This post does not contain a recipe to save.");
  if (!Array.isArray(payload.ingredients) || !payload.ingredients.length) throw new HttpError(422, "recipe_unverified", "This meal has no ingredients to save yet.");

  const admission = await loadViewerAdmission(client, userId);
  const resolvedItems: ResolvedRecipeItem[] = [];
  const universeLookups: UniverseItemLookup[] = [];
  let totalProtein = 0; let totalCarbs = 0; let totalFat = 0; let totalKcal = 0;
  for (let idx = 0; idx < payload.ingredients.length; idx += 1) {
    const ing = payload.ingredients[idx];
    const name = typeof ing?.name === "string" ? ing.name.trim() : "";
    if (!name) throw new HttpError(422, "recipe_unverified", "An ingredient in this meal is missing a name, so it was not saved.");
    if (typeof ing.grams !== "number" || !Number.isFinite(ing.grams) || ing.grams <= 0 || ing.grams > MAX_RECIPE_INGREDIENT_GRAMS) {
      throw new HttpError(422, "recipe_unverified", `${name} has no gram amount, so this meal was not saved. Adapt it instead.`);
    }
    const grams = round2(ing.grams);
    const match = resolveAdmittedIngredient(name, admission);
    if (!match.ok) {
      const code = match.code === "avoid" || match.code === "policy" ? "recipe_policy_blocked" : "recipe_unverified";
      throw new HttpError(422, code, `${match.reason}, so this meal was not saved. Adapt it instead.`);
    }
    const s = grams / 100;
    totalProtein += match.per100g.protein * s; totalCarbs += match.per100g.carbs * s; totalFat += match.per100g.fat * s; totalKcal += match.per100g.kcal * s;
    if (match.universeId) universeLookups.push({ seq: idx, grams, universeId: match.universeId, name });
    else resolvedItems.push({ seq: idx, grams, foodRefId: match.foodRefId!, catalogRevisionId: match.catalogRevisionId });
  }
  await resolveUniverseLookups(admin, userId, universeLookups, resolvedItems, ", so this meal was not saved. Adapt it instead.");
  resolvedItems.sort((a, b) => a.seq - b.seq);

  const result = await persistVerifiedRecipeDraft(admin, {
    userId, recipeId: await uuidV5(SOCIAL_RECIPE_CLONE_NAMESPACE, `${userId}:${post.id}`), name: title.slice(0, 120),
    items: resolvedItems, totalGrams: round2(resolvedItems.reduce((sum, item) => sum + item.grams, 0)),
    nutrients: { protein: round4(totalProtein), carbohydrate: round4(totalCarbs), fat_total: round4(totalFat), energy_kcal: round4(totalKcal) },
    displayNutrition: { kcal: round2(totalKcal), proteinG: round2(totalProtein), carbsG: round2(totalCarbs), fatG: round2(totalFat) },
    checkItemsMatch: false,
  });
  if (result.outcome === "conflict") throw new HttpError(409, "request_id_conflict", "That saved recipe was removed or conflicts with an existing record.");
  if (result.outcome === "unavailable") throw new HttpError(503, "recipe_clone_failed", result.message);
  return { recipeId: result.recipeId, revisionId: result.revisionId, name: result.name, ingredientCount: result.ingredientCount };
}

export async function interactWithPost(
  admin: SupabaseClient,
  client: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  postId: string,
  input: PostInteractionInput,
): Promise<Record<string, unknown>> {
  const viewerId = ctx.publicProfileId;
  if (input.action === "block") {
    const { data: rawPost, error: postErr } = await soc(admin, "posts").select("author_profile_id, status").eq("id", postId).maybeSingle();
    if (postErr) throw fail503("Could not load post.");
    const targetId = (rawPost as { author_profile_id?: string; status?: string } | null)?.status === "published" ? (rawPost as { author_profile_id?: string }).author_profile_id : undefined;
    if (!targetId) throw fail404("post_not_found", "Post not found.");
    if (targetId === viewerId) throw new HttpError(400, "cannot_block_self", "You cannot block your own profile.");
    if (!(await resolveVisibleProfileIdsStrict(admin, [targetId])).has(targetId)) throw fail404("post_not_found", "Post not found.");
    const { error: blockErr } = await soc(admin, "blocks").upsert({ blocker_profile_id: viewerId, blocked_profile_id: targetId }, { onConflict: "blocker_profile_id,blocked_profile_id" });
    if (blockErr) throw fail503("Could not block account.");
    const { error: followDelErr } = await soc(admin, "follows").delete().or(`and(follower_profile_id.eq.${viewerId},following_profile_id.eq.${targetId}),and(follower_profile_id.eq.${targetId},following_profile_id.eq.${viewerId})`);
    if (followDelErr) throw fail503("Could not clear follow relationship.");
    return { ok: true, action: "block", blockedProfileId: targetId };
  }

  const { post } = await readPublishedPostWithCreator(admin, postId, viewerId);
  const upsertReaction = async (kind: string, reason?: string | null) => {
    const { error } = await soc(admin, "post_reactions").upsert({ post_id: postId, viewer_profile_id: viewerId, kind, ...(reason !== undefined ? { reason } : {}) }, { onConflict: "post_id,viewer_profile_id,kind" });
    if (error) throw fail503(`Could not record ${kind}.`);
  };
  switch (input.action) {
    case "like": await upsertReaction("like"); await recordFeedEventNonFatal(admin, viewerId, postId, "like"); return { ok: true, action: "like", liked: true };
    case "unlike": {
      const { error } = await soc(admin, "post_reactions").delete().eq("post_id", postId).eq("viewer_profile_id", viewerId).eq("kind", "like");
      if (error) throw fail503("Could not remove like.");
      return { ok: true, action: "unlike", liked: false };
    }
    case "save_recipe": {
      const cloned = await cloneRecipeToUserDraft(admin, ctx.userId, post, client, { authorVerifiedVisible: true });
      await upsertReaction("save_recipe"); await recordFeedEventNonFatal(admin, viewerId, postId, "save_recipe");
      return { ok: true, action: "save_recipe", saved: true, cloned };
    }
    case "follow": {
      if (post.author_profile_id === viewerId) throw new HttpError(400, "cannot_follow_self", "You cannot follow yourself.");
      const { error } = await soc(admin, "follows").upsert({ follower_profile_id: viewerId, following_profile_id: post.author_profile_id }, { onConflict: "follower_profile_id,following_profile_id" });
      if (error) throw fail503("Could not follow author.");
      await recordFeedEventNonFatal(admin, viewerId, postId, "follow");
      return { ok: true, action: "follow", following: true, targetProfileId: post.author_profile_id };
    }
    case "unfollow": {
      const { error } = await soc(admin, "follows").delete().eq("follower_profile_id", viewerId).eq("following_profile_id", post.author_profile_id);
      if (error) throw fail503("Could not unfollow author.");
      return { ok: true, action: "unfollow", following: false, targetProfileId: post.author_profile_id };
    }
    case "not_interested": await upsertReaction("not_interested"); await recordFeedEventNonFatal(admin, viewerId, postId, "not_interested"); return { ok: true, action: "not_interested" };
    case "report": await upsertReaction("report", input.reason?.trim().slice(0, 200) || null); return { ok: true, action: "report" };
    case "watch_event": {
      const eventType = input.completed ? "complete" : input.watchMs < 1500 ? "quick_skip" : "watch";
      await recordFeedEventNonFatal(admin, viewerId, postId, eventType, Math.round(input.watchMs));
      return { ok: true, action: "watch_event", eventType };
    }
  }
}

export async function recordFeedEventNonFatal(
  admin: SupabaseClient,
  viewerProfileId: string,
  postId: string,
  eventType: "impression" | "watch" | "complete" | "quick_skip" | "like" | "save_recipe" | "comment" | "follow" | "dm_share" | "not_interested",
  watchMs?: number,
): Promise<void> {
  try {
    await soc(admin, "feed_events").insert({ viewer_profile_id: viewerProfileId, post_id: postId, event_type: eventType, ...(typeof watchMs === "number" ? { watch_ms: Math.max(0, watchMs) } : {}) });
  } catch { /* Feed telemetry is non-fatal. */ }
}

export async function listPostComments(admin: SupabaseClient, viewerProfileId: string, postId: string, options?: { before?: string }): Promise<SocialCommentView[]> {
  const { data: postData, error: postErr } = await soc(admin, "posts").select("id, author_profile_id, status").eq("id", postId).maybeSingle();
  if (postErr) throw fail503("Could not load post.");
  const postRow = (postData ?? null) as { id: string; author_profile_id: string; status: string } | null;
  if (!postRow || postRow.status !== "published") throw fail404("post_not_found", "Post not found.");
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  if (blockedIds.has(postRow.author_profile_id)) throw fail404("post_not_found", "Post not found.");
  let query = soc(admin, "comments").select("id, post_id, author_profile_id, body, spectrum_score, status, created_at").eq("post_id", postId).eq("status", "published");
  if (options?.before) query = query.lt("created_at", options.before);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(100);
  if (error) throw fail503("Could not load comments.");
  const rows = ((data ?? []) as { id: string; post_id: string; author_profile_id: string; body: string; spectrum_score: number | null; created_at: string }[]).filter((r) => !blockedIds.has(r.author_profile_id)).reverse();
  const profiles = await hydrateProfiles(admin, [postRow.author_profile_id, ...rows.map((r) => r.author_profile_id)], viewerProfileId);
  if (!profiles.has(postRow.author_profile_id)) throw fail404("post_not_found", "Post not found.");
  return rows.flatMap((r) => {
    const a = profiles.get(r.author_profile_id);
    return a ? [{ id: r.id, postId: r.post_id, author: { publicProfileId: a.publicProfileId, handle: a.handle, displayName: a.displayName, tribe: a.tribe }, body: r.body, spectrumScore: r.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD, createdAt: r.created_at }] : [];
  });
}

export async function createPostComment(admin: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string }, postId: string, body: string): Promise<SocialCommentView> {
  const optInCache = createOptInCache();
  const { post } = await readPublishedPostWithCreator(admin, postId, ctx.publicProfileId, optInCache);
  const commentId = randomUUID();
  const mod = await moderateAndAuditText(admin, { subjectType: "comment", subjectId: commentId, text: body, kind: "comment", parentTopic: post.caption, userId: ctx.userId });
  const { data, error } = await soc(admin, "comments").insert({ id: commentId, post_id: postId, author_profile_id: ctx.publicProfileId, body: body.trim(), spectrum_score: mod.spectrumScore, status: "published" })
    .select("id, post_id, author_profile_id, body, spectrum_score, created_at").single();
  if (error || !data) throw fail503("Could not publish comment.");
  await recordFeedEventNonFatal(admin, ctx.publicProfileId, postId, "comment");
  optInCache.users.set(ctx.userId, true);
  const a = (await hydrateProfiles(admin, [ctx.publicProfileId], ctx.publicProfileId, optInCache)).get(ctx.publicProfileId);
  const row = data as { id: string; post_id: string; author_profile_id: string; body: string; spectrum_score: number | null; created_at: string };
  return {
    id: row.id, postId: row.post_id, body: row.body, spectrumScore: row.spectrum_score ?? mod.spectrumScore, createdAt: row.created_at,
    author: { publicProfileId: a?.publicProfileId ?? ctx.publicProfileId, handle: a?.handle ?? ctx.profile?.handle ?? "", displayName: a?.displayName ?? ctx.profile?.displayName ?? "", tribe: a?.tribe ?? ctx.profile?.tribe ?? "sweet" },
  };
}

async function visibleSharedPostIds(admin: SupabaseClient, sharedPostIds: readonly (string | null | undefined)[], blockedIds: ReadonlySet<string>, cache?: OptInLookupCache): Promise<Set<string>> {
  const ids = [...new Set(sharedPostIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Set();
  let rows: { id: string; author_profile_id: string; status: string }[];
  try {
    rows = await fetchByKeyChunks<string, { id: string; author_profile_id: string; status: string }>(ids, (b) => soc(admin, "posts").select("id, author_profile_id, status").in("id", b));
  } catch (error) {
    console.error("social shared post visibility read failed; hiding shared post references", { error: error instanceof Error ? error.message : "unknown" });
    return new Set();
  }
  const published = rows.filter((r) => r.status === "published" && !blockedIds.has(r.author_profile_id));
  if (!published.length) return new Set();
  const visibleAuthors = await loadVisibleProfileIds(admin, published.map((r) => r.author_profile_id), cache);
  return new Set(published.filter((r) => visibleAuthors.has(r.author_profile_id)).map((r) => r.id));
}

const toMessageView = (row: MessageDbRow, sender: SocialProfilePublic, sharedPostId: string | null): SocialMessageView => ({
  id: row.id, conversationId: row.conversation_id, senderProfileId: row.sender_profile_id, senderHandle: sender.handle,
  senderDisplayName: sender.displayName, body: row.body, sharedPostId, spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD, createdAt: row.created_at,
});

export async function listConversations(
  admin: SupabaseClient,
  viewerProfileId: string,
): Promise<{ conversationId: string; peer: SocialProfilePublic; lastMessage: SocialMessageView | null; updatedAt: string }[]> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const myMemberships = await runPaged(() => fetchAllRows<{ conversation_id: string }>((f, t) => soc(admin, "conversation_members").select("conversation_id").eq("profile_id", viewerProfileId).order("conversation_id").range(f, t)), "Could not load conversations.");
  const convIds = myMemberships.map((m) => m.conversation_id);
  if (!convIds.length) return [];
  const [allConvs, memberRows] = await Promise.all([
    runPaged(() => fetchByKeyChunks<string, { id: string; updated_at: string }>(convIds, (b) => soc(admin, "conversations").select("id, updated_at").in("id", b)), "Could not load conversation metadata."),
    runPaged(() => fetchAllChunked<string, { conversation_id: string; profile_id: string }>(convIds, (b, f, t) => soc(admin, "conversation_members").select("conversation_id, profile_id").in("conversation_id", b).order("conversation_id").order("profile_id").range(f, t)), "Could not load conversation members."),
  ]);
  const peerByConv = new Map<string, string>();
  for (const m of memberRows) if (m.profile_id !== viewerProfileId) peerByConv.set(m.conversation_id, m.profile_id);
  const candidateConvs = allConvs.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).filter((c) => { const p = peerByConv.get(c.id); return Boolean(p && !blockedIds.has(p)); });
  if (!candidateConvs.length) return [];
  const optInCache = createOptInCache();
  const profiles = await hydrateProfiles(admin, [viewerProfileId, ...new Set(candidateConvs.map((c) => peerByConv.get(c.id)!))], viewerProfileId, optInCache);
  const visibleConvs = candidateConvs.filter((c) => { const p = peerByConv.get(c.id); return Boolean(p && profiles.has(p)); }).slice(0, 50);
  if (!visibleConvs.length) return [];

  const visibleConvIds = visibleConvs.map((c) => c.id);
  const { data: recentBatch, error: batchErr } = await soc(admin, "messages").select(MSG_COLS).in("conversation_id", visibleConvIds).order("created_at", { ascending: false }).limit(1000);
  if (batchErr) throw fail503("Could not load conversation previews.");
  const latestByConv = new Map<string, MessageDbRow>();
  for (const row of (recentBatch ?? []) as MessageDbRow[]) if (!latestByConv.has(row.conversation_id)) latestByConv.set(row.conversation_id, row);
  // If one busy thread filled the batch, fetch only the remaining uncovered threads.
  if ((recentBatch ?? []).length >= 1000) {
    await mapWithConcurrency(visibleConvIds.filter((id) => !latestByConv.has(id)), 8, async (convId) => {
      const { data, error } = await soc(admin, "messages").select(MSG_COLS).eq("conversation_id", convId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw fail503("Could not load conversation previews.");
      if (data) latestByConv.set(convId, data as MessageDbRow);
    });
  }
  const liveShared = await visibleSharedPostIds(admin, [...latestByConv.values()].map((r) => r.shared_post_id), blockedIds, optInCache);
  return visibleConvs.flatMap((conv) => {
    const peer = profiles.get(peerByConv.get(conv.id)!);
    if (!peer) return [];
    const last = latestByConv.get(conv.id);
    const sender = last ? profiles.get(last.sender_profile_id) : undefined;
    return [{ conversationId: conv.id, peer, updatedAt: conv.updated_at, lastMessage: last && sender ? toMessageView(last, sender, last.shared_post_id && liveShared.has(last.shared_post_id) ? last.shared_post_id : null) : null }];
  });
}

export async function listConversationMessages(admin: SupabaseClient, viewerProfileId: string, conversationId: string, options?: { before?: string }): Promise<SocialMessageView[]> {
  const { data: members, error: memErr } = await soc(admin, "conversation_members").select("profile_id").eq("conversation_id", conversationId);
  if (memErr) throw fail503("Could not verify conversation access.");
  const memberIds = ((members ?? []) as { profile_id: string }[]).map((m) => m.profile_id);
  if (!memberIds.includes(viewerProfileId)) throw fail404("conversation_not_found", "Conversation not found.");
  const peerIds = memberIds.filter((id) => id !== viewerProfileId);
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  if (peerIds.some((id) => blockedIds.has(id))) throw new HttpError(403, "blocked", "Messaging is unavailable with this account.");
  if (!peerIds.length) throw new HttpError(403, "social_profile_inactive", "Messaging is unavailable with this account.");

  const { data: partData, error: peerErr } = await soc(admin, "profiles").select(VIS_COLS).in("public_profile_id", [...new Set([viewerProfileId, ...peerIds])]);
  if (peerErr) throw fail503("Could not verify conversation participants.");
  const partRows = (partData ?? []) as ProfileVisibilityRow[];
  const peerById = new Map(partRows.map((p) => [p.public_profile_id, p]));
  for (const peerId of peerIds) {
    const peer = peerById.get(peerId);
    if (!peer || peer.is_active !== true) throw new HttpError(403, "social_profile_inactive", "Messaging is unavailable with this account.");
    if (peer.is_adult !== true) throw new HttpError(403, "adult_required", "Messaging is strictly limited to verified 18+ accounts.");
  }
  const optInCache = createOptInCache();
  const visible = await visibleOptedInProfileIds(admin, partRows, optInCache);
  if (peerIds.some((id) => !visible.has(id))) throw fail404("conversation_not_found", "Conversation not found.");

  let msgQuery = soc(admin, "messages").select(MSG_COLS).eq("conversation_id", conversationId);
  if (options?.before) msgQuery = msgQuery.lt("created_at", options.before);
  const { data: msgRows, error: msgErr } = await msgQuery.order("created_at", { ascending: false }).limit(100);
  if (msgErr) throw fail503("Could not load messages.");
  const { error: readErr } = await soc(admin, "conversation_members").update({ last_read_at: new Date().toISOString() }).eq("conversation_id", conversationId).eq("profile_id", viewerProfileId);
  if (readErr) throw fail503("Could not update read state.");

  const rows = ([...(msgRows ?? [])] as MessageDbRow[]).reverse();
  const profiles = await hydrateProfiles(admin, rows.map((r) => r.sender_profile_id), viewerProfileId, optInCache);
  const liveShared = await visibleSharedPostIds(admin, rows.map((r) => r.shared_post_id), blockedIds, optInCache);
  return rows.flatMap((r) => { const s = profiles.get(r.sender_profile_id); return s ? [toMessageView(r, s, r.shared_post_id && liveShared.has(r.shared_post_id) ? r.shared_post_id : null)] : []; });
}

export async function sendDirectMessage(
  admin: SupabaseClient,
  ctx: AdultSocialContext & { publicProfileId: string },
  input: { conversationId?: string; recipientProfileId?: string; recipientHandle?: string; body: string; sharedPostId?: string | null },
): Promise<SocialMessageView> {
  const senderId = ctx.publicProfileId;
  const blockedIds = await getMutualBlockedIds(admin, senderId);
  let conversationId = input.conversationId ?? null;
  let recipientId = input.recipientProfileId ?? null;
  if (conversationId) {
    const { data: members, error: memErr } = await soc(admin, "conversation_members").select("profile_id").eq("conversation_id", conversationId);
    if (memErr) throw fail503("Could not verify conversation members.");
    const memberIds = ((members ?? []) as { profile_id: string }[]).map((m) => m.profile_id);
    if (!memberIds.includes(senderId)) throw fail404("conversation_not_found", "Conversation not found.");
    recipientId = memberIds.find((id) => id !== senderId) ?? null;
  } else if (!recipientId && input.recipientHandle) {
    const { data, error } = await soc(admin, "profiles").select("public_profile_id").eq("handle", input.recipientHandle.trim().toLowerCase()).maybeSingle();
    if (error) throw fail503("Could not resolve recipient.");
    recipientId = (data as { public_profile_id?: string } | null)?.public_profile_id ?? null;
  }
  if (!recipientId || recipientId === senderId) throw fail404("recipient_not_found", "Recipient profile not found.");
  if (blockedIds.has(recipientId)) throw new HttpError(403, "blocked", "Messaging is unavailable with this account.");

  const { data: recipientRow, error: recErr } = await soc(admin, "profiles").select(VIS_COLS).eq("public_profile_id", recipientId).maybeSingle();
  if (recErr) throw fail503("Could not verify recipient.");
  const recipient = recipientRow as ProfileVisibilityRow | null;
  if (!recipient || !recipient.is_active) throw fail404("recipient_not_found", "Recipient profile not found.");
  if (!recipient.is_adult) throw new HttpError(403, "adult_required", "Messaging is strictly limited to verified 18+ accounts.");
  const optInCache = createOptInCache();
  // Opt-in read failure fails closed as 404 (indistinguishable from opted-out/unknown recipient).
  if (!(await visibleOptedInProfileIds(admin, [recipient], optInCache)).has(recipient.public_profile_id)) throw fail404("recipient_not_found", "Recipient profile not found.");
  if (input.sharedPostId) await readPublishedPostWithCreator(admin, input.sharedPostId, senderId, optInCache);

  await assertDmDeliveryAllowed(admin, senderId, recipientId);
  const messageId = randomUUID();
  const mod = await moderateAndAuditText(admin, { subjectType: "message", subjectId: messageId, text: input.body, kind: "dm", userId: ctx.userId });

  if (!conversationId) {
    const myConvs = await runPaged(() => fetchAllRows<{ conversation_id: string }>((f, t) => soc(admin, "conversation_members").select("conversation_id").eq("profile_id", senderId).order("conversation_id").range(f, t)), "Could not look up existing conversations.");
    if (myConvs.length) {
      const shared = await runPaged(() => fetchAllChunked<string, { conversation_id: string }>(myConvs.map((c) => c.conversation_id), (b, f, t) => soc(admin, "conversation_members").select("conversation_id").in("conversation_id", b).eq("profile_id", recipientId!).order("conversation_id").range(f, t)), "Could not look up existing conversations.");
      conversationId = shared[0]?.conversation_id ?? null;
    }
  }
  if (!conversationId) {
    const newConvId = randomUUID();
    if ((await soc(admin, "conversations").insert({ id: newConvId })).error) throw fail503("Could not start conversation.");
    if ((await soc(admin, "conversation_members").insert([{ conversation_id: newConvId, profile_id: senderId }, { conversation_id: newConvId, profile_id: recipientId }])).error) {
      await soc(admin, "conversations").delete().eq("id", newConvId);
      throw fail503("Could not register conversation members.");
    }
    conversationId = newConvId;
  }

  const nowIso = new Date().toISOString();
  const { data: msgData, error: msgErr } = await soc(admin, "messages").insert({
    id: messageId, conversation_id: conversationId, sender_profile_id: senderId, body: input.body.trim(), shared_post_id: input.sharedPostId ?? null, spectrum_score: mod.spectrumScore,
  }).select(MSG_COLS).single();
  if (msgErr || !msgData) throw fail503("Could not send message.");
  const [convUpd, readUpd] = await Promise.all([
    soc(admin, "conversations").update({ updated_at: nowIso }).eq("id", conversationId),
    soc(admin, "conversation_members").update({ last_read_at: nowIso }).eq("conversation_id", conversationId).eq("profile_id", senderId),
  ]);
  if (convUpd.error || readUpd.error) throw fail503("Could not update conversation timestamps.");
  if (input.sharedPostId) await recordFeedEventNonFatal(admin, senderId, input.sharedPostId, "dm_share");

  optInCache.users.set(ctx.userId, true);
  const sender = (await hydrateProfiles(admin, [senderId], senderId, optInCache)).get(senderId) ?? {
    publicProfileId: senderId, handle: ctx.profile?.handle ?? "", displayName: ctx.profile?.displayName ?? "",
    bio: "", tribe: ctx.profile?.tribe ?? "sweet", city: null, followerCount: 0, followingCount: 0, badges: [],
  };
  return toMessageView(msgData as MessageDbRow, sender, (msgData as MessageDbRow).shared_post_id);
}

export async function listCircles(admin: SupabaseClient, viewerProfileId: string): Promise<SocialCircle[]> {
  const [circles, memberRows] = await Promise.all([
    runPaged(() => fetchAllRows<CircleRow>((f, t) => soc(admin, "circles").select(CIRCLE_COLS).order("name").order("id").range(f, t)), "Could not load circles."),
    runPaged(() => fetchAllRows<{ circle_id: string; public_profile_id: string }>((f, t) => soc(admin, "circle_members").select("circle_id, public_profile_id").order("circle_id").order("public_profile_id").range(f, t)), "Could not load circle memberships."),
  ]);
  const visible = await loadVisibleProfileIds(admin, memberRows.map((r) => r.public_profile_id));
  const counts = new Map<string, number>();
  const joined = new Set<string>();
  for (const r of memberRows) {
    if (visible.has(r.public_profile_id)) counts.set(r.circle_id, (counts.get(r.circle_id) ?? 0) + 1);
    if (r.public_profile_id === viewerProfileId) joined.add(r.circle_id);
  }
  return circles.map((c) => ({ ...c, memberCount: counts.get(c.id) ?? 0, joined: joined.has(c.id) }));
}

export async function toggleCircleMembership(admin: SupabaseClient, viewerProfileId: string, circleKey: string, join: boolean): Promise<SocialCircle> {
  const circles = await runPaged(() => fetchAllRows<CircleRow>((f, t) => soc(admin, "circles").select(CIRCLE_COLS).order("id").range(f, t)), "Could not load circle.");
  const needle = circleKey.trim().toLowerCase();
  const circle = circles.find((c) => c.id.toLowerCase() === needle || c.slug.toLowerCase() === needle);
  if (!circle) throw fail404("circle_not_found", "Circle not found.");
  const { error } = join
    ? await soc(admin, "circle_members").upsert({ circle_id: circle.id, public_profile_id: viewerProfileId }, { onConflict: "circle_id,public_profile_id" })
    : await soc(admin, "circle_members").delete().eq("circle_id", circle.id).eq("public_profile_id", viewerProfileId);
  if (error) throw fail503(join ? "Could not join circle." : "Could not leave circle.");
  return (await listCircles(admin, viewerProfileId)).find((c) => c.id === circle.id) ?? { ...circle, memberCount: join ? 1 : 0, joined: join };
}
