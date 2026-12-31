import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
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
import { errMsg } from "@/lib/server/log-shared";
import { postMedia, UnreadableMedia, type PostMedia } from "@/lib/media/post-media";
import { macroKcal } from "@/lib/scaling";
import { addIsoDays, isoDateIn } from "@/lib/server/account-day";
import { afterResponse } from "@/lib/server/after-response";
import { HttpError } from "@/lib/server/auth";
import { readAvoidListNames } from "@/lib/server/avoid-list";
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
import { matchesPick, textMatcher, type DiscoverPick } from "@/lib/social/discover";
import {JadasQualityGateError, ModerationUnavailableError, moderateSocialMedia, moderateSocialText, type ModerateMediaImage,
} from "@/lib/social/moderation";
import { WEIGHT_BADGE_LABEL, WEIGHT_BADGE_MAX_AGE_DAYS } from "@/lib/social/weight-badge";
import { citiesMatch, decodeCursor, encodeCursor, rankSocialFeed, type CandidatePost } from "@/lib/social/ranker";
import { servingsOf, type RecipeCredit } from "@/lib/social/recipe";
import { workoutLines, type SharedWorkout } from "@/lib/social/workout";
import {JADAS_SPECTRUM_PASS_THRESHOLD, type FlexChip, type ModerationResult, type ModerationTextKind, type PostKind,
  type SocialCircle, type SocialCommentView, type SocialMessageView, type SocialPostView, type SocialProfilePublic, type Tribe,
} from "@/lib/social/types";
export const SOCIAL_MEDIA_BUCKET = "social-media";
export const SIGNED_URL_TTL_SEC = 300;
export const MAX_RECIPE_INGREDIENT_GRAMS = 5000;
const POLICY_VERSION = "jadas-1";
const MAX_MODERATION_IMAGE_BYTES = 12 * 1024 * 1024;
/** What the bucket itself accepts. */
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_FEED_CANDIDATE_SCAN = 2000;
const MARK_RETRY_MS = 2_000;
const CLONE_NS = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const POST_COLS = "id,author_profile_id,kind,caption,media_path,poster_path,mime_type,duration_sec," +
  "tribe,city,tags,recipe_payload,workout,meal_cost_cents,status,spectrum_score,created_at,updated_at";
const PROFILE_COLS = "public_profile_id,user_id,handle,display_name,bio,avatar_path,tribe,city,is_adult,is_active";
const VIS_COLS = "public_profile_id,user_id,is_adult,is_active";
const MSG_COLS = "id,conversation_id,sender_profile_id,body,shared_post_id,spectrum_score,created_at";
const CIRCLE_COLS = "id,slug,name,tribe,city,description";
const COMMENT_COLS = "id,post_id,author_profile_id,body,spectrum_score,created_at";
const WITHDRAWABLE_STATUSES = ["published", "pending_review"] as const;
const OPTIN_ERR = "Could not verify community visibility.";
const UNVERIFIED_SUFFIX = ", so this meal was not saved. Adapt it instead.";
const DM_UNAVAIL = "Messaging is unavailable with this account.";
const DM_ADULT = "Messaging is strictly limited to verified 18+ accounts.";
const FOLLOW_COLS = "follower_profile_id,following_profile_id";
const postNotFound = () => fail404("post_not_found", "Post not found.");
const convNotFound = () => fail404("conversation_not_found", "Conversation not found.");
const recipNotFound = () => fail404("recipient_not_found", "Recipient profile not found.");
const isPolicyBlocked = (
  policy: ViewerAdmission["policy"], flags: PolicyPreferenceFlag[], name: string, refId: string | null, onEatsList: boolean,
) => evaluatePolicy(policy.profile, {
  foodRefId: refId, allergenTags: null, category: null, onEatsList, onAvoidList: false,
  foodName: name, preferenceFlags: flags, profileRules: policy.profile.profileRules,
});
async function findOrCreateConv(admin: SupabaseClient, senderId: string, recipientId: string): Promise<string> {
  const myConvs = await socAll<{ conversation_id: string }>(admin, "conversation_members",
    (q) => q.select("conversation_id").eq("profile_id", senderId).order("conversation_id"), "Could not look up existing conversations.");
  const shared = await socChunked<{ conversation_id: string }>(admin, "conversation_members", myConvs.map((c) => c.conversation_id),
    (q, b) => q.select("conversation_id").in("conversation_id", b).eq("profile_id", recipientId).order("conversation_id"),
    "Could not look up existing conversations.");
  if (shared[0]?.conversation_id) return shared[0].conversation_id;
  const newConvId = randomUUID();
  await mustOk(soc(admin, "conversations").insert({ id: newConvId }), "Could not start conversation.");
  const { error } = await soc(admin, "conversation_members").insert([
    { conversation_id: newConvId, profile_id: senderId }, { conversation_id: newConvId, profile_id: recipientId },
  ]);
  if (error) {
    await soc(admin, "conversations").delete().eq("id", newConvId);
    throw fail503("Could not register conversation members.");
  }
  return newConvId;
}
const pickUnique = <T>(xs: T[]): { match: T | null; ambiguous: boolean } =>
  xs.length === 0 ? { match: null, ambiguous: false }
    : xs.length > 1 ? { match: null, ambiguous: true } : { match: xs[0], ambiguous: false };
export type RecipeIngredientInput = { name: string; grams?: number | null };
export type RecipePayload = {
  title: string; kcal?: number | null; proteinG?: number | null; carbsG?: number | null; fatG?: number | null;
  ingredients?: RecipeIngredientInput[]; servings?: number | null; steps?: string[]; credit?: RecipeCredit | null;
};
export type SocialPostDbRow = {
  id: string; author_profile_id: string; kind: PostKind; caption: string; media_path: string | null; poster_path: string | null;
  mime_type: string | null; duration_sec: number | null; tribe: Tribe; city: string | null; tags: string[] | null;
  recipe_payload: RecipePayload | null; workout?: SharedWorkout | null; meal_cost_cents: number | null;
  status: "pending_review" | "published" | "rejected" | "removed"; spectrum_score: number | null; created_at: string;
  /** The database sets it with `created_at`. After that, only an edit of a published post moves it. */
  updated_at?: string;
};
type ProfileVisibilityRow = { public_profile_id: string; user_id: string; is_adult: boolean; is_active: boolean };
type ProfileRow = ProfileVisibilityRow & {
  handle: string; display_name: string; bio: string; avatar_path: string | null; tribe: Tribe; city: string | null;
};
type BadgeRow = {
  public_profile_id: string; metric: FlexChip["metric"]; label: string; display_value: string; window_label: string; as_of: string;
};
type CircleRow = { id: string; slug: string; name: string; tribe: Tribe | null; city: string | null; description: string };
type MessageDbRow = {id: string; conversation_id: string; sender_profile_id: string; body: string;
  shared_post_id: string | null; spectrum_score: number | null; created_at: string;
};
type CommentDbRow = {
  id: string; post_id: string; author_profile_id: string; body: string; spectrum_score: number | null; created_at: string;
};
type ReactionRow = { post_id: string; viewer_profile_id: string; kind: string };
type PostCounts = Pick<SocialPostView, "likeCount" | "commentCount" | "saveCount" | "viewerLiked" | "viewerSaved">;
type SocialTable = ReturnType<ReturnType<SupabaseClient["schema"]>["from"]>;
type PageQ<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
type RangeQ<T> = { range: (from: number, to: number) => PageQ<T> };
type QueryRes<T> = PromiseLike<{ data: T; error: unknown }>;
type ErrRes = PromiseLike<{ error: unknown }>;
export type ModerationAuditInput = {
  subjectType: "profile" | "post" | "media" | "comment" | "message"; subjectId: string;
  spectrumScore: number | null; passed: boolean; domainOk: boolean; visualOk: boolean; reasonCodes: readonly string[];
};
export type OptInLookupCache = { users: Map<string, boolean>; failed: boolean };
export type FeedQuery = {
  filter?: "for_you" | "following" | "sweet" | "salty"; city?: string; circle?: string; tag?: string; cursor?: string; limit?: number;
  /** Keeps only posts with a price of at most this. A post without a price stays out. */
  maxCostCents?: number;
  /** The search and the chips of Discover. */
  q?: string; pick?: DiscoverPick; sort?: "price";
};
export type CreatePostInput = {
  kind: PostKind; caption: string; mediaPath?: string | null; posterPath?: string | null; mimeType?: string | null;
  durationSec?: number | null; previewFramesBase64?: string[]; tribe: Tribe; city?: string | null;
  tags?: string[]; recipePayload?: RecipePayload | null; workout?: SharedWorkout | null; mealCostCents?: number | null; requestId?: string;
};
export type PublishedPostCreator = { handle: string; displayName: string };
export type PostInteractionInput = | { action: "like" | "unlike" | "follow" | "unfollow" | "not_interested" | "interested" | "block" }
  /** `removed`: recipes that the phone has removed while the removal itself is still on its way. */
  | { action: "save_recipe"; removed?: string[] }
  | { action: "report"; reason?: string } | { action: "watch_event"; watchMs: number; completed?: boolean };
export type ValidPer100g = { protein: number; carbs: number; fat: number; kcal: number };
export type ViewerAdmission = {
  token: RulesToken; policy: Awaited<ReturnType<typeof readPolicyProfile>>; families: Set<string>;
  flags: PolicyPreferenceFlag[]; admittedFacts: AdmittedFact[]; admittedUniverseSet: Set<string>;
  swapFacts: AdmittedFact[]; swapRefFoods: Map<string, SwapFood>;
};
export type ResolvedRecipeItem = { seq: number; grams: number; foodRefId: string; catalogRevisionId: number | null };
export type UniverseItemLookup = { seq: number; grams: number; universeId: string; name: string };
export type RecipePersistResult =
  | { outcome: "existing" | "created"; recipeId: string; revisionId: string; name: string; ingredientCount: number; nutrition: AdaptMacros; rev: number }
  | { outcome: "conflict"; reason: "deleted" | "mismatch" } | { outcome: "unavailable"; message: string };
export type AdmittedIngredientMatch = | { ok: true; per100g: ValidPer100g; foodRefId: string | null; catalogRevisionId: number | null;
      universeId: string | null; dbId: string | null; name: string }
  | { ok: false; code: "avoid" | "policy" | "ambiguous" | "missing_nutrition" | "unverified"; reason: string };
export const round2 = (v: number): number => Math.round(v * 100) / 100;
export const soc = (admin: SupabaseClient, table: string): SocialTable => admin.schema("social").from(table);
export const fail503 = (msg: string) => new HttpError(503, "social_unavailable", msg);
export const fail404 = (code: string, msg: string) => new HttpError(404, code, msg);
export const errCodeOf = (err: unknown): string | undefined => (err as { code?: string } | null)?.code;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const norm = (s: string) => s.trim().toLowerCase();
const uniq = <T>(xs: readonly (T | null | undefined | "")[]) => [...new Set(xs.filter((x): x is T => Boolean(x)))];
const inc = (m: Map<string, number>, k: string) => { m.set(k, (m.get(k) ?? 0) + 1); };
export const pushTo = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const list = m.get(k);
  if (list) list.push(v); else m.set(k, [v]);
};
export const assertOptIn = (c: OptInLookupCache) => { if (c.failed) throw fail503(OPTIN_ERR); };
export const runPaged = async <T>(fn: () => Promise<T>, msg: string): Promise<T> => {
  try { return await fn(); } catch { throw fail503(msg); }
};
export const mustOk = async (q: ErrRes, msg: string): Promise<void> => { if ((await q).error) throw fail503(msg); };
export const mustData = async <T>(q: QueryRes<T>, msg: string): Promise<T> => {
  const { data, error } = await q;
  if (error) throw fail503(msg);
  return data;
};
export const socAll = <T>(admin: SupabaseClient, tbl: string, build: (q: SocialTable) => RangeQ<T>, msg: string) =>
  runPaged(() => fetchAllRows<T>((f, t) => build(soc(admin, tbl)).range(f, t)), msg);
export const socChunked = <T>(
  admin: SupabaseClient, tbl: string, ids: readonly string[], build: (q: SocialTable, b: string[]) => RangeQ<T>, msg: string,
): Promise<T[]> => ids.length ? runPaged(() => fetchAllChunked<string, T>(ids, (b, f, t) => build(soc(admin, tbl), b).range(f, t)), msg)
  : Promise.resolve([]);
export const socByKeys = <T>(
  admin: SupabaseClient, tbl: string, ids: readonly string[], build: (q: SocialTable, b: string[]) => PageQ<T>, msg: string,
): Promise<T[]> => ids.length ? runPaged(() => fetchByKeyChunks<string, T>(ids, (b) => build(soc(admin, tbl), b)), msg)
  : Promise.resolve([]);
const emptyCounts = (): PostCounts => ({ likeCount: 0, commentCount: 0, saveCount: 0, viewerLiked: false, viewerSaved: false });
const fallbackAuthor = (id: string, p?: { handle?: string; displayName?: string; tribe?: Tribe } | null): SocialProfilePublic => ({
  publicProfileId: id, handle: p?.handle ?? "", displayName: p?.displayName ?? "", bio: "",
  tribe: p?.tribe ?? "sweet", city: null, followerCount: 0, followingCount: 0, badges: [],});
const authorShell = (r: ProfileRow): SocialProfilePublic => ({
  publicProfileId: r.public_profile_id, handle: r.handle, displayName: r.display_name, bio: r.bio ?? "",
  tribe: r.tribe, city: r.city ?? null, followerCount: 0, followingCount: 0, badges: [],});
const commentView = (r: CommentDbRow, a: SocialProfilePublic, fallbackScore = JADAS_SPECTRUM_PASS_THRESHOLD): SocialCommentView => ({
  id: r.id, postId: r.post_id, body: r.body, spectrumScore: r.spectrum_score ?? fallbackScore, createdAt: r.created_at,
  author: { publicProfileId: a.publicProfileId, handle: a.handle, displayName: a.displayName, tribe: a.tribe },});
