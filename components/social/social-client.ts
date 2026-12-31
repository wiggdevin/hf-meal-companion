import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { formatUnknownError, formatUserError } from "@/lib/errors/user-message";
import type { AdaptPreviewResponse, AdaptSaveRequest, AdaptSaveResponse } from "@/lib/social/adapt-types";
import type { DiscoverPick } from "@/lib/social/discover";
import { allOps } from "@/lib/sync/idb";
import { announceQueued } from "@/lib/sync/outbox";
import { JADAS_QUALITY_GATE_MESSAGE, type BlockedPerson, type ChallengeMetricKind, type ClubFocus, type ClubMember, type DmPreferencesView, type FlexChip,
  type FlexMetric, type ModerationReportReason, type ModerationReportTargetKind, type ModerationReportView, type PostKind,
  type ChallengeCount, type ClubEventView, type ReviewAction, type ReviewList, type SocialChallengeView, type SocialCircle, type SocialClubView, type SocialCommentView, type SocialMessageView,
  type FoundPerson, type SocialPostView, type SocialProfilePublic, type Tribe } from "@/lib/social/types";

export class SocialApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly reasonCodes: string[] = []) {
    super(message); this.name = "SocialApiError";
  }
}
export const LAUNCH_RESTRICTED_COPY = "Comments and messages aren’t open yet.";
const REVOCATION_CODES = new Set(["adult_required", "adult_only", "social_opt_in_required", "social_profile_inactive"]);
export const isQualityGateError = (e: unknown): e is SocialApiError => e instanceof SocialApiError && e.code === "jadas_quality_gate";
export const isAdultRequiredError = (e: unknown): boolean =>
  e instanceof SocialApiError && (e.code === "adult_required" || e.code === "adult_only");
export const isSocialRevocationError = (e: unknown): e is SocialApiError =>
  e instanceof SocialApiError && e.status === 403 && REVOCATION_CODES.has(e.code);
export const socialErrMsg = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;
export const qualityOrErrMsg = (cause: unknown, fallback: string) =>
  isQualityGateError(cause) ? (cause.message || JADAS_QUALITY_GATE_MESSAGE) : socialErrMsg(cause, fallback);