const msgViewFor = (r: MessageDbRow, profiles: Map<string, SocialProfilePublic>, liveShared: Set<string>) => {
  const s = profiles.get(r.sender_profile_id);
  return s ? toMessageView(r, s, r.shared_post_id && liveShared.has(r.shared_post_id) ? r.shared_post_id : null) : null;
};
const loadFollowsBy = (admin: SupabaseClient, ids: readonly string[], col: string, msg: string) =>
  socChunked<{ follower_profile_id: string; following_profile_id: string }>(admin, "follows", ids,
    (q, b) => q.select(FOLLOW_COLS).in(col, b).order("follower_profile_id").order("following_profile_id"), msg);
export async function loadVisibleHandle(
  admin: SupabaseClient, viewerId: string, handle: string, blockedIds?: Set<string>, cache?: OptInLookupCache,
): Promise<ProfileVisibilityRow | null> {
  const row = await readProfileByHandle(admin, handle, VIS_COLS, "Could not load author profile.");
  const blocked = blockedIds ?? await getMutualBlockedIds(admin, viewerId);
  if (!row || !row.is_adult || !row.is_active || blocked.has(row.public_profile_id)) return null;
  if (cache) {
    const visible = await visibleOptedInProfileIds(admin, [row], cache);
    assertOptIn(cache);
    if (!visible.has(row.public_profile_id)) return null;
  }
  return row;
}
async function readProfileByHandle(admin: SupabaseClient, handle: string, cols: string, msg: string) {
  return ((await mustData(soc(admin, "profiles").select(cols).eq("handle", norm(handle)).maybeSingle(), msg)) ?? null) as unknown as
    ProfileVisibilityRow | null;
}
const mustSingleRow = async <T>(q: QueryRes<T>, msg: string): Promise<NonNullable<T>> => {
  const data = await mustData(q, msg);
  if (!data) throw fail503(msg);
  return data as NonNullable<T>;
};
const toMessageView = (row: MessageDbRow, sender: SocialProfilePublic, sharedPostId: string | null): SocialMessageView => ({
  id: row.id, conversationId: row.conversation_id, senderProfileId: row.sender_profile_id,
  senderHandle: sender.handle, senderDisplayName: sender.displayName, body: row.body, sharedPostId,
  spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD, createdAt: row.created_at,});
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
    const clean = norm(raw).replace(/^#+/, "");
    if (!clean || clean.length > 32 || seen.has(clean)) continue;
    seen.add(clean); out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}
export function assertOwnedMediaPath(profileId: string, path: string, label: string): string {
  const trimmed = path.trim();
  const [folder, name, ...rest] = trimmed.split("/");
  // One spelling per file: `<profile>//<file>` would pass every check made on `<profile>/<file>`.
  if (folder !== profileId || !name || rest.length || !/^[0-9A-Za-z._-]+$/.test(name) || name.includes("..")) {
    throw new HttpError(400, "invalid_media_path", `${label} must belong to your profile folder.`);
  }
  return trimmed;
}
export async function signSocialMediaUrl(admin: SupabaseClient, path: string | null | undefined, allowed: boolean): Promise<string | null> {
  if (!allowed || !path) return null;
  const { data, error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SEC);
  return error || !data?.signedUrl ? null : data.signedUrl;
}
/** The endings `media/upload-url` gives to uploads. */
const MIME_BY_ENDING: ReadonlyMap<string, string> = new Map([
  ["jpg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"], ["mp4", "video/mp4"], ["mov", "video/quicktime"], ["webm", "video/webm"],
]);
export const mimeOfPath = (path: string) => MIME_BY_ENDING.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase()) ?? "image/jpeg";
/** Whether the stored file is a video, going by its own ending. Refuses a stated type or kind that says otherwise. */
function storedVideo(path: string, kind: CreatePostInput["kind"], stated: string | null | undefined): boolean {
  const type = mimeOfPath(path), isVideo = type.startsWith("video/");
  if ((stated ?? "image/jpeg").startsWith("video/") !== isVideo || (stated && isVideo && stated !== type)
    || (kind === "video") !== isVideo) {
    throw new HttpError(400, "media_kind_mismatch", kind === "video" ? "A video post needs a video file." : "Choose Video to post a video, or add a photo.");
  }
  return isVideo;
}
async function verifyMediaExistsInBucket(admin: SupabaseClient, path: string): Promise<void> {
  const slash = path.lastIndexOf("/");
  const [folder, fileName] = slash >= 0 ? [path.slice(0, slash), path.slice(slash + 1)] : ["", path];
  const { data, error } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).list(folder, { search: fileName, limit: 20 });
  if (error) throw new HttpError(503, "storage_unavailable", "Could not verify uploaded media.");
  if (!(data ?? []).some((item: { name?: string }) => item.name === fileName)) {
    throw new HttpError(400, "media_not_found", "Uploaded media was not found in storage.");
  }
}
/** The upload in the form that is stored (`postMedia`). One that cannot be brought into it is refused, never kept as it came. */
async function readUpload(file: Blob, isVideo: boolean): Promise<PostMedia> {
  const bytes = await readBlobBounded(file, isVideo ? MAX_VIDEO_BYTES : MAX_MODERATION_IMAGE_BYTES);
  try { return postMedia(bytes, isVideo ? "video" : "image"); } catch (error) {
    if (!(error instanceof UnreadableMedia)) throw error;
    console.error("upload refused", { reason: error.message });
    throw new HttpError(415, "unreadable_media", isVideo ? "That video could not be read. Choose an MP4, MOV or WebM video."
      : "That photo could not be read. Choose a JPEG, PNG or WebP photo.");
  }
}
/**
 * Moves an upload to a name only the server knows, then stores what it read from it under another one. The uploader's link stays
 * valid for two hours and belongs to the first name, so it can no longer reach the file that is reviewed and published.
 * `names` gets every name used here, for the cleanup after a refusal. `sent` is the file as it came.
 */