export function classifyThreadError(cause: unknown, subject: string, fallback: string) {
  if (cause instanceof SocialApiError && cause.status === 403 && cause.code === "launch_restricted") {
    return { restricted: true as const };
  }
  if (isQualityGateError(cause)) return { restricted: false as const, message: cause.message || JADAS_QUALITY_GATE_MESSAGE };
  return { restricted: false as const, message: formatUnknownError(cause, { subject, fallback }) };
}
export function localIsoDate(offsetDays = 0): string {
  const d = new Date();
  if (offsetDays) d.setDate(d.getDate() + offsetDays);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const revokeListeners = new Set<(error: SocialApiError) => void>();
export const onSocialRevocation = (fn: (error: SocialApiError) => void) => {
  revokeListeners.add(fn); return () => { revokeListeners.delete(fn); };
};

export type SocialMeResponse = {
  adultVerified: boolean; hasProfile: boolean; tribe: Tribe | null; socialOptedIn: boolean;
  profile: SocialProfilePublic | null; avatarUrl: string | null;
  consents: Record<FlexMetric, boolean>; badges: FlexChip[];
  /** A health answer turns the weight badge off, so its switch is not offered. */
  weightBadgeOff?: boolean;
  /** Only for a person who acts on reports: how many things wait. Null when that could not be read. */
  reports?: number | null;
};
export type FeedTab = "for_you" | "sweet" | "salty" | "following";
export type PostList = "saved" | "liked" | "hidden";
export type SocialFeedResponse = { items: SocialPostView[]; nextCursor: string | null; totalEligible?: number; person?: SocialProfilePublic;
  club?: SocialClubView; members?: ClubMember[] };
export type ConversationSummary = {
  conversationId: string; peer: SocialProfilePublic; lastMessage: SocialMessageView | null; updatedAt: string;
};
export type PostInteractionInput =
  | { action: "like" | "unlike" | "save_recipe" | "follow" | "unfollow" | "not_interested" | "interested" | "block" }
  | { action: "report"; reason?: string }
  | { action: "watch_event"; watchMs: number; completed?: boolean };
export type ClubChallengeInput = {
  clubId: string; title: string; summary?: string; metricKind: ChallengeMetricKind; startsOn: string; endsOn: string;
  target?: number;
};
export type ClubEventInput = { clubId: string; title: string; place: string; note?: string; startsAt: string; timeZone: string };
type ErrPayload = { error?: string; code?: string; message?: string; reasonCodes?: string[] };

async function parseRes<T>(h: AccountHandle, res: Response): Promise<T> {
  if (res.ok) return accountJson<T>(h, res);
  const p = await accountJson<ErrPayload>(h, res).catch(() => null);
  const code = p?.error ?? p?.code ?? "social_error";
  const reasons = Array.isArray(p?.reasonCodes) ? p.reasonCodes : [];
  if (res.status === 422 && code === "jadas_quality_gate") {
    throw new SocialApiError(422, code, p?.message || JADAS_QUALITY_GATE_MESSAGE, reasons);
  }
  if (res.status === 403 && code === "launch_restricted") throw new SocialApiError(403, code, LAUNCH_RESTRICTED_COPY);
  const msg = res.status === 403 && (code === "adult_required" || code === "adult_only")
    ? (p?.message || "JADOS Community requires 18+ verification.")
    : formatUserError({
      status: res.status, code, message: p?.message, retryAfterHeader: res.headers.get("retry-after"),
      subject: "Community", fallback: "Something went wrong. Please try again.",
    });
  const err = new SocialApiError(res.status, code, msg, reasons);
  if (isSocialRevocationError(err)) { for (const fn of revokeListeners) { try { fn(err); } catch { /* ignore */ } } }
  throw err;
}

async function req<T>(path: string, budget: "prefs" | "search" | "propose" | "publish", method = "GET", body?: unknown): Promise<T> {
  const h = accountHandle();
  const init: RequestInit = method === "GET" ? { cache: "no-store" }
    : body === undefined ? { method }
      : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  return parseRes<T>(h, await accountFetch(h, path, init, { budget }));
}

function withQuery(base: string, entries: Record<string, string | number | boolean | null | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== null && v !== "" && v !== false) q.set(k, v === true ? "1" : String(v));
  }
  const qs = q.toString();
  return qs ? `${base}?${qs}` : base;
}

const postPath = (id: string, suffix = "") => `/api/social/posts/${encodeURIComponent(id)}${suffix}`;
const clubAct = <T>(action: string, data: Record<string, unknown>, budget: "prefs" | "propose" = "prefs") =>
  req<T>("/api/social/clubs", budget, "POST", { action, ...data });
const createIds = new Map<string, string>();
/** The safety check can take 20 s. The same draft keeps its request id until it is saved, so sending it again adds no second one. */
const createOnce = async <T>(draft: string, save: (requestId: string) => Promise<T>): Promise<T> => {
  const requestId = createIds.get(draft) ?? crypto.randomUUID();
  createIds.set(draft, requestId);
  try {
    const created = await save(requestId);
    createIds.delete(draft);
    return created;
  } catch (error) {
    if (error instanceof SocialApiError && error.code === "post_removed") createIds.delete(draft);
    throw error;
  }
};
const clubCreate = <T>(action: string, data: Record<string, unknown>): Promise<T> =>
  createOnce(JSON.stringify([action, data]), (requestId) => clubAct<T>(action, { ...data, requestId }, "propose"));