async function takeUpload(
  admin: SupabaseClient, path: string, isVideo: boolean, names: string[],
): Promise<{ bytes: Uint8Array; type: string; path: string; sent: Blob }> {
  await verifyMediaExistsInBucket(admin, path);
  const bucket = admin.storage.from(SOCIAL_MEDIA_BUCKET), slash = path.lastIndexOf("/"), dot = path.lastIndexOf(".");
  const ending = dot > slash ? path.slice(dot).toLowerCase() : "";
  const newName = () => `${path.slice(0, path.indexOf("/"))}/${randomUUID()}${ending}`;
  const upload = newName(), own = newName();
  const failed = () => new HttpError(503, "storage_unavailable", "Could not take in the uploaded media.");
  names.push(upload, own);
  if ((await bucket.move(path, upload)).error) throw failed();
  // An answer that breaks off halfway is thrown, and not returned as an error.
  const sent = await bucket.download(upload).then(({ data }) => data as Blob | null, () => null);
  if (!sent) throw failed();
  const media = await readUpload(sent, isVideo);
  const type = ending === ".mov" && media.type === "video/mp4" ? "video/quicktime" : media.type;
  const stored = await bucket.upload(own, media.bytes, { contentType: type, cacheControl: String(SIGNED_URL_TTL_SEC), upsert: false });
  if (stored.error) throw failed();
  await removeQuarantinedMedia(admin, [upload]);
  return { bytes: media.bytes, type, path: own, sent };
}
/** A published file's name shows in its signed address. Posting it again would move it away from the post that shows it. */
async function refusePublishedMedia(
  admin: SupabaseClient, authorId: string, avatar: string | null | undefined, paths: readonly string[],
): Promise<void> {
  if (!paths.length) return;
  if (avatar && paths.includes(avatar)) throw new HttpError(400, "media_already_posted", "That is your profile picture. Upload it again to post it.");
  const used = await Promise.all((["media_path", "poster_path"] as const).map((col) => mustData(
    soc(admin, "posts").select("id").eq("author_profile_id", authorId).in(col, [...paths]).limit(1), "Could not verify uploaded media.")));
  if (used.some((rows) => ((rows ?? []) as unknown[]).length)) {
    throw new HttpError(400, "media_already_posted", "That photo or video is already in a post. Upload it again.");
  }
}
/** The files that came with a request whose post is there already. One that a post or the profile picture uses stays. */
async function removeSpareUploads(admin: SupabaseClient, authorId: string, avatar: string | null | undefined, paths: readonly string[]): Promise<void> {
  await removeQuarantinedMedia(admin, await Promise.all(paths.map((path) => refusePublishedMedia(admin, authorId, avatar, [path]).then(() => path, () => null))));
}
export async function removeQuarantinedMedia(admin: SupabaseClient, paths: readonly (string | null | undefined)[]): Promise<void> {
  const clean = uniq(paths);
  let failure: unknown = null;
  for (let tries = 0; clean.length && tries < 2; tries += 1) {
    try { ({ error: failure } = await admin.storage.from(SOCIAL_MEDIA_BUCKET).remove(clean)); } catch (error) { failure = error; }
    if (!failure) return;
  }
  // No post shows these files, and the nightly media sweep takes them away.
  if (failure) console.error("social media cleanup failed", { files: clean.length, error: errMsg(failure) });
}
function parseBase64Frame(raw: string, fallbackMime: string | null | undefined): ModerateMediaImage | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(trimmed);
  if (match) return { mimeType: match[1].toLowerCase(), dataBase64: match[2].replace(/\s+/g, "") };
  return { mimeType: fallbackMime?.startsWith("image/") ? fallbackMime : "image/jpeg", dataBase64: trimmed.replace(/\s+/g, "") };
}
async function readBlobBounded(blob: Blob, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpError(413, "file_too_large", "The uploaded file is too large.");
  if (blob.size > maxBytes) throw tooLarge();
  if (typeof blob.stream !== "function") {
    const buf = new Uint8Array(await blob.arrayBuffer());
    if (buf.byteLength > maxBytes) throw tooLarge();
    return buf;
  }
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
export async function recordModerationAudit(admin: SupabaseClient, entry: ModerationAuditInput): Promise<void> {
  const score = typeof entry.spectrumScore === "number" && Number.isFinite(entry.spectrumScore)
    ? clamp(Math.round(entry.spectrumScore), 0, 100) : null;
  const { error } = await soc(admin, "moderation_audit").insert({
    subject_type: entry.subjectType, subject_id: entry.subjectId, spectrum_score: score,
    passed: entry.passed, domain_ok: entry.domainOk, visual_ok: entry.visualOk,
    reason_codes: [...entry.reasonCodes], policy_version: POLICY_VERSION,});
  if (error) throw new HttpError(503, "moderation_unavailable", "Could not persist moderation audit log.");
}
async function runAuditedModeration(
  admin: SupabaseClient, subjectType: ModerationAuditInput["subjectType"], subjectId: string, run: () => Promise<ModerationResult>,
): Promise<ModerationResult> {
  let result: ModerationResult;
  try { result = await run(); } catch (err) {
    if (err instanceof ModerationUnavailableError) {
      await recordModerationAudit(admin, {subjectType, subjectId, spectrumScore: null, passed: false, domainOk: false, visualOk: false,
        reasonCodes: ["moderation_unavailable"],}).catch(() => {});
    }
    throw err;
  }
  await recordModerationAudit(admin, {subjectType, subjectId, spectrumScore: result.spectrumScore, passed: result.passed,
    domainOk: result.domainOk, visualOk: result.visualOk, reasonCodes: result.reasonCodes,});
  if (!result.passed || result.spectrumScore < JADAS_SPECTRUM_PASS_THRESHOLD) {
    throw new JadasQualityGateError(result.spectrumScore, result.reasonCodes);
  }
  return result;
}
export function moderateAndAuditText(admin: SupabaseClient, args: {
    subjectType: ModerationAuditInput["subjectType"]; subjectId: string; text: string;
    kind: ModerationTextKind; parentTopic?: string; userId: string;
  }, moderateTextFn: typeof moderateSocialText = moderateSocialText): Promise<ModerationResult> {
  return runAuditedModeration(admin, args.subjectType, args.subjectId, () =>
    moderateTextFn({ text: args.text, kind: args.kind, parentTopic: args.parentTopic, isAdultUser: true, userId: args.userId }));
}
export async function getMutualBlockedIds(admin: SupabaseClient, myProfileId: string): Promise<Set<string>> {
  const rows = await socAll<{ blocker_profile_id: string; blocked_profile_id: string }>(admin, "blocks",
    (q) => q.select("blocker_profile_id,blocked_profile_id").or(`blocker_profile_id.eq.${myProfileId},blocked_profile_id.eq.${myProfileId}`)
      .order("blocker_profile_id").order("blocked_profile_id"), "Could not load block list.");
  const blocked = new Set<string>();
  for (const r of rows) {
    if (r.blocker_profile_id && r.blocker_profile_id !== myProfileId) blocked.add(r.blocker_profile_id);
    if (r.blocked_profile_id && r.blocked_profile_id !== myProfileId) blocked.add(r.blocked_profile_id);
  }
  return blocked;
}
export async function getViewerFollowedIds(admin: SupabaseClient, viewerProfileId: string): Promise<Set<string>> {
  const rows = await socAll<{ following_profile_id: string }>(admin, "follows",
    (q) => q.select("following_profile_id").eq("follower_profile_id", viewerProfileId).order("following_profile_id"),
    "Could not load follow state.");
  return new Set(rows.map((r) => r.following_profile_id));
}
export function createOptInCache(seedOptedInUserIds?: readonly string[]): OptInLookupCache {
  const users = new Map<string, boolean>();
  for (const uid of seedOptedInUserIds ?? []) if (uid) users.set(uid, true);
  return { users, failed: false };
}
async function visibleOptedInProfileIds(admin: SupabaseClient, profiles: readonly ProfileVisibilityRow[], cache?: OptInLookupCache,
): Promise<Set<string>> {
  const eligible = profiles.filter((r) => r.is_active === true && r.is_adult === true && Boolean(r.user_id));
  if (!eligible.length) return new Set();
  const missing = uniq(eligible.map((r) => r.user_id)).filter((uid) => !cache || !cache.users.has(uid));
  let fresh = new Set<string>();
  if (missing.length && !cache?.failed) {
    try {
      const rows = await fetchByKeyChunks<string, { user_id: string; social_opted_in: boolean }>(
        missing, (b) => admin.from("social_accounts").select("user_id,social_opted_in").in("user_id", b));
      fresh = new Set(rows.filter((r) => r.social_opted_in === true && typeof r.user_id === "string").map((r) => r.user_id));
      if (cache) for (const uid of missing) cache.users.set(uid, fresh.has(uid));
    } catch (error) {
      if (cache) cache.failed = true;
      console.error("social opt-in check failed; hiding unverified content", { error: errMsg(error) });
    }
  }
  return new Set(eligible.filter((r) => (cache ? cache.users.get(r.user_id) === true : fresh.has(r.user_id)))
    .map((r) => r.public_profile_id));
}
async function fetchProfileVisibilityRows(admin: SupabaseClient, profileIds: readonly string[]): Promise<ProfileVisibilityRow[] | null> {
  const ids = uniq(profileIds);
  if (!ids.length) return [];
  try {
    return await fetchByKeyChunks<string, ProfileVisibilityRow>(
      ids, (b) => soc(admin, "profiles").select(VIS_COLS).in("public_profile_id", b));
  } catch (error) {
    console.error("social profile visibility read failed; hiding content", { error: errMsg(error) });
    return null;
  }
}
async function loadVisibleProfileIds(admin: SupabaseClient, profileIds: readonly string[], cache?: OptInLookupCache): Promise<Set<string>> {
  const rows = await fetchProfileVisibilityRows(admin, profileIds);
  return rows ? visibleOptedInProfileIds(admin, rows, cache) : new Set();
}
export async function resolveVisibleProfileIdsStrict(admin: SupabaseClient, profileIds: readonly string[], cache?: OptInLookupCache,
): Promise<Set<string>> {
  const rows = await fetchProfileVisibilityRows(admin, profileIds);
  if (rows === null) throw fail503(OPTIN_ERR);
  const lookupCache = cache ?? createOptInCache();
  const visible = await visibleOptedInProfileIds(admin, rows, lookupCache);
  assertOptIn(lookupCache);
  return visible;
}
/** Only badges whose chip is on right now: a stored badge can outlive its switch. Hidden when that cannot be read. */
async function sharedBadges(admin: SupabaseClient, profiles: readonly ProfileRow[], badges: readonly BadgeRow[]): Promise<BadgeRow[]> {
  const ownerOf = new Map(profiles.map((r) => [r.public_profile_id, r.user_id]));
  const owners = uniq(badges.flatMap((b) => ownerOf.get(b.public_profile_id) ?? []));
  if (!owners.length) return [];
  try {
    const rows = await fetchByKeyChunks<string, { user_id: string; metric: string }>(
      owners, (b) => admin.from("social_metric_consents").select("user_id,metric").in("user_id", b).eq("enabled", true));
    const on = new Set(rows.map((r) => `${r.user_id}:${r.metric}`));
    return badges.filter((b) => on.has(`${ownerOf.get(b.public_profile_id)}:${b.metric}`));
  } catch (error) {
    console.error("badge consent check failed; hidden", { error: errMsg(error) });
    return [];
  }
}
/**
 * Whose weight badge this viewer can see. The owner must be allowed to show one, and it must be recent. Another person
 * sees it only when they share their own and have no health answer that turns it off.
 */
async function weightSharingProfiles(admin: SupabaseClient, profiles: readonly ProfileRow[], badges: readonly BadgeRow[],
  viewerProfileId?: string | null): Promise<Set<string>> {
  const today = isoDateIn("Etc/GMT+12"), oldest = addIsoDays(today, -WEIGHT_BADGE_MAX_AGE_DAYS);
  const withWeight = new Set(badges.filter((b) => b.metric === "weight_milestone" && b.label === WEIGHT_BADGE_LABEL && b.as_of >= oldest)
    .map((b) => b.public_profile_id));
  const owners = profiles.filter((r) => withWeight.has(r.public_profile_id));
  if (!owners.length) return new Set();
  try {
    let viewerUserId: string | null = null;
    if (viewerProfileId && owners.some((r) => r.public_profile_id !== viewerProfileId)) {
      const [viewer] = await socByKeys<{ user_id: string }>(admin, "profiles", [viewerProfileId],
        (q, b) => q.select("user_id").in("public_profile_id", b), "Could not load the viewer.");
      const { data, error } = await admin.from("social_metric_consents").select("user_id")
        .eq("user_id", viewer?.user_id ?? "").eq("metric", "weight_milestone").eq("enabled", true);
      if (error) throw error;
      viewerUserId = data?.length ? viewer.user_id : null;
    }
    const allowed = await readWeightSharingAllowed(admin, [...owners.map((r) => r.user_id), ...(viewerUserId ? [viewerUserId] : [])], today);
    const seesOthers = viewerUserId !== null && allowed.has(viewerUserId);
    return new Set(owners.filter((r) => allowed.has(r.user_id) && (seesOthers || r.public_profile_id === viewerProfileId))
      .map((r) => r.public_profile_id));
  } catch (error) {
    console.error("weight badge check failed; hidden", { error: errMsg(error) });
    return new Set();
  }
}
function tallyEngagement(reactions: readonly ReactionRow[], comments: readonly { post_id: string; author_profile_id?: string }[],
  viewerProfileId: string, visibleIds: ReadonlySet<string> | null) {
  const [likes, saves, coms] = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
  const [viewerLiked, viewerSaved] = [new Set<string>(), new Set<string>()];
  for (const r of reactions) {
    if (visibleIds && !visibleIds.has(r.viewer_profile_id)) continue;
    const isLike = r.kind === "like";
    if (!isLike && r.kind !== "save_recipe") continue;
    inc(isLike ? likes : saves, r.post_id);
    if (r.viewer_profile_id === viewerProfileId) (isLike ? viewerLiked : viewerSaved).add(r.post_id);
  }
  for (const c of comments) {
    if (!visibleIds || !c.author_profile_id || visibleIds.has(c.author_profile_id)) inc(coms, c.post_id);
  }
  return { likes, saves, coms, viewerLiked, viewerSaved };
}
const countsFor = (c: ReturnType<typeof tallyEngagement>, id: string): PostCounts => ({
  likeCount: c.likes.get(id) ?? 0, commentCount: c.coms.get(id) ?? 0, saveCount: c.saves.get(id) ?? 0,
  viewerLiked: c.viewerLiked.has(id), viewerSaved: c.viewerSaved.has(id),});
async function fetchPostEngagement(admin: SupabaseClient, postIds: readonly string[]) {
  if (!postIds.length) return { reactions: [] as ReactionRow[], comments: [] as { post_id: string; author_profile_id?: string }[] };
  const [reactions, comments] = await Promise.all([socChunked<ReactionRow>(admin, "post_reactions", postIds, (q, b) =>
      q.select("post_id,viewer_profile_id,kind").in("post_id", b).order("post_id").order("viewer_profile_id").order("kind"),
      "Could not load post reactions."), socChunked<{ post_id: string; author_profile_id?: string }>(admin, "comments", postIds, (q, b) =>
      q.select("post_id,author_profile_id").in("post_id", b).eq("status", "published").order("id"), "Could not load post comments."),]);
  return { reactions, comments };
}
async function hydrateProfilesCore(admin: SupabaseClient, profileIds: readonly string[], viewerProfileId?: string | null,
  options?: { cache?: OptInLookupCache; extraVisibilityProfileIds?: readonly string[]; preloadedProfileRows?: readonly ProfileRow[] },
): Promise<{ profiles: Map<string, SocialProfilePublic>; visibleIds: Set<string> }> {
  const uniqueIds = uniq(profileIds);
  const extraIds = uniq(options?.extraVisibilityProfileIds ?? []);
  const map = new Map<string, SocialProfilePublic>();
  if (!uniqueIds.length && !extraIds.length) return { profiles: map, visibleIds: new Set() };
  const preloaded = new Map((options?.preloadedProfileRows ?? []).map((r) => [r.public_profile_id, r]));
  const missingIds = uniqueIds.filter((id) => !preloaded.has(id));
  const [fetchedProfiles, badgeRows, followerRows, followingRows] = await Promise.all([
    socByKeys<ProfileRow>(admin, "profiles", missingIds, (q, b) => q.select(PROFILE_COLS).in("public_profile_id", b),
      "Could not load social profiles."), socChunked<BadgeRow>(admin, "profile_badges", uniqueIds, (q, b) =>
      q.select("public_profile_id,metric,label,display_value,window_label,as_of")
        .in("public_profile_id", b).order("public_profile_id").order("metric"), "Could not load profile badges."),
    loadFollowsBy(admin, uniqueIds, "following_profile_id", "Could not load follower counts."),
    loadFollowsBy(admin, uniqueIds, "follower_profile_id", "Could not load following counts."),]);
  const profileRows = [...uniqueIds.map((id) => preloaded.get(id)).filter((r): r is ProfileRow => Boolean(r)), ...fetchedProfiles];
  const loadedIds = new Set(profileRows.map((r) => r.public_profile_id));
  const unseenIds = uniq([
    ...extraIds, ...followerRows.map((r) => r.follower_profile_id), ...followingRows.map((r) => r.following_profile_id),
  ]).filter((id) => !loadedIds.has(id));
  const extraVis = unseenIds.length ? await fetchProfileVisibilityRows(admin, unseenIds) : [];
  if (extraVis === null) throw fail503(OPTIN_ERR);
  const visibleIds = await visibleOptedInProfileIds(admin, [...profileRows, ...extraVis], options?.cache);
  const visibleRows = profileRows.filter((r) => visibleIds.has(r.public_profile_id));
  const shared = await sharedBadges(admin, visibleRows, badgeRows);
  const weightAllowed = await weightSharingProfiles(admin, visibleRows, shared, viewerProfileId);
  const badgesByProfile = new Map<string, FlexChip[]>();
  for (const r of shared) {
    if (r.metric === "weight_milestone" && !weightAllowed.has(r.public_profile_id)) continue;
    pushTo(badgesByProfile, r.public_profile_id, {
      metric: r.metric, label: r.label, displayValue: r.display_value, windowLabel: r.window_label, asOf: r.as_of,});
  }
  const [followerCounts, followingCounts] = [new Map<string, number>(), new Map<string, number>()];
  const viewerFollows = new Set<string>();
  for (const r of followerRows) {
    if (!visibleIds.has(r.follower_profile_id)) continue;
    inc(followerCounts, r.following_profile_id);
    if (viewerProfileId && r.follower_profile_id === viewerProfileId) viewerFollows.add(r.following_profile_id);
  }
  for (const r of followingRows) {
    if (!r.following_profile_id || visibleIds.has(r.following_profile_id)) inc(followingCounts, r.follower_profile_id);
  }
  for (const r of visibleRows) {
    const id = r.public_profile_id;
    map.set(id, {...authorShell(r), followerCount: followerCounts.get(id) ?? 0, followingCount: followingCounts.get(id) ?? 0,
      ...(viewerProfileId ? { isFollowing: viewerFollows.has(id) } : {}), badges: badgesByProfile.get(id) ?? [],});
  }
  return { profiles: map, visibleIds };
}
export async function hydrateProfiles(
  admin: SupabaseClient, profileIds: readonly string[], viewerProfileId?: string | null, cache?: OptInLookupCache,
): Promise<Map<string, SocialProfilePublic>> {
  return (await hydrateProfilesCore(admin, profileIds, viewerProfileId, { cache })).profiles;
}
const buildPostShell = (row: SocialPostDbRow, author: SocialProfilePublic, counts: PostCounts): SocialPostView => ({
  id: row.id, author, kind: row.kind, caption: row.caption, mediaUrl: null, posterUrl: null,
  ...(mimeOfPath(row.media_path ?? "").startsWith("video/") ? { mediaIsVideo: true } : {}),
  mimeType: row.mime_type, durationSec: row.duration_sec, tribe: row.tribe, city: row.city,
  tags: Array.isArray(row.tags) ? row.tags : [], recipePayload: row.recipe_payload ?? null,
  ...(row.workout && { workout: row.workout }), mealCostCents: row.meal_cost_cents, spectrumScore: row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD,
  ...counts, createdAt: row.created_at,
  ...(row.updated_at && Date.parse(row.updated_at) > Date.parse(row.created_at) ? { edited: true } : {}),});
async function attachSignedUrls(admin: SupabaseClient, posts: SocialPostView[], rowById: ReadonlyMap<string, SocialPostDbRow>,
): Promise<SocialPostView[]> {
  return mapWithConcurrency(posts, 8, async (post) => {
    const row = rowById.get(post.id);
    if (!row || row.status !== "published") return post;
    const [mediaUrl, posterUrl] = await Promise.all([
      signSocialMediaUrl(admin, row.media_path, true), signSocialMediaUrl(admin, row.poster_path, true),]);
    return { ...post, mediaUrl, posterUrl };
  });
}
async function resolveAuthorsAndEngagement(
  admin: SupabaseClient, postIds: readonly string[], authorIds: readonly string[], viewerId: string,
  opts: { cache?: OptInLookupCache; prehydrated?: Map<string, SocialProfilePublic>; preloadedRows?: readonly ProfileRow[] }) {
  const { reactions, comments } = await fetchPostEngagement(admin, postIds);
  const extraIds = uniq([...reactions.map((r) => r.viewer_profile_id), ...comments.map((c) => c.author_profile_id ?? "")]);
  const missingAuthors = opts.prehydrated ? authorIds.filter((id) => !opts.prehydrated!.has(id)) : authorIds;
  if (!missingAuthors.length && opts.prehydrated) {
    const preIds = new Set(opts.prehydrated.keys());
    const extraNeeded = extraIds.filter((id) => !preIds.has(id));
    const extraVisIds = extraNeeded.length ? await resolveVisibleProfileIdsStrict(admin, extraNeeded, opts.cache) : [];
    const visibleIds = new Set([...preIds, ...extraVisIds]);
    return { profiles: opts.prehydrated, counts: tallyEngagement(reactions, comments, viewerId, visibleIds) };
  }
  const { profiles, visibleIds } = await hydrateProfilesCore(admin, authorIds, viewerId, {
    cache: opts.cache, extraVisibilityProfileIds: extraIds, preloadedProfileRows: opts.preloadedRows,});
  return { profiles, counts: tallyEngagement(reactions, comments, viewerId, visibleIds) };
}
async function hydratePosts(admin: SupabaseClient, rows: readonly SocialPostDbRow[], viewerProfileId: string,
  options: { signMedia: boolean; cache?: OptInLookupCache; prehydratedProfiles?: Map<string, SocialProfilePublic> },
): Promise<SocialPostView[]> {
  if (!rows.length) return [];
  const authorIds = uniq(rows.map((r) => r.author_profile_id));
  const { profiles, counts } = await resolveAuthorsAndEngagement(admin, rows.map((r) => r.id), authorIds, viewerProfileId,
    { cache: options.cache, prehydrated: options.prehydratedProfiles });
  const views = rows.flatMap((row) => {
    const author = row.status === "published" ? profiles.get(row.author_profile_id) : undefined;
    return author ? [buildPostShell(row, author, countsFor(counts, row.id))] : [];
  });
  return options.signMedia ? attachSignedUrls(admin, views, new Map(rows.map((r) => [r.id, r]))) : views;
}
/** The posts behind these ids that the viewer may see: published, from a visible author, with no block on either side.
 *  `authors` are people that this viewer may see, when all posts are theirs. */
export async function readVisiblePosts(admin: SupabaseClient, viewerId: string, ids: readonly string[], authors?: Map<string, SocialProfilePublic>,
): Promise<SocialPostView[]> {
  const [rows, blocked] = await Promise.all([
    socByKeys<SocialPostDbRow>(admin, "posts", ids, (q, b) => q.select(POST_COLS as "*").in("id", b).eq("status", "published"), "Could not load posts."),
    getMutualBlockedIds(admin, viewerId),
  ]);
  const cache = createOptInCache();
  const posts = await hydratePosts(admin, rows.filter((r) => !blocked.has(r.author_profile_id)), viewerId,
    { signMedia: true, cache, prehydratedProfiles: authors });
  assertOptIn(cache);
  return posts;
}
async function fetchPublishedFeedCandidateRows(
  admin: SupabaseClient, targetCount: number, asOfIso: string | null, cheapest?: { maxCents?: number },
): Promise<SocialPostDbRow[]> {
  const out: SocialPostDbRow[] = [];
  const pageSize = Math.min(1000, targetCount);
  for (let offset = 0; offset < targetCount; offset += pageSize) {
    const to = Math.min(targetCount - 1, offset + pageSize - 1);
    let q = soc(admin, "posts").select(POST_COLS).eq("status", "published");
    if (asOfIso) q = q.lte("created_at", asOfIso);
    // The lowest prices of all posts, and not those of the newest ones.
    if (cheapest?.maxCents !== undefined) q = q.lte("meal_cost_cents", cheapest.maxCents);
    if (cheapest) q = q.order("meal_cost_cents");
    const data = await mustData(q.order("created_at", { ascending: false }).range(offset, to), "Could not load social feed.");
    const rows = (data ?? []) as unknown as SocialPostDbRow[];
    out.push(...rows);
    if (rows.length < to - offset + 1) break;
  }
  return out;
}
function matchesCircle(row: SocialPostDbRow, circle: CircleRow, memberIds: ReadonlySet<string>): boolean {
  // The circle promises a price, so it also holds for posts of its members.
  if (circle.slug === "under-8-meals") return typeof row.meal_cost_cents === "number" && row.meal_cost_cents <= 800;
  if (memberIds.has(row.author_profile_id) || (circle.tribe && row.tribe === circle.tribe)) return true;
  if (circle.slug === "fitness-routines") return row.kind === "routine" || (row.tags ?? []).some((t) => /fitness|workout|routine/.test(t));
  if (circle.slug === "high-protein-recipes") {
    return row.kind === "recipe" && ((row.recipe_payload?.proteinG ?? 0) >= 25 || (row.tags ?? []).some((t) => /protein/.test(t)));
  }
  return Boolean(circle.city);
}
export async function listFeedPosts(
  admin: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string; profile: SocialProfilePublic }, query: FeedQuery,
): Promise<{ items: SocialPostView[]; nextCursor: string | null; totalEligible: number }> {
  const viewerId = ctx.publicProfileId;
  const limit = clamp(query.limit ?? 20, 1, 50);
  const decoded = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !decoded) throw new HttpError(400, "invalid_cursor", "Invalid feed cursor.");
  const snapshotNowMs = decoded ? Date.parse(decoded.asOf) : Date.now();
  const [asOfIso, beforeId] = [decoded?.asOf ?? null, decoded?.beforeId ?? null];
  const asOfMs = asOfIso ? Date.parse(asOfIso) : null, byPrice = query.sort === "price";
  const hasText = query.q ? textMatcher(query.q) : null;
  const reactionIds = (kinds: string[], msg: string, until?: string) => socAll<{ post_id: string; created_at?: string }>(admin, "post_reactions", (q) => {
    const own = q.select("post_id,created_at").eq("viewer_profile_id", viewerId).in("kind", kinds);
    return (until ? own.lte("created_at", until) : own).order("post_id").order("kind");
  }, msg);
  const [blockedIds, followedIds, viewerCircles, hiddenRows, viewerLikeRows, allCircles, rawWindow] = await Promise.all([
    getMutualBlockedIds(admin, viewerId), getViewerFollowedIds(admin, viewerId),
    socAll<{ circle_id: string }>(admin, "circle_members", (q) =>
      q.select("circle_id").eq("public_profile_id", viewerId).order("circle_id"), "Could not load circle memberships."),
    reactionIds(["not_interested", "report"], "Could not load hidden posts."),
    // Likes raise posts with the same tags, so every page counts the same ones: those given before the first page.
    reactionIds(["like", "save_recipe"], "Could not load viewer reactions.", asOfIso ?? new Date(snapshotNowMs).toISOString()),
    socAll<CircleRow>(admin, "circles", (q) => q.select(CIRCLE_COLS).order("id"), "Could not load circles."),
    fetchPublishedFeedCandidateRows(admin, MAX_FEED_CANDIDATE_SCAN, asOfIso, byPrice ? { maxCents: query.maxCostCents } : undefined),]);
  // What the viewer reported or hid since the first page stays in the ranking, so the cursor's offset still counts the
  // same posts. It is left out of the page below.
  const hiddenIds = new Set(hiddenRows.map((r) => r.post_id));
  const rankHiddenIds = new Set(hiddenRows.filter((r) => asOfMs === null || !(Date.parse(r.created_at ?? "") > asOfMs))
    .map((r) => r.post_id));
  // Older posts follow the newest ones. Nothing follows the cheapest ones.
  const hasMoreUnscanned = !byPrice && rawWindow.length >= MAX_FEED_CANDIDATE_SCAN;
  const oldestScanned = rawWindow.at(-1) ?? null;
  const circleById = new Map(allCircles.map((c) => [c.id, c]));
  const joinedCircleCities = viewerCircles.map((r) => circleById.get(r.circle_id)?.city).filter((c): c is string => Boolean(c));
  let effectiveCityFilter = query.city;
  let inCityCircle = (_row: SocialPostDbRow, _authorCity: string | null): boolean => true;
  let candidateRows = rawWindow.filter((row) => {
    if (blockedIds.has(row.author_profile_id)) return false;
    if (query.maxCostCents !== undefined && (row.meal_cost_cents ?? Infinity) > query.maxCostCents) return false;
    if (query.pick || hasText) {
      const post = { ...row, tags: row.tags ?? [], recipePayload: row.recipe_payload };
      if ((query.pick && !matchesPick(post, query.pick)) || (hasText && !hasText(post))) return false;
    }
    if (asOfMs !== null && Number.isFinite(asOfMs)) {
      const createdMs = Date.parse(row.created_at);
      if (Number.isFinite(createdMs) && (createdMs > asOfMs || (beforeId && createdMs === asOfMs && row.id >= beforeId))) return false;
    }
    return true;
  });
  if (query.circle) {
    const needle = norm(query.circle);
    const matched = allCircles.find((c) => c.id.toLowerCase() === needle || c.slug.toLowerCase() === needle);
    if (!matched) return { items: [], nextCursor: null, totalEligible: 0 };
    const members = await socAll<{ public_profile_id: string }>(admin, "circle_members", (q) =>
      q.select("public_profile_id").eq("circle_id", matched.id).order("public_profile_id"), "Could not load circle members.");
    const memberIds = new Set(members.map((m) => m.public_profile_id));
    if (matched.city && !effectiveCityFilter) effectiveCityFilter = matched.city;
    candidateRows = candidateRows.filter((row) => matchesCircle(row, matched, memberIds));
    // matchesCircle lets every post into a city circle, and a typed city replaces the circle's own in the ranker.
    // The circle's city is checked below, because it can come from the author.
    if (matched.city && query.city) {
      inCityCircle = (row, authorCity) => citiesMatch(matched.city, row.city ?? authorCity) || matchesCircle(row, { ...matched, city: null }, memberIds);
    }
  }
  const optInCache = createOptInCache();
  const authorProfileRows = await socByKeys<ProfileRow>(admin, "profiles", uniq(candidateRows.map((r) => r.author_profile_id)),
    (q, b) => q.select(PROFILE_COLS).in("public_profile_id", b), "Could not load social profiles.");
  const visibleAuthorIds = await visibleOptedInProfileIds(admin, authorProfileRows, optInCache);
  assertOptIn(optInCache);
  const authorRowById = new Map(authorProfileRows.map((r) => [r.public_profile_id, r]));
  const visibleRows = candidateRows.filter((r) => visibleAuthorIds.has(r.author_profile_id)
    && inCityCircle(r, authorRowById.get(r.author_profile_id)?.city ?? null));
  const likedIds = new Set(viewerLikeRows.map((r) => r.post_id));
  const preferredTags = new Set<string>();
  for (const r of visibleRows) if (likedIds.has(r.id) && Array.isArray(r.tags)) for (const t of r.tags) preferredTags.add(t);
  const postIds = visibleRows.map((r) => r.id);
  const [engReactions, engComments, eventRows] = await Promise.all([
    socChunked<{ post_id: string; kind: string }>(admin, "post_reactions", postIds, (q, b) =>
      q.select("post_id,kind").in("post_id", b).order("post_id").order("viewer_profile_id").order("kind"),
      "Could not load feed reactions."),
    socChunked<{ post_id: string }>(admin, "comments", postIds, (q, b) =>
      q.select("post_id").in("post_id", b).eq("status", "published").order("id"), "Could not load feed comments."),
    socChunked<{ post_id: string; event_type: string; viewer_profile_id?: string; created_at?: string }>(admin, "feed_events", postIds,
      (q, b) => q.select("post_id,event_type,viewer_profile_id,created_at").in("post_id", b).order("id"),
      "Could not load feed engagement."),]);
  const rawCounts = tallyEngagement(engReactions.map((r) => ({ ...r, viewer_profile_id: "" })), engComments, viewerId, null);
  const evCounts = new Map<string, Record<string, number>>();
  for (const ev of eventRows) {
    if (asOfMs !== null && Number.isFinite(asOfMs) && ev.created_at) {
      const evMs = Date.parse(ev.created_at);
      const dupImp = ev.event_type === "impression" && ev.viewer_profile_id === viewerId && evMs >= asOfMs;
      if (Number.isFinite(evMs) && (evMs > asOfMs || dupImp)) continue;
    }
    const b = evCounts.get(ev.post_id) ?? {};
    b[ev.event_type] = (b[ev.event_type] ?? 0) + 1;
    evCounts.set(ev.post_id, b);
  }
  const candidates: CandidatePost[] = visibleRows.map((row) => {
    const ev = evCounts.get(row.id) ?? {};
    const counts = { ...countsFor(rawCounts, row.id), viewerLiked: false, viewerSaved: false };
    const score = row.spectrum_score ?? JADAS_SPECTRUM_PASS_THRESHOLD;
    return {post: buildPostShell(row, authorShell(authorRowById.get(row.author_profile_id)!), counts),
      status: row.status, authorIsAdult: true, completeCount: ev.complete ?? 0, impressionCount: ev.impression ?? 0,
      likeCount: counts.likeCount, saveCount: counts.saveCount, commentCount: counts.commentCount,
      followFromPostCount: ev.follow ?? 0, shareCount: ev.dm_share ?? 0,
      quickSkipCount: ev.quick_skip ?? 0, notInterestedCount: ev.not_interested ?? 0,
      authorQualityPrior: clamp(score / 100, 0, 1), coEngagementScore: 0,};
  });
  const ranked = rankSocialFeed({viewer: {publicProfileId: viewerId, tribe: ctx.profile.tribe, city: ctx.profile.city, joinedCircleCities,
      followedIds, blockedIds, hiddenPostIds: rankHiddenIds,
      seenPostIds: new Set(), preferredTags,},
    candidates, nowMs: snapshotNowMs, tribeFilter: query.filter, cityFilter: effectiveCityFilter,
    tagFilter: query.tag, cursor: query.cursor, limit,
    search: byPrice ? "cheapest" : query.q || query.pick ? "best" : undefined,});
  let items: SocialPostView[] = [];
  const shown = ranked.items.filter((p) => !hiddenIds.has(p.id));
  if (shown.length) {
    const retAuthors = uniq(shown.map((p) => p.author.publicProfileId));
    const { profiles: authors, counts } = await resolveAuthorsAndEngagement(admin, shown.map((p) => p.id), retAuthors, viewerId, {
        cache: optInCache, preloadedRows: retAuthors.map((id) => authorRowById.get(id)).filter((r): r is ProfileRow => Boolean(r)),});
    assertOptIn(optInCache);
    const page = shown.flatMap((post) => {
      const author = authors.get(post.author.publicProfileId);
      return author ? [{ ...post, author, ...countsFor(counts, post.id) }] : [];
    });
    items = await attachSignedUrls(admin, page, new Map(visibleRows.map((r) => [r.id, r])));
    // A search is not a view in the feed. Counting it would push the posts that people look for down in every feed.
    if (!query.q && !query.pick && !byPrice) try {
      await soc(admin, "feed_events").insert(items.map((item) => ({viewer_profile_id: viewerId, post_id: item.id, event_type: "impression",
      })));
    } catch { /* Non-fatal. */ }
  }
  const nextCursor = ranked.nextCursor ?? (hasMoreUnscanned && oldestScanned ? encodeCursor({
        v: 1, offset: 0, asOf: oldestScanned.created_at, beforeId: oldestScanned.id,
        tailAuthors: items.slice(-2).map((p) => p.author.publicProfileId),}) : null);
  return { items, nextCursor, totalEligible: ranked.totalEligible };
}
/** One post with new media links, for a link that has expired. */
export async function readPost(admin: SupabaseClient, viewerProfileId: string, postId: string): Promise<SocialPostView> {
  const cache = createOptInCache();
  const { post } = await readPublishedPostWithCreator(admin, postId, viewerProfileId, cache);
  const [view] = await hydratePosts(admin, [post], viewerProfileId, { signMedia: true, cache });
  assertOptIn(cache);
  if (!view) throw postNotFound();
  return view;
}
export async function listPosts(admin: SupabaseClient, viewerProfileId: string,
  filters: { authorHandle?: string; kind?: PostKind; tribe?: Tribe; limit?: number },
  internal?: { cache?: OptInLookupCache; prehydratedProfiles?: Map<string, SocialProfilePublic>; authorProfileId?: string },
): Promise<SocialPostView[]> {
  const limit = clamp(filters.limit ?? 20, 1, 50);
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const optInCache = internal?.cache ?? createOptInCache();
  let authorIdFilter = internal?.authorProfileId ?? null;
  if (!authorIdFilter && filters.authorHandle) {
    const row = await loadVisibleHandle(admin, viewerProfileId, filters.authorHandle, blockedIds, optInCache);
    if (!row) return [];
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
    const batch = ((await mustData(q, "Could not load posts.")) ?? []) as unknown as SocialPostDbRow[];
    const nonBlocked = batch.filter((r) => !blockedIds.has(r.author_profile_id));
    if (nonBlocked.length) {
      if (authorIdFilter) visibleRows.push(...nonBlocked);
      else {
        const visibleAuthors = await resolveVisibleProfileIdsStrict(admin, nonBlocked.map((r) => r.author_profile_id), optInCache);
        for (const r of nonBlocked) {
          if (visibleAuthors.has(r.author_profile_id)) { visibleRows.push(r); if (visibleRows.length >= limit) break; }
        }
      }
    }
    if (batch.length < to - offset + 1) break;
  }
  const hydrated = await hydratePosts(admin, visibleRows.slice(0, limit), viewerProfileId, {
    signMedia: true, cache: optInCache, prehydratedProfiles: internal?.prehydratedProfiles,});
  assertOptIn(optInCache);
  return hydrated;
}
export async function loadProfileByHandle(admin: SupabaseClient, viewerProfileId: string, rawHandle: string,
): Promise<{ profile: SocialProfilePublic; posts: SocialPostView[] } | null> {
  const cleanHandle = norm(rawHandle);
  if (!/^[a-z0-9_]{3,24}$/.test(cleanHandle)) return null;
  const row = await loadVisibleHandle(admin, viewerProfileId, cleanHandle);
  if (!row) return null;
  const optInCache = createOptInCache();
  const profilesMap = await hydrateProfiles(admin, [row.public_profile_id], viewerProfileId, optInCache);
  const profile = profilesMap.get(row.public_profile_id);
  if (!profile) return null;
  const posts = await listPosts(admin, viewerProfileId, { authorHandle: cleanHandle, limit: 24 },
    { cache: optInCache, prehydratedProfiles: profilesMap, authorProfileId: row.public_profile_id });
  return { profile, posts };
}
const CREATE_NS = "6a0c1f52-7d8e-4c39-b1a4-2f9e5d7c8b10";
/** A repeated request gets the same row id, so it finds the first row and adds no second one. */
export const createId = async (kind: "club" | "challenge" | "event" | "post", profileId: string, requestId?: string): Promise<string> =>
  requestId ? uuidV5(CREATE_NS, `${kind}:${profileId}:${requestId}`) : randomUUID();