export const getSocialMe = () => req<SocialMeResponse>("/api/social/profile", "prefs");
export const saveSocialProfile = (input: {
  birthDate?: string; handle: string; displayName: string; bio?: string;
  tribe: Tribe; city?: string | null; consents?: Partial<Record<FlexMetric, boolean>>;
}) => req<SocialMeResponse>("/api/social/profile", "prefs", "PUT", input);
export const leaveSocialCommunity = () =>
  req<{ ok: boolean; socialOptedIn: boolean; consents: Record<FlexMetric, boolean> }>("/api/social/profile", "prefs", "DELETE");
export const getSocialFeed = (p: {
  club?: string; author?: string; list?: PostList; filter?: FeedTab; circle?: string; city?: string; tag?: string; maxCostCents?: number;
  q?: string; pick?: DiscoverPick; sort?: "price"; cursor?: string | null; limit?: number;
} = {}) => req<SocialFeedResponse>(withQuery("/api/social/feed", p), "search");
/** Without a text, the people this member follows. */
export const findPeople = (q: string) => req<{ people: FoundPerson[]; more: boolean }>(withQuery("/api/social/profiles", { q }), "search");
/** `left`: the clubs that a block took the viewer out of. */
export const actOnPerson = (handle: string, action: "follow" | "unfollow" | "block") =>
  req<{ ok: boolean; left?: string[] }>(`/api/social/profiles/${encodeURIComponent(handle)}`, "prefs", "POST", { action });
export const getBlockedPeople = () => req<{ people: BlockedPerson[] }>("/api/social/blocks", "prefs");
export const unblockPerson = (profileId: string) => req<{ ok: boolean }>(withQuery("/api/social/blocks", { profileId }), "prefs", "DELETE");
/** A media link lives for five minutes. Fails when the post can no longer be seen. */
export const getFreshMediaUrl = async (post: SocialPostView): Promise<string | null> =>
  (await req<{ post: SocialPostView }>(postPath(post.id), "search")).post.mediaUrl;
export const requestUploadUrl = (input: { mimeType: string; byteLength: number; durationSec?: number }) =>
  req<{ bucket: string; path: string; signedUrl: string; token: string | null }>("/api/social/media/upload-url", "prefs", "POST", input);
/** What the author types. */
export type PostText = {
  caption: string; tribe: Tribe; city?: string | null; tags?: string[]; mealCostCents?: number | null; recipePayload?: SocialPostView["recipePayload"];
};
/** The server reads and stores the whole photo or video here, and has it reviewed. */
export const createSocialPost = ({ file, ...input }: PostText & {
  kind: PostKind; workout?: SocialPostView["workout"];
  mediaPath?: string | null; posterPath?: string | null; mimeType?: string | null; file?: File | null; requestId?: string;
  durationSec?: number | null; previewFramesBase64?: string[];
}) => {
  const save = (requestId: string) => req<{ post: SocialPostView }>("/api/social/posts", "publish", "POST", { ...input, requestId });
  // A draft of the coach brings its own id, which stays the same after a reload.
  return input.requestId ? save(input.requestId) : createOnce(
    // Each try uploads the file under a new name, so the draft goes by the file on the phone.
    JSON.stringify(["post", { ...input, mediaPath: null, previewFramesBase64: null }, file && [file.name, file.size, file.lastModified]]), save);
};
/** What is left out stays as it is. */
export const editSocialPost = (id: string, text: Partial<PostText>) => req<{ post: SocialPostView }>(postPath(id), "publish", "PATCH", text);
export const withdrawSocialPost = (id: string) => req<{ ok: boolean; id: string; status: "removed" }>(postPath(id), "prefs", "DELETE");
/** The server wrote the recipe, so the phone pulls it now and not at its next sync. */
const thenSync = <T>(saved: T): T => { announceQueued(); return saved; };
/** The server may not know yet that a recipe was removed on this phone. The save names those, so it makes a new copy. */
export const interactPost = async (id: string, body: PostInteractionInput): Promise<Record<string, unknown>> => {
  if (body.action !== "save_recipe") return req(postPath(id, "/interact"), "prefs", "POST", body);
  const removed = (await allOps(accountHandle()).catch(() => []))
    .filter((op) => op.entity === "recipes" && op.kind === "delete").map((op) => op.entity_id).slice(-100);
  return thenSync(await req<Record<string, unknown>>(postPath(id, "/interact"), "prefs", "POST", { ...body, removed }));
};
export const getAdaptPreview = (id: string) => req<AdaptPreviewResponse>(postPath(id, "/adapt"), "search");
export const saveAdaptedMeal = (id: string, input: AdaptSaveRequest) =>
  req<AdaptSaveResponse>(postPath(id, "/adapt"), "prefs", "POST", input).then(thenSync);