type AuthorContext = AdultSocialContext & { publicProfileId: string; profile: SocialProfilePublic };
async function viewOwnPost(admin: SupabaseClient, ctx: AuthorContext, row: SocialPostDbRow): Promise<SocialPostView> {
  try {
    const [hydrated] = await hydratePosts(admin, [row], ctx.publicProfileId, { signMedia: true, cache: createOptInCache([ctx.userId]) });
    if (hydrated) return hydrated;
  } catch (error) {
    console.error("own post could not be re-read; answering from the stored row", { error: errMsg(error) });
  }
  return (await attachSignedUrls(admin, [buildPostShell(row, ctx.profile, emptyCounts())], new Map([[row.id, row]])))[0];
}
/** Every text of a post that its readers see. */
const postText = ({ caption, city, tags, recipe_payload: rp }: ReturnType<typeof typedColumns>, workout: SharedWorkout | null | undefined): string => [
  caption, city ?? "", tags.map((t) => `#${t}`).join(" "), ...(rp ? [rp.title, ...(rp.ingredients ?? []).map((i) => i.name), ...(rp.steps ?? []), rp.credit?.name ?? "", rp.credit?.url ?? ""] : []), ...(workout ? workoutLines(workout) : []),
].map((s) => s.trim()).filter(Boolean).join("\n");
/** What the author typed, as the table stores it. */
const typedColumns = (input: Pick<CreatePostInput, "caption" | "tribe" | "city" | "tags" | "recipePayload" | "mealCostCents">) => ({
  caption: input.caption.trim(), tribe: input.tribe, city: input.city ? input.city.trim().slice(0, 60) || null : null,
  tags: normalizeSocialTags(input.tags), recipe_payload: input.recipePayload ?? null,
  meal_cost_cents: typeof input.mealCostCents === "number" ? Math.round(input.mealCostCents) : null,
});
export async function createPublishedPost(
  admin: SupabaseClient, ctx: AuthorContext, input: CreatePostInput,
): Promise<SocialPostView> {
  const authorId = ctx.publicProfileId;
  let mediaPath = input.mediaPath ? assertOwnedMediaPath(authorId, input.mediaPath, "mediaPath") : null;
  let posterPath = input.posterPath ? assertOwnedMediaPath(authorId, input.posterPath, "posterPath") : null;
  if ((input.kind === "photo" || input.kind === "video") && !mediaPath) {
    throw new HttpError(400, "media_required", "Photo and video posts require uploaded media.");
  }
  const postId = await createId("post", authorId, input.requestId);
  const savedRow = async () => await mustData(soc(admin, "posts").select(POST_COLS).eq("id", postId).eq("author_profile_id", authorId).maybeSingle(),
    "Could not check for an earlier request.") as SocialPostDbRow | null;
  const answerWith = async (row: SocialPostDbRow): Promise<SocialPostView> => {
    if (row.status === "removed") throw new HttpError(409, "post_removed", "That post was taken down. Publish again to post it anew.");
    if (row.status === "rejected") throw new HttpError(409, "post_moderated", "That post was removed by moderation.");
    return viewOwnPost(admin, ctx, row);
  };
  const saved = input.requestId ? await savedRow() : null;
  if (saved) {
    // Each press uploads the photo again, as it came from the phone. No post shows that one.
    await removeSpareUploads(admin, authorId, ctx.profileRow?.avatar_path, uniq([mediaPath, posterPath]));
    return answerWith(saved);
  }
  let insertedRow: SocialPostDbRow;
  // Only files this request took in are cleaned up: until then the name can belong to a published post or another request.
  const taken: string[] = [];
  try {
    const isVideo = mediaPath !== null && storedVideo(mediaPath, input.kind, input.mimeType);
    const samePoster = posterPath !== null && posterPath === mediaPath;
    if (samePoster && isVideo) throw new HttpError(400, "media_kind_mismatch", "The picture of a video has to be a photo.");
    await refusePublishedMedia(admin, authorId, ctx.profileRow?.avatar_path, uniq([mediaPath, posterPath]));
    const frames: ModerateMediaImage[] = [];
    const seen = new Set<string>();
    const addFrame = (f: ModerateMediaImage | null) => {
      if (!f) return;
      const key = `${f.mimeType}:${f.dataBase64}`;
      if (!seen.has(key)) { seen.add(key); frames.push(f); }
    };
    // Always moderate stored media bytes; client preview frames cannot bypass moderation. A video's own frames come from the client.
    const take = async (path: string, video: boolean) => {
      const own = await takeUpload(admin, path, video, taken);
      if (video) return own;
      addFrame({ mimeType: own.type, dataBase64: Buffer.from(own.bytes).toString("base64") });
      // The same picture sent again as a preview is not reviewed twice.
      seen.add(`${own.type}:${Buffer.from(await own.sent.arrayBuffer()).toString("base64")}`);
      return own;
    };
    const media = mediaPath ? await take(mediaPath, isVideo) : null;
    if (media) mediaPath = media.path;
    if (posterPath) posterPath = samePoster ? mediaPath : (await take(posterPath, false)).path;
    for (const raw of input.previewFramesBase64 ?? []) {
      addFrame(parseBase64Frame(raw, isVideo ? "image/jpeg" : input.mimeType));
    }
    if ((mediaPath || input.kind === "photo" || input.kind === "video") && !frames.length) {
      await recordModerationAudit(admin, {
        subjectType: "media", subjectId: postId, spectrumScore: null, passed: false, domainOk: true, visualOk: false,
        reasonCodes: ["media_frames_required"],});
      throw new HttpError(400, "media_frames_required", "Media posts require at least one image frame for safety review.");
    }
    const typed = typedColumns(input);
    const textMod = await moderateAndAuditText(admin, {
      subjectType: "post", subjectId: postId, text: postText(typed, input.workout), kind: "post", userId: ctx.userId,});
    const mediaMod = frames.length ? await runAuditedModeration(admin, "media", postId, () =>
          moderateSocialMedia({ images: frames, caption: input.caption, isAdultUser: true, userId: ctx.userId })) : textMod;
    const { data, error } = await soc(admin, "posts").insert({
      id: postId, author_profile_id: authorId, kind: input.kind, ...typed, workout: input.workout ?? null, media_path: mediaPath,
      poster_path: posterPath, mime_type: media?.type ?? input.mimeType ?? null,
      duration_sec: typeof input.durationSec === "number" ? Math.round(input.durationSec) : null,
      status: "published", spectrum_score: Math.min(textMod.spectrumScore, mediaMod.spectrumScore),
    }).select(POST_COLS).single();
    if (error || !data) {
      // The post can be there: another request with this id was first, or the database saved it and its answer was lost.
      const row = await savedRow().catch((cause: unknown) => { taken.length = 0; throw cause; });
      // Without a code from the database, the post can still arrive. The nightly sweep takes files that no post shows, but nothing brings back the photo of a post.
      if (!row && !error?.code) taken.length = 0;
      if (!row) throw fail503("Could not publish post.");
      await removeQuarantinedMedia(admin, taken.splice(0).filter((path) => path !== row.media_path && path !== row.poster_path));
      return await answerWith(row);
    }
    insertedRow = data as unknown as SocialPostDbRow;
  } catch (err) {
    await removeQuarantinedMedia(admin, taken);
    throw err;
  }
  return viewOwnPost(admin, ctx, insertedRow);
}
export type EditPostInput = Partial<Pick<CreatePostInput, "caption" | "tribe" | "city" | "tags" | "recipePayload" | "mealCostCents">>;
/** The same content with every empty value left out, because the database orders keys in its own way and clients send null or nothing. */
const plainJson = (value: unknown): unknown => JSON.parse(JSON.stringify({ value }, (key, v: unknown) =>
  (v === null || (key === "servings" && v === 1) || (Array.isArray(v) && !v.length) ? undefined : v)));