export const getComments = (id: string) => req<{ items: SocialCommentView[] }>(postPath(id, "/comments"), "search");
export const postComment = (id: string, body: { body: string }) =>
  req<{ comment: SocialCommentView }>(postPath(id, "/comments"), "prefs", "POST", body);
export const sendMessage = (input: {
  conversationId?: string; recipientProfileId?: string; recipientHandle?: string; body: string; sharedPostId?: string | null;
}) => req<{ message: SocialMessageView }>("/api/social/messages", "prefs", "POST", input);
export const getCircles = () => req<{ circles: SocialCircle[] }>("/api/social/circles", "search");
export const toggleCircle = (circleId: string, join: boolean) =>
  req<{ circle: SocialCircle }>("/api/social/circles", "prefs", "POST", { circleId, join });
/** With `peerId`, the thread opened first is the one with that person, or none. `null` opens none. */
export async function getMessages(conversationId?: string, peerId?: string | null) {
  const list = () => req<{ conversations?: ConversationSummary[] }>("/api/social/messages", "search");
  const thread = (id: string) => req<{ conversationId?: string; messages?: SocialMessageView[] }>(
    `/api/social/messages?conversationId=${encodeURIComponent(id)}`, "search",
  );
  if (conversationId) {
    const [c, m] = await Promise.all([list(), thread(conversationId)]);
    return { conversations: c.conversations ?? [], messages: m.messages ?? [], activeConversationId: m.conversationId ?? conversationId };
  }
  const conversations = (await list()).conversations ?? [];
  const firstId = (peerId !== undefined ? conversations.find((c) => c.peer.publicProfileId === peerId) : conversations[0])?.conversationId ?? null;
  if (!firstId) return { conversations, messages: [], activeConversationId: null };
  const m = await thread(firstId);
  return { conversations, messages: m.messages ?? [], activeConversationId: m.conversationId ?? firstId };
}
export async function getClubs(p: { q?: string; focus?: ClubFocus; joinedOnly?: boolean; after?: string } = {}) {
  const url = withQuery("/api/social/clubs", { q: p.q, focus: p.focus, joined: p.joinedOnly, after: p.after });
  const d = await req<{ clubs?: SocialClubView[]; next?: string | null }>(url, "search");
  return { clubs: Array.isArray(d.clubs) ? d.clubs : [], next: d.next ?? null };
}
export const createSocialClub = (input: { name: string; description?: string; focus: ClubFocus; slug?: string }) =>
  clubCreate<{ club: SocialClubView }>("create_club", input);
export const joinSocialClub = (clubId: string) => clubAct<{ club: SocialClubView }>("join_club", { clubId });
export const leaveSocialClub = (clubId: string) => clubAct<{ ok: boolean; clubId: string }>("leave_club", { clubId });
export const createClubChallenge = (input: ClubChallengeInput) =>
  clubCreate<{ challenge: SocialChallengeView }>("create_challenge", input);
export const joinClubChallenge = (challengeId: string) => clubAct<{ challenge: SocialChallengeView }>("join_challenge", { challengeId });
export const leaveClubChallenge = (challengeId: string) =>
  clubAct<{ ok: boolean; challengeId: string }>("leave_challenge", { challengeId });
export const createClubEvent = (input: ClubEventInput) => clubCreate<{ event: ClubEventView }>("create_event", input);
export const joinClubEvent = (eventId: string) => clubAct<{ event: ClubEventView }>("join_event", { eventId });
export const leaveClubEvent = (eventId: string) => clubAct<{ ok: boolean }>("leave_event", { eventId });
export const cancelClubEvent = (eventId: string) => clubAct<{ event: ClubEventView }>("cancel_event", { eventId });
export const showChallengeCount = (challengeId: string, shown: boolean, key?: string) =>
  clubAct<{ ok: boolean; shown: boolean; showKey: string | null }>("show_count", { challengeId, shown, ...(shown && { key }) });
export const getChallengeCounts = (challenge: string) => req<{ counts: ChallengeCount[]; more: boolean }>(withQuery("/api/social/clubs", { challenge }), "search");
export const getDmPreferences = () => req<{ preferences: DmPreferencesView }>("/api/social/dm-preferences", "prefs");
export const saveDmPreferences = (input: {
  allowDmsFrom: DmPreferencesView["allowDmsFrom"]; dailyCap: number; cooldownSeconds: number;
}) => req<{ preferences: DmPreferencesView }>("/api/social/dm-preferences", "prefs", "PUT", input);
export const submitSafetyReport = (input: {
  targetKind: ModerationReportTargetKind; targetId: string; reason: ModerationReportReason; detail?: string;
}) => req<{ report: ModerationReportView; duplicate: boolean }>("/api/social/reports", "prefs", "POST", input);
export const getReports = (show: "open" | "closed", take: number) => req<ReviewList>(withQuery("/api/social/review", { show, take }), "search");
export const sendDecision = (input: { targetKind: ModerationReportTargetKind; targetId: string; action: ReviewAction; seen?: string }) =>
  req<{ ok: boolean }>("/api/social/review", "prefs", "POST", input);
const waitVideo = (v: HTMLVideoElement, ev: "onloadedmetadata" | "onseeked", ms: number, run: () => void) =>
  new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    v[ev] = () => { clearTimeout(t); resolve(true); };
    v.onerror = () => { clearTimeout(t); resolve(false); };
    run();
  });
/** Extracts representative JPEG keyframes from a video file for visual moderation. */
export async function extractVideoFrames(file: File, maxFrames = 3): Promise<string[]> {
  if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function" || maxFrames <= 0) return [];
  const url = URL.createObjectURL(file);
  const v = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "metadata" });
  try {
    if (!(await waitVideo(v, "onloadedmetadata", 5_000, () => { v.src = url; })) || !v.videoWidth || !v.videoHeight) return [];
    // A clip recorded in the browser states no length until it is played to the end, so jump there first.
    if (!Number.isFinite(v.duration) || v.duration <= 0) await waitVideo(v, "onseeked", 2_000, () => { v.currentTime = 1e7; });
    const known = [v.duration, v.currentTime].find((n) => Number.isFinite(n) && n > 0 && n < 1e7);
    const dur = known ?? 1, scale = Math.min(1, 480 / v.videoWidth);
    const canvas = Object.assign(document.createElement("canvas"), {
      width: Math.max(1, Math.round(v.videoWidth * scale)), height: Math.max(1, Math.round(v.videoHeight * scale)),
    });
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];
    const out: string[] = [];
    for (const f of [0.1, 0.5, 0.85].slice(0, maxFrames)) {
      const target = Math.max(0, Math.min(dur - 0.05, dur * f));
      if (!(await waitVideo(v, "onseeked", 2_000, () => { v.currentTime = target; }))) continue;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
      if (dataUrl.startsWith("data:image/")) out.push(dataUrl);
    }
    return out;
  } catch { return []; } finally { URL.revokeObjectURL(url); }
}