/** The photo of a post, or the still of its video. Null when it has none: only the frames that came with a new video were reviewed then. */
async function storedImage(admin: SupabaseClient, row: SocialPostDbRow): Promise<ModerateMediaImage | null> {
  const path = row.poster_path ?? (row.media_path && !mimeOfPath(row.media_path).startsWith("video/") ? row.media_path : null);
  if (!path) return null;
  const blob = await admin.storage.from(SOCIAL_MEDIA_BUCKET).download(path).then(({ data }) => data as Blob | null, () => null);
  if (!blob) throw new HttpError(503, "storage_unavailable", "Could not check the photo with the new text. Please try again.");
  const { bytes, type } = await readUpload(blob, false);
  return { mimeType: type, dataBase64: Buffer.from(bytes).toString("base64") };
}
/** Changes what the author typed. A field that is left out stays. The kind, the photo or video and the workout always stay. */
export async function editOwnPost(admin: SupabaseClient, ctx: AuthorContext, postId: string, input: EditPostInput): Promise<SocialPostView> {
  const authorId = ctx.publicProfileId;
  const row = await mustData(soc(admin, "posts").select(POST_COLS).eq("id", postId).eq("author_profile_id", authorId).eq("status", "published")
    .maybeSingle(), "Could not load post.") as SocialPostDbRow | null;
  if (!row) throw postNotFound();
  const before = typedColumns({ caption: row.caption, tribe: row.tribe, city: row.city, tags: row.tags ?? [],
    recipePayload: row.recipe_payload, mealCostCents: row.meal_cost_cents });
  const next = typedColumns({
    caption: input.caption ?? row.caption, tribe: input.tribe ?? row.tribe, city: input.city === undefined ? row.city : input.city,
    tags: input.tags ?? row.tags ?? [], recipePayload: input.recipePayload === undefined ? row.recipe_payload : input.recipePayload,
    mealCostCents: input.mealCostCents === undefined ? row.meal_cost_cents : input.mealCostCents,
  });
  if (isDeepStrictEqual(plainJson(before), plainJson(next))) return viewOwnPost(admin, ctx, row);
  // A text that fails the review throws here, and the post stays as it was.
  const review = await moderateAndAuditText(admin, {
    subjectType: "post", subjectId: postId, text: postText(next, row.workout), kind: "post", userId: ctx.userId });
  // A caption can say something else next to the photo than it says by itself.
  const image = next.caption === before.caption ? null : await storedImage(admin, row);
  const seen = image && await runAuditedModeration(admin, "media", postId, () =>
    moderateSocialMedia({ images: [image], caption: next.caption, isAdultUser: true, userId: ctx.userId }));
  // The first review also saw what is not looked at again, so an edit never raises the score. A post that was taken down in the
  // meantime stays down, and one that was changed in the meantime keeps that change.
  const saved = await mustData(soc(admin, "posts").update({
    ...next, spectrum_score: Math.min(review.spectrumScore, seen?.spectrumScore ?? 100, row.spectrum_score ?? 100), updated_at: new Date().toISOString(),
  }).eq("id", postId).eq("author_profile_id", authorId).eq("status", "published").eq("updated_at", row.updated_at).select(POST_COLS).maybeSingle(), "Could not save the changes.") as SocialPostDbRow | null;
  if (!saved) throw new HttpError(409, "post_changed", "This post changed in the meantime. Open it again to change it.");
  return viewOwnPost(admin, ctx, saved);
}
export async function withdrawOwnPost(
  admin: SupabaseClient, userId: string, postId: string,
): Promise<{ ok: true; id: string; status: "removed" }> {
  const profileData = await mustData(soc(admin, "profiles").select("public_profile_id").eq("user_id", userId).maybeSingle(),
    "Could not verify post ownership.");
  const authorProfileId = (profileData as { public_profile_id?: string } | null)?.public_profile_id ?? null;
  if (!authorProfileId) throw postNotFound();
  const updated = await mustData(soc(admin, "posts").update({ status: "removed", updated_at: new Date().toISOString() })
    .eq("id", postId).eq("author_profile_id", authorProfileId).in("status", [...WITHDRAWABLE_STATUSES]).select("id,status"),
    "Could not withdraw post.");
  if (((updated ?? []) as unknown[]).length) return { ok: true, id: postId, status: "removed" };
  const existing = (await mustData(soc(admin, "posts").select("id,status").eq("id", postId)
    .eq("author_profile_id", authorProfileId).maybeSingle(), "Could not verify post state.") ?? null) as
    { id: string; status: SocialPostDbRow["status"] } | null;
  if (existing?.status === "removed") return { ok: true, id: postId, status: "removed" };
  if (existing?.status === "rejected") {
    throw new HttpError(409, "post_moderated", "This post was already removed by moderation and cannot be withdrawn.");
  }
  throw postNotFound();
}
export async function readPublishedPostWithCreator(admin: SupabaseClient, postId: string, viewerProfileId: string, cache?: OptInLookupCache,
): Promise<{ post: SocialPostDbRow; creator: PublishedPostCreator }> {
  const row = (await mustData(soc(admin, "posts").select(POST_COLS).eq("id", postId).maybeSingle(), "Could not load post.")
    ?? null) as SocialPostDbRow | null;
  if (!row || row.status !== "published" || (await getMutualBlockedIds(admin, viewerProfileId)).has(row.author_profile_id)) {
    throw postNotFound();
  }
  const author = (await mustData(soc(admin, "profiles").select(`${VIS_COLS},handle,display_name`)
    .eq("public_profile_id", row.author_profile_id).maybeSingle(), "Could not load post author.")) as unknown as
    (ProfileVisibilityRow & { handle?: string; display_name?: string }) | null;
  if (!author || !author.is_adult || !author.is_active || !author.user_id) throw postNotFound();
  // Opt-in read failure fails closed as 404 (indistinguishable from opted-out/unknown author).
  if (!(await visibleOptedInProfileIds(admin, [author], cache)).has(author.public_profile_id)) throw postNotFound();
  return { post: row, creator: { handle: String(author.handle ?? ""), displayName: String(author.display_name ?? "") } };
}
export function validPer100gMacros(nutrition: { protein: number; carbs: number; fat: number; kcal?: number | null } | null | undefined,
): ValidPer100g | null {
  if (!nutrition) return null;
  const { protein, carbs, fat, kcal } = nutrition;
  if ([protein, carbs, fat].some((v) => !Number.isFinite(v) || v < 0)) return null;
  const normKcal = typeof kcal === "number" && Number.isFinite(kcal) && kcal >= 0 ? kcal : macroKcal({ protein, carbs, fat });
  return { protein, carbs, fat, kcal: normKcal };
}
export const scaleMacros = (p: ValidPer100g, grams: number): AdaptMacros => {
  const s = grams / 100;
  return { kcal: round2(p.kcal * s), proteinG: round2(p.protein * s), carbsG: round2(p.carbs * s), fatG: round2(p.fat * s) };
};
export function matchAdmittedFact(name: string, facts: readonly AdmittedFact[]): { match: AdmittedFact | null; ambiguous: boolean } {
  const n = norm(name);
  const matches = facts.filter((f) => f.name !== null && norm(f.name) === n);
  return new Set(matches.map((m) => m.refId)).size > 1 ? { match: null, ambiguous: true } : pickUnique(matches.slice(0, 1));
}
export function matchAdmittedUniverseItem(name: string, admittedUniverseSet: ReadonlySet<string>, avoidSet: ReadonlySet<string>,
): { match: DbFood | null; ambiguous: boolean } {
  const n = norm(name);
  const matches: DbFood[] = [];
  for (const id of admittedUniverseSet) {
    const row = dbFood(id);
    if (row && !inAvoidFamily([row.name, row.sr], avoidSet) && (norm(row.name) === n || norm(row.sr) === n)) matches.push(row);
  }
  return pickUnique(matches);
}
export function resolveAdmittedIngredient(name: string, admission: ViewerAdmission): AdmittedIngredientMatch {
  const ambig = (): AdmittedIngredientMatch =>
    ({ ok: false, code: "ambiguous", reason: `${name} matches more than one food under your rules` });
  const miss = (): AdmittedIngredientMatch => ({ ok: false, code: "missing_nutrition", reason: `${name} is missing nutrition data` });
  const avoid = (): AdmittedIngredientMatch => ({ ok: false, code: "avoid", reason: `${name} is on your Avoid list` });
  if (inAvoidFamily([name, baseFoodName(name)], admission.families)) return avoid();
  const verdict = isPolicyBlocked(admission.policy, admission.flags, name, null, false);
  if (verdict.verdict === "blocked") {
    return { ok: false, code: "policy", reason: `${name} ${reasonFragment(verdict.reason).replace(/\.$/, "")}` };
  }
  const factMatch = matchAdmittedFact(name, admission.admittedFacts);
  if (factMatch.ambiguous) return ambig();
  if (factMatch.match) {
    const f = factMatch.match;
    if (f.name && inAvoidFamily([f.name], admission.families)) return avoid();
    const per100g = validPer100gMacros(f.nutrition as { protein: number; carbs: number; fat: number; kcal?: number | null } | null);
    if (!per100g) return miss();
    return { ok: true, per100g, foodRefId: f.refId, catalogRevisionId: f.catalogRevisionId, universeId: null, dbId: null, name };
  }
  const uniMatch = matchAdmittedUniverseItem(name, admission.admittedUniverseSet, admission.families);
  if (uniMatch.ambiguous) return ambig();
  if (uniMatch.match) {
    const per100g = validPer100gMacros(uniMatch.match.per100g);
    return per100g ? { ok: true, per100g, foodRefId: null, catalogRevisionId: null,
          universeId: `universe:${uniMatch.match.id}`, dbId: uniMatch.match.id, name: uniMatch.match.name } : miss();
  }
  return { ok: false, code: "unverified", reason: `${name} is not verified under your food rules` };
}
export async function resolveUniverseLookups(
  admin: SupabaseClient, userId: string, lookups: readonly UniverseItemLookup[], resolved: ResolvedRecipeItem[], suffix = "",
): Promise<void> {
  if (!lookups.length) return;
  const refs = await universeFoodRefs(admin, userId, lookups.map((u) => u.universeId));
  for (const item of lookups) {
    const ref = refs[item.universeId];
    if (!ref) throw new HttpError(422, "recipe_unverified", `${item.name} is not in your verified foods${suffix}`);
    resolved.push({ seq: item.seq, grams: item.grams, foodRefId: ref.foodRefId, catalogRevisionId: ref.catalogFoodRevisionId });
  }
}
const guardAdmission = async <T>(fn: () => Promise<T>, msg: string): Promise<T> => {
  try { return await fn(); } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(503, "admission_unavailable", msg);
  }
};
export async function loadViewerAdmission(client: SupabaseClient, userId: string, options: { buildSwapPool?: boolean } = {},
): Promise<ViewerAdmission> {
  const review = await guardAdmission(() => getRuleReviewStatus(client, userId), "Could not verify your rule review status.");
  if (review.required) throw new HttpError(409, "rule_review_required", "Confirm your dietary rule review first.");
  const RULE_ERR = "Your food rules could not be checked right now.";
  const [candidates, policy, avoidNames, membershipAvoids] = await guardAdmission(() => Promise.all([
    candidateFoods(client, userId), readPolicyProfile(client, userId, new Date()), readAvoidListNames(client, userId),
    fetchAllRows<{ name_norm: string }>((f, t) => client.from("food_membership_revisions").select("name_norm")
      .eq("user_id", userId).eq("status", "avoid").order("name_norm").range(f, t)),
  ]), RULE_ERR);
  const token = parseRulesToken(candidates.token);
  if (!token) throw new HttpError(503, "admission_unavailable", RULE_ERR);
  const families = avoidFamilies([...avoidNames, ...membershipAvoids.map((m) => m.name_norm)]);
  const flags = normalizePreferenceFlags(candidates.flags ?? []);
  const admittedRefSet = new Set(candidates.admittedRefIds);
  const rawFacts = (candidates.admittedFacts ?? []).filter((f) => admittedRefSet.has(f.refId));
  const admittedUniverseSet = new Set(candidates.admittedUniverseIds);
  if (!options.buildSwapPool) {
    return { token, policy, families, flags, admittedFacts: rawFacts, admittedUniverseSet, swapFacts: [], swapRefFoods: new Map() };
  }
  const safeFacts = rawFacts.filter((f) => f.name && !inAvoidFamily([f.name, baseFoodName(f.name)], families) &&
    isPolicyBlocked(policy, flags, f.name, f.refId, true).verdict !== "blocked");
  const refFoods = await guardAdmission(async () => {
    const swapData = await readSwapFoods(client, [], safeFacts);
    if (!sameRulesToken(await readRulesToken(client, userId), token)) {
      throw new HttpError(409, "rules_changed", "Your food rules just changed. Check again.");
    }
    return swapData.refs;
  }, RULE_ERR);
  const [swapFacts, swapRefFoods] = [[...safeFacts], new Map(refFoods)];
  const seenNames = new Set(safeFacts.map((f) => norm(f.name ?? "")));
  const seenKeys = new Set([...refFoods.values()].map((f) => f.graphKey).filter((k): k is string => Boolean(k)));
  for (const universeId of admittedUniverseSet) {
    const row = dbFood(universeId);
    if (!row || seenKeys.has(row.id) || seenNames.has(norm(row.name))) continue;
    if (inAvoidFamily([row.name, row.sr, baseFoodName(row.name)], families)) continue;
    const per100 = validPer100gMacros(row.per100g);
    if (!per100) continue;
    const refId = `universe:${row.id}`;
    swapFacts.push({refId, name: row.name, nutrition: { protein: per100.protein, carbs: per100.carbs, fat: per100.fat },
      kind: "user", catalogFoodId: null, catalogRevisionId: null,});
    swapRefFoods.set(refId, { identity: refId, graphKey: row.id, plate: ownPlateEvidence(row.name) });
    seenKeys.add(row.id); seenNames.add(norm(row.name));
  }
  return { token, policy, families, flags, admittedFacts: rawFacts, admittedUniverseSet, swapFacts, swapRefFoods };
}
async function readExistingRecipeDraft(admin: SupabaseClient, userId: string, recipeId: string,
  desiredItems: readonly ResolvedRecipeItem[], fallbackNutrition: AdaptMacros, checkItemsMatch: boolean,
): Promise<RecipePersistResult | null> {
  const unavail = (message: string): RecipePersistResult => ({ outcome: "unavailable", message });
  const rRes = await admin.from("recipes").select("id,name,rev,deleted_at").eq("id", recipeId).eq("user_id", userId).maybeSingle();
  if (rRes.error) return unavail("Could not check your saved recipes.");
  const recipe = (rRes.data ?? null) as { id: string; name: string; rev: number; deleted_at: string | null } | null;
  if (!recipe) return null;
  if (recipe.deleted_at) return { outcome: "conflict", reason: "deleted" };
  // Never delete existing live recipes or revisions as implicit repair.
  const revRes = await admin.from("recipe_revisions").select("id,nutrients_per_serving")
    .eq("recipe_id", recipeId).order("rev", { ascending: false }).limit(1).maybeSingle();
  if (revRes.error) return unavail("Could not check saved recipe revisions.");
  const rev = (revRes.data ?? null) as { id?: string; nutrients_per_serving?: Record<string, unknown> | null } | null;
  if (!rev?.id) return unavail("Saved recipe revision is unavailable. Try again.");
  const itRes = await admin.from("recipe_items").select("seq,food_ref_id,grams").eq("recipe_revision_id", rev.id);
  if (itRes.error) return unavail("Could not check saved recipe ingredients.");
  const existingItems = (itRes.data ?? []) as { seq?: unknown; food_ref_id?: unknown; grams?: unknown }[];
  if (!existingItems.length) return unavail("Saved recipe ingredients are unavailable. Try again.");
  if (checkItemsMatch) {
    const a = [...existingItems].sort((x, y) => Number(x.seq ?? 0) - Number(y.seq ?? 0));
    const b = [...desiredItems].sort((x, y) => x.seq - y.seq);
    const same = a.length === b.length && b.every((it, i) => Number(a[i].seq) === it.seq
      && String(a[i].food_ref_id ?? "") === it.foodRefId && Math.abs(Number(a[i].grams ?? NaN) - it.grams) < 0.01);
    if (!same) return { outcome: "conflict", reason: "mismatch" };
  }
  const s = rev.nutrients_per_serving ?? null;
  const numOr = (val: unknown, fb: number | null) => (typeof val === "number" && Number.isFinite(val) ? round2(val) : fb);
  return {outcome: "existing", recipeId, revisionId: rev.id, name: recipe.name, rev: recipe.rev, ingredientCount: existingItems.length, nutrition: s ? {
      kcal: numOr(s.energy_kcal, fallbackNutrition.kcal), proteinG: numOr(s.protein, fallbackNutrition.proteinG),
      carbsG: numOr(s.carbohydrate, fallbackNutrition.carbsG), fatG: numOr(s.fat_total, fallbackNutrition.fatG),} : fallbackNutrition,};
}
/** `null`: the read failed, so nobody knows. */
async function hasChangeLogRow(admin: SupabaseClient, userId: string, recipeId: string): Promise<boolean | null> {
  const { data, error } = await admin.from("change_log").select("seq").eq("user_id", userId).eq("entity", "recipes")
    .eq("entity_key", recipeId).limit(1).maybeSingle();
  return error ? null : Boolean(data);
}
/** Saves through the sync writer: a phone learns of a recipe only from the change log that `apply_sync_op` writes. */
export async function persistVerifiedRecipeDraft(admin: SupabaseClient, input: {
    client: SupabaseClient; userId: string; recipeId: string; name: string; items: readonly ResolvedRecipeItem[]; totalGrams: number;
    /** The items are for all servings, `displayNutrition` is for one. */
    servings: number; displayNutrition: AdaptMacros; checkItemsMatch: boolean;
  }): Promise<RecipePersistResult> {
  const readExisting = () => readExistingRecipeDraft(
    admin, input.userId, input.recipeId, input.items, input.displayNutrition, input.checkItemsMatch,
  );
  const existing = await readExisting();
  // A recipe saved before this writer was used has no change-log row, so no phone shows it. Writing it again adds the row.
  // Such a recipe is still at revision 1. A later one holds edits of the member, which a save must never replace.
  if (existing) {
    if (existing.outcome !== "existing" || existing.rev > 1) return existing;
    const logged = await hasChangeLogRow(admin, input.userId, input.recipeId);
    if (logged === null) return { outcome: "unavailable", message: "Could not check your saved recipes." };
    if (logged) return existing;
  }
  const { data, error } = await input.client.rpc("apply_sync_op", { p_user_id: input.userId, p_op: {
    op_id: crypto.randomUUID(), entity: "recipes", entity_id: input.recipeId, kind: existing ? "update" : "create", base_rev: existing?.rev ?? null,
    client_ts: new Date().toISOString(),
    payload: {
      id: input.recipeId, name: input.name, servings: input.servings, yield_grams: input.totalGrams > 0 ? input.totalGrams : null,
      items: input.items.map((it) => ({
        seq: it.seq, food_ref_id: it.foodRefId, qty: it.grams, unit: "g", grams: it.grams, state: "raw", food_revision_id: it.catalogRevisionId,
      })),
    },
  } });
  const status = error ? null : (data as { status?: string } | null)?.status;
  // "conflict" and "deleted" mean that the recipe changed after the read above, and the next read tells how. Any other answer wrote nothing.
  const stored = status === "applied" || status === "conflict" || status === "deleted" ? await readExisting() : null;
  const unchanged = existing && status !== "applied" && stored?.outcome === "existing" && stored.rev === existing.rev;
  if (!stored || unchanged) return { outcome: "unavailable", message: "Could not save this recipe." };
  return status === "applied" && !existing && stored.outcome === "existing" ? { ...stored, outcome: "created" } : stored;
}
/**
 * Marks the post as saved. The recipe is already in the account, so a failed write here is not a failed save:
 * the answer stays "saved" and the mark is tried again after the response.
 */
export async function markRecipeSaved(admin: SupabaseClient, viewerId: string, postId: string): Promise<void> {
  const mark = async () => {
    const { error } = await soc(admin, "post_reactions").upsert(
      { post_id: postId, viewer_profile_id: viewerId, kind: "save_recipe" }, { onConflict: "post_id,viewer_profile_id,kind" });
    return !error;
  };
  if (await mark()) return;
  afterResponse(async () => {
    await new Promise((done) => { setTimeout(done, MARK_RETRY_MS); });
    if (!(await mark())) console.error("social recipe saved, but the post was not marked as saved");
  });
}
export async function cloneRecipeToUserDraft(admin: SupabaseClient, userId: string, post: SocialPostDbRow, client: SupabaseClient = admin,
  options?: { authorVerifiedVisible?: boolean; removed?: string[] },
): Promise<{ recipeId: string; revisionId: string; name: string; ingredientCount: number }> {
  if (post.status !== "published" || (!options?.authorVerifiedVisible &&
    !(await loadVisibleProfileIds(admin, [post.author_profile_id])).has(post.author_profile_id))) throw postNotFound();
  const payload = post.recipe_payload;
  const title = payload?.title?.trim() ?? "";
  if (!payload || !title) throw new HttpError(400, "no_recipe_payload", "This post does not contain a recipe to save.");
  if (!Array.isArray(payload.ingredients) || !payload.ingredients.length) {
    throw new HttpError(422, "recipe_unverified", "This meal has no ingredients to save yet.");
  }
  const admission = await loadViewerAdmission(client, userId);
  const [resolvedItems, universeLookups]: [ResolvedRecipeItem[], UniverseItemLookup[]] = [[], []];
  let [p, c, f, k] = [0, 0, 0, 0];
  const servings = servingsOf(payload);
  for (let idx = 0; idx < payload.ingredients.length; idx += 1) {
    const ing = payload.ingredients[idx];
    const name = typeof ing?.name === "string" ? ing.name.trim() : "";
    if (!name) throw new HttpError(422, "recipe_unverified", "An ingredient in this meal is missing a name, so it was not saved.");
    if (typeof ing.grams !== "number" || !Number.isFinite(ing.grams) || ing.grams <= 0 || ing.grams > MAX_RECIPE_INGREDIENT_GRAMS) {
      throw new HttpError(422, "recipe_unverified", `${name} has no gram amount${UNVERIFIED_SUFFIX}`);
    }
    const grams = round2(ing.grams);
    const match = resolveAdmittedIngredient(name, admission);
    if (!match.ok) {
      throw new HttpError(422, match.code === "avoid" || match.code === "policy" ? "recipe_policy_blocked" : "recipe_unverified",
        `${match.reason}${UNVERIFIED_SUFFIX}`);
    }
    const s = grams / 100 / servings;
    p += match.per100g.protein * s; c += match.per100g.carbs * s; f += match.per100g.fat * s; k += match.per100g.kcal * s;
    if (match.universeId) universeLookups.push({ seq: idx, grams, universeId: match.universeId, name });
    else resolvedItems.push({ seq: idx, grams, foodRefId: match.foodRefId!, catalogRevisionId: match.catalogRevisionId });
  }
  // The foods were checked under these rules, so they must still hold when the recipe is written. This comes before the
  // lookups: the first use of a food adds a reference, and that moves the clock by itself.
  if (!sameRulesToken(await readRulesToken(client, userId), admission.token)) {
    throw new HttpError(409, "rules_changed", "Your food rules just changed. Try again.");
  }
  await resolveUniverseLookups(admin, userId, universeLookups, resolvedItems, UNVERIFIED_SUFFIX);
  resolvedItems.sort((a, b) => a.seq - b.seq);
  const saveCopy = async (copy: number): Promise<RecipePersistResult> => {
    const recipeId = await uuidV5(CLONE_NS, `${userId}:${post.id}${copy ? `:${copy}` : ""}`);
    if (options?.removed?.includes(recipeId)) return { outcome: "conflict", reason: "deleted" };
    return persistVerifiedRecipeDraft(admin, {
      client, userId, recipeId, name: title.slice(0, 120),
      items: resolvedItems, servings, totalGrams: round2(resolvedItems.reduce((sum, item) => sum + item.grams, 0)),
      displayNutrition: { kcal: round2(k), proteinG: round2(p), carbsG: round2(c), fatG: round2(f) }, checkItemsMatch: false,});
  };
  // A recipe that the member removed stays removed. Saving the meal again makes a new one.
  let result = await saveCopy(0);
  for (let copy = 1; copy < 20 && result.outcome === "conflict"; copy += 1) result = await saveCopy(copy);
  if (result.outcome === "conflict") {
    throw new HttpError(409, "request_id_conflict", "That saved recipe was removed or conflicts with an existing record.");
  }
  if (result.outcome === "unavailable") throw new HttpError(503, "recipe_clone_failed", result.message);
  return { recipeId: result.recipeId, revisionId: result.revisionId, name: result.name, ingredientCount: result.ingredientCount };
}
export async function blockProfile(admin: SupabaseClient, viewerId: string, targetId: string): Promise<void> {
  if (targetId === viewerId) throw new HttpError(400, "cannot_block_self", "You cannot block your own profile.");
  await mustOk(soc(admin, "blocks").upsert({ blocker_profile_id: viewerId, blocked_profile_id: targetId },
    { onConflict: "blocker_profile_id,blocked_profile_id" }), "Could not block account.");
  const orExpr = `and(follower_profile_id.eq.${viewerId},following_profile_id.eq.${targetId}),` +
    `and(follower_profile_id.eq.${targetId},following_profile_id.eq.${viewerId})`;
  await mustOk(soc(admin, "follows").delete().or(orExpr), "Could not clear follow relationship.");
}
export async function followProfile(admin: SupabaseClient, viewerId: string, targetId: string, on: boolean): Promise<void> {
  if (on && targetId === viewerId) throw new HttpError(400, "cannot_follow_self", "You cannot follow yourself.");
  await mustOk(on ? soc(admin, "follows").upsert({ follower_profile_id: viewerId, following_profile_id: targetId },
    { onConflict: "follower_profile_id,following_profile_id" })
    : soc(admin, "follows").delete().eq("follower_profile_id", viewerId).eq("following_profile_id", targetId),
  on ? "Could not follow author." : "Could not unfollow author.");
}
export async function interactWithPost(admin: SupabaseClient, client: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string },
  postId: string, input: PostInteractionInput): Promise<Record<string, unknown>> { const viewerId = ctx.publicProfileId;
  if (input.action === "block") {
    const rawPost = await mustData(soc(admin, "posts").select("author_profile_id,status").eq("id", postId).maybeSingle(),
      "Could not load post.") as { author_profile_id?: string; status?: string } | null;
    const targetId = rawPost?.status === "published" ? rawPost.author_profile_id : undefined;
    if (!targetId) throw postNotFound();
    if (targetId !== viewerId && !(await resolveVisibleProfileIdsStrict(admin, [targetId])).has(targetId)) throw postNotFound();
    await blockProfile(admin, viewerId, targetId);
    return { ok: true, action: "block", blockedProfileId: targetId };
  }
  const { post } = await readPublishedPostWithCreator(admin, postId, viewerId);
  const upsertRx = (kind: string, reason?: string | null) => mustOk(soc(admin, "post_reactions").upsert(
    { post_id: postId, viewer_profile_id: viewerId, kind, ...(reason !== undefined ? { reason } : {}) },
    { onConflict: "post_id,viewer_profile_id,kind" }), `Could not record ${kind}.`);
  const recordAndOk = async (action: "like" | "not_interested", extra: Record<string, unknown> = {},
  ) => { await upsertRx(action); await recordFeedEventNonFatal(admin, viewerId, postId, action); return { ok: true, action, ...extra }; };
  switch (input.action) {
    case "like": return recordAndOk("like", { liked: true });
    case "not_interested": return recordAndOk("not_interested");
    case "interested":
      await mustOk(soc(admin, "post_reactions").delete().eq("post_id", postId).eq("viewer_profile_id", viewerId).eq("kind", "not_interested"),
        "Could not show the post again.");
      // The ranking for everyone counts these events, so the ones of a hide that was taken back go too.
      await soc(admin, "feed_events").delete().eq("post_id", postId).eq("viewer_profile_id", viewerId).eq("event_type", "not_interested");
      return { ok: true, action: "interested" };
    case "unlike":
      await mustOk(soc(admin, "post_reactions").delete().eq("post_id", postId).eq("viewer_profile_id", viewerId).eq("kind", "like"),
        "Could not remove like.");
      return { ok: true, action: "unlike", liked: false };
    case "save_recipe": {
      const cloned = await cloneRecipeToUserDraft(admin, ctx.userId, post, client, { authorVerifiedVisible: true, removed: input.removed });
      await markRecipeSaved(admin, viewerId, postId); await recordFeedEventNonFatal(admin, viewerId, postId, "save_recipe");
      return { ok: true, action: "save_recipe", saved: true, cloned };
    }
    case "follow": await followProfile(admin, viewerId, post.author_profile_id, true);
      await recordFeedEventNonFatal(admin, viewerId, postId, "follow");
      return { ok: true, action: "follow", following: true, targetProfileId: post.author_profile_id };
    case "unfollow":
      await followProfile(admin, viewerId, post.author_profile_id, false);
      return { ok: true, action: "unfollow", following: false, targetProfileId: post.author_profile_id };
    case "report": await upsertRx("report", input.reason?.trim().slice(0, 200) || null); return { ok: true, action: "report" };
    case "watch_event": {
      const eventType = input.completed ? "complete" : input.watchMs < 1500 ? "quick_skip" : "watch";
      await recordFeedEventNonFatal(admin, viewerId, postId, eventType, Math.round(input.watchMs));
      return { ok: true, action: "watch_event", eventType };
    }
  }
}
export async function recordFeedEventNonFatal(admin: SupabaseClient, viewerProfileId: string, postId: string,
  eventType: "impression" | "watch" | "complete" | "quick_skip" | "like" | "save_recipe" | "comment" | "follow"
    | "dm_share" | "not_interested",
  watchMs?: number): Promise<void> { try {await soc(admin, "feed_events").insert({
      viewer_profile_id: viewerProfileId, post_id: postId, event_type: eventType,
      ...(typeof watchMs === "number" ? { watch_ms: Math.max(0, watchMs) } : {}),});
  } catch { /* Feed telemetry is non-fatal. */ }
}
export async function listPostComments(admin: SupabaseClient, viewerProfileId: string, postId: string, options?: { before?: string },
): Promise<SocialCommentView[]> {
  const postRow = await mustData(soc(admin, "posts").select("id,author_profile_id,status").eq("id", postId).maybeSingle(),
    "Could not load post.") as { id: string; author_profile_id: string; status: string } | null;
  if (!postRow || postRow.status !== "published") throw postNotFound();
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  if (blockedIds.has(postRow.author_profile_id)) throw postNotFound();
  let query = soc(admin, "comments").select(`${COMMENT_COLS},status`).eq("post_id", postId).eq("status", "published");
  if (options?.before) query = query.lt("created_at", options.before);
  const data = await mustData(query.order("created_at", { ascending: false }).limit(100), "Could not load comments.");
  const rows = ((data ?? []) as CommentDbRow[]).filter((r) => !blockedIds.has(r.author_profile_id)).reverse();
  const profiles = await hydrateProfiles(admin, [postRow.author_profile_id, ...rows.map((r) => r.author_profile_id)], viewerProfileId);
  if (!profiles.has(postRow.author_profile_id)) throw postNotFound();
  return rows.flatMap((r) => { const a = profiles.get(r.author_profile_id); return a ? [commentView(r, a)] : []; });
}
export async function createPostComment(
  admin: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string }, postId: string, body: string): Promise<SocialCommentView> {
  const optInCache = createOptInCache();
  const { post } = await readPublishedPostWithCreator(admin, postId, ctx.publicProfileId, optInCache);
  const commentId = randomUUID();
  const mod = await moderateAndAuditText(admin, {
    subjectType: "comment", subjectId: commentId, text: body, kind: "comment", parentTopic: post.caption, userId: ctx.userId,});
  const data = await mustSingleRow(soc(admin, "comments").insert({id: commentId, post_id: postId, author_profile_id: ctx.publicProfileId,
    body: body.trim(), spectrum_score: mod.spectrumScore, status: "published",
  }).select(COMMENT_COLS).single(), "Could not publish comment.");
  await recordFeedEventNonFatal(admin, ctx.publicProfileId, postId, "comment");
  optInCache.users.set(ctx.userId, true);
  const a = (await hydrateProfiles(admin, [ctx.publicProfileId], ctx.publicProfileId, optInCache)).get(ctx.publicProfileId);
  return commentView(data as CommentDbRow, a ?? fallbackAuthor(ctx.publicProfileId, ctx.profile), mod.spectrumScore);
}
async function visibleSharedPostIds(
  admin: SupabaseClient, sharedPostIds: readonly (string | null | undefined)[], blockedIds: ReadonlySet<string>, cache?: OptInLookupCache,
): Promise<Set<string>> {
  const ids = uniq(sharedPostIds);
  if (!ids.length) return new Set();
  let rows: { id: string; author_profile_id: string; status: string }[];
  try {
    rows = await fetchByKeyChunks<string, { id: string; author_profile_id: string; status: string }>(
      ids, (b) => soc(admin, "posts").select("id,author_profile_id,status").in("id", b));
  } catch (error) {
    console.error("social shared post visibility read failed; hiding shared post references", { error: errMsg(error) });
    return new Set();
  }
  const published = rows.filter((r) => r.status === "published" && !blockedIds.has(r.author_profile_id));
  if (!published.length) return new Set();
  const visibleAuthors = await loadVisibleProfileIds(admin, published.map((r) => r.author_profile_id), cache);
  return new Set(published.filter((r) => visibleAuthors.has(r.author_profile_id)).map((r) => r.id));
}
async function checkPeerVisible(
  admin: SupabaseClient, peer: ProfileVisibilityRow | undefined | null, inactiveErr: HttpError, missingErr: HttpError,
  optInCache?: OptInLookupCache): Promise<boolean> { if (!peer || !peer.is_active) throw inactiveErr;
  if (!peer.is_adult) throw new HttpError(403, "adult_required", DM_ADULT);
  if (!optInCache) return true;
  if (!(await visibleOptedInProfileIds(admin, [peer], optInCache)).has(peer.public_profile_id)) throw missingErr;
  return true;
}
async function readConversationPeers(admin: SupabaseClient, conversationId: string, viewerId: string, msg: string): Promise<string[]> {
  const members = await mustData(soc(admin, "conversation_members").select("profile_id").eq("conversation_id", conversationId), msg);
  const memberIds = ((members ?? []) as { profile_id: string }[]).map((m) => m.profile_id);
  if (!memberIds.includes(viewerId)) throw convNotFound();
  return memberIds.filter((id) => id !== viewerId);
}
export async function listConversations(admin: SupabaseClient, viewerProfileId: string,
): Promise<{ conversationId: string; peer: SocialProfilePublic; lastMessage: SocialMessageView | null; updatedAt: string }[]> {
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  const myMemberships = await socAll<{ conversation_id: string }>(admin, "conversation_members",
    (q) => q.select("conversation_id").eq("profile_id", viewerProfileId).order("conversation_id"), "Could not load conversations.");
  const convIds = myMemberships.map((m) => m.conversation_id);
  if (!convIds.length) return [];
  const [allConvs, memberRows] = await Promise.all([socByKeys<{ id: string; updated_at: string }>(admin, "conversations", convIds,
      (q, b) => q.select("id,updated_at").in("id", b), "Could not load conversation metadata."),
    socChunked<{ conversation_id: string; profile_id: string }>(admin, "conversation_members", convIds,
      (q, b) => q.select("conversation_id,profile_id").in("conversation_id", b).order("conversation_id").order("profile_id"),
      "Could not load conversation members."),]);
  const peerByConv = new Map<string, string>();
  for (const m of memberRows) if (m.profile_id !== viewerProfileId) peerByConv.set(m.conversation_id, m.profile_id);
  const candidateConvs = allConvs.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .filter((c) => { const p = peerByConv.get(c.id); return Boolean(p && !blockedIds.has(p)); });
  if (!candidateConvs.length) return [];
  const optInCache = createOptInCache();
  const profiles = await hydrateProfiles(admin, [viewerProfileId, ...uniq(candidateConvs.map((c) => peerByConv.get(c.id)))],
    viewerProfileId, optInCache);
  const visibleConvs = candidateConvs.filter((c) => { const p = peerByConv.get(c.id); return Boolean(p && profiles.has(p)); }).slice(0, 50);
  if (!visibleConvs.length) return [];
  const visibleConvIds = visibleConvs.map((c) => c.id);
  const recentBatch = ((await mustData(soc(admin, "messages").select(MSG_COLS).in("conversation_id", visibleConvIds)
    .order("created_at", { ascending: false }).limit(1000), "Could not load conversation previews.")) ?? []) as MessageDbRow[];
  const latestByConv = new Map<string, MessageDbRow>();
  for (const row of recentBatch) if (!latestByConv.has(row.conversation_id)) latestByConv.set(row.conversation_id, row);
  // If one busy thread filled the batch, fetch only the remaining uncovered threads.
  if (recentBatch.length >= 1000) {
    await mapWithConcurrency(visibleConvIds.filter((id) => !latestByConv.has(id)), 8, async (convId) => {
      const data = await mustData(soc(admin, "messages").select(MSG_COLS).eq("conversation_id", convId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle(), "Could not load conversation previews.");
      if (data) latestByConv.set(convId, data as MessageDbRow);
    });
  }
  const liveShared = await visibleSharedPostIds(admin, [...latestByConv.values()].map((r) => r.shared_post_id), blockedIds, optInCache);
  return visibleConvs.flatMap((conv) => {
    const peer = profiles.get(peerByConv.get(conv.id)!);
    if (!peer) return [];
    const last = latestByConv.get(conv.id);
    const lastMessage = last ? msgViewFor(last, profiles, liveShared) : null;
    return [{ conversationId: conv.id, peer, updatedAt: conv.updated_at, lastMessage }];
  });
}
export async function listConversationMessages(
  admin: SupabaseClient, viewerProfileId: string, conversationId: string, options?: { before?: string }): Promise<SocialMessageView[]> {
  const peerIds = await readConversationPeers(admin, conversationId, viewerProfileId, "Could not verify conversation access.");
  const blockedIds = await getMutualBlockedIds(admin, viewerProfileId);
  if (peerIds.some((id) => blockedIds.has(id))) throw new HttpError(403, "blocked", DM_UNAVAIL);
  if (!peerIds.length) throw new HttpError(403, "social_profile_inactive", DM_UNAVAIL);
  const partRows = ((await mustData(soc(admin, "profiles").select(VIS_COLS).in("public_profile_id", uniq([viewerProfileId, ...peerIds])),
    "Could not verify conversation participants.")) ?? []) as ProfileVisibilityRow[];
  const peerById = new Map(partRows.map((p) => [p.public_profile_id, p]));
  const inactiveErr = new HttpError(403, "social_profile_inactive", DM_UNAVAIL);
  for (const peerId of peerIds) await checkPeerVisible(admin, peerById.get(peerId), inactiveErr, convNotFound());
  const optInCache = createOptInCache();
  const visible = await visibleOptedInProfileIds(admin, partRows, optInCache);
  if (peerIds.some((id) => !visible.has(id))) throw convNotFound();
  let msgQuery = soc(admin, "messages").select(MSG_COLS).eq("conversation_id", conversationId);
  if (options?.before) msgQuery = msgQuery.lt("created_at", options.before);
  const msgRows = await mustData(msgQuery.order("created_at", { ascending: false }).limit(100), "Could not load messages.");
  await mustOk(soc(admin, "conversation_members").update({ last_read_at: new Date().toISOString() })
    .eq("conversation_id", conversationId).eq("profile_id", viewerProfileId), "Could not update read state.");
  const rows = ([...(msgRows ?? [])] as MessageDbRow[]).reverse();
  const profiles = await hydrateProfiles(admin, rows.map((r) => r.sender_profile_id), viewerProfileId, optInCache);
  const liveShared = await visibleSharedPostIds(admin, rows.map((r) => r.shared_post_id), blockedIds, optInCache);
  return rows.flatMap((r) => { const view = msgViewFor(r, profiles, liveShared); return view ? [view] : []; });
}
export async function sendDirectMessage(admin: SupabaseClient, ctx: AdultSocialContext & { publicProfileId: string },
  input: { conversationId?: string; recipientProfileId?: string; recipientHandle?: string; body: string; sharedPostId?: string | null },
): Promise<SocialMessageView> {
  const senderId = ctx.publicProfileId;
  const blockedIds = await getMutualBlockedIds(admin, senderId);
  let conversationId = input.conversationId ?? null;
  let recipientId = input.recipientProfileId ?? null;
  if (conversationId) {
    recipientId = (await readConversationPeers(admin, conversationId, senderId, "Could not verify conversation members."))[0] ?? null;
  } else if (!recipientId && input.recipientHandle) {
    recipientId = (await readProfileByHandle(admin, input.recipientHandle, "public_profile_id",
      "Could not resolve recipient."))?.public_profile_id ?? null;
  }
  if (!recipientId || recipientId === senderId) throw recipNotFound();
  if (blockedIds.has(recipientId)) throw new HttpError(403, "blocked", DM_UNAVAIL);
  const recipient = (await mustData(soc(admin, "profiles").select(VIS_COLS).eq("public_profile_id", recipientId).maybeSingle(),
    "Could not verify recipient.") ?? null) as ProfileVisibilityRow | null;
  const optInCache = createOptInCache();
  // Opt-in read failure fails closed as 404 (indistinguishable from opted-out/unknown recipient).
  await checkPeerVisible(admin, recipient, recipNotFound(), recipNotFound(), optInCache);
  if (input.sharedPostId) await readPublishedPostWithCreator(admin, input.sharedPostId, senderId, optInCache);
  await assertDmDeliveryAllowed(admin, senderId, recipientId);
  const messageId = randomUUID();
  const mod = await moderateAndAuditText(admin, {
    subjectType: "message", subjectId: messageId, text: input.body, kind: "dm", userId: ctx.userId,});
  if (!conversationId) conversationId = await findOrCreateConv(admin, senderId, recipientId);
  const nowIso = new Date().toISOString();
  const row = await mustSingleRow(soc(admin, "messages").insert({
    id: messageId, conversation_id: conversationId, sender_profile_id: senderId, body: input.body.trim(),
    shared_post_id: input.sharedPostId ?? null, spectrum_score: mod.spectrumScore,
  }).select(MSG_COLS).single(), "Could not send message.") as MessageDbRow;
  const [convUpd, readUpd] = await Promise.all([soc(admin, "conversations").update({ updated_at: nowIso }).eq("id", conversationId),
    soc(admin, "conversation_members").update({ last_read_at: nowIso }).eq("conversation_id", conversationId).eq("profile_id", senderId),]);
  if (convUpd.error || readUpd.error) throw fail503("Could not update conversation timestamps.");
  if (input.sharedPostId) await recordFeedEventNonFatal(admin, senderId, input.sharedPostId, "dm_share");
  optInCache.users.set(ctx.userId, true);
  const sender = (await hydrateProfiles(admin, [senderId], senderId, optInCache)).get(senderId) ?? fallbackAuthor(senderId, ctx.profile);
  return toMessageView(row, sender, row.shared_post_id);
}
export async function listCircles(admin: SupabaseClient, viewerProfileId: string): Promise<SocialCircle[]> {
  const [circles, memberRows] = await Promise.all([
    socAll<CircleRow>(admin, "circles", (q) => q.select(CIRCLE_COLS).order("name").order("id"), "Could not load circles."),
    socAll<{ circle_id: string; public_profile_id: string }>(admin, "circle_members",
      (q) => q.select("circle_id,public_profile_id").order("circle_id").order("public_profile_id"), "Could not load circle memberships."),
  ]);
  const visible = await loadVisibleProfileIds(admin, memberRows.map((r) => r.public_profile_id));
  const counts = new Map<string, number>();
  const joined = new Set<string>();
  for (const r of memberRows) {
    if (visible.has(r.public_profile_id)) inc(counts, r.circle_id);
    if (r.public_profile_id === viewerProfileId) joined.add(r.circle_id);
  }
  return circles.map((c) => ({ ...c, memberCount: counts.get(c.id) ?? 0, joined: joined.has(c.id) }));
}
export async function toggleCircleMembership(admin: SupabaseClient, viewerProfileId: string, circleKey: string, join: boolean,
): Promise<SocialCircle> {
  const circles = await socAll<CircleRow>(admin, "circles", (q) => q.select(CIRCLE_COLS).order("id"), "Could not load circle.");
  const needle = norm(circleKey);
  const circle = circles.find((c) => c.id.toLowerCase() === needle || c.slug.toLowerCase() === needle);
  if (!circle) throw fail404("circle_not_found", "Circle not found.");
  await mustOk(join ? soc(admin, "circle_members").upsert({ circle_id: circle.id, public_profile_id: viewerProfileId },
        { onConflict: "circle_id,public_profile_id" })
    : soc(admin, "circle_members").delete().eq("circle_id", circle.id).eq("public_profile_id", viewerProfileId),
    join ? "Could not join circle." : "Could not leave circle.");
  const found = (await listCircles(admin, viewerProfileId)).find((c) => c.id === circle.id);
  return found ?? { ...circle, memberCount: join ? 1 : 0, joined: join };
}
