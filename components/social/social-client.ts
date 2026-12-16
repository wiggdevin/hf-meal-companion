import {
  accountFetch,
  accountHandle,
  accountJson,
  type AccountHandle,
} from "@/lib/device/account";
import type {
  AdaptPreviewResponse,
  AdaptSaveRequest,
  AdaptSaveResponse,
} from "@/lib/social/adapt-types";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  type FlexChip,
  type FlexMetric,
  type PostKind,
  type SocialCircle,
  type SocialCommentView,
  type SocialMessageView,
  type SocialPostView,
  type SocialProfilePublic,
  type Tribe,
} from "@/lib/social/types";
import { formatUserError } from "@/lib/errors/user-message";

export class SocialApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reasonCodes: string[];

  constructor(
    status: number,
    code: string,
    message: string,
    reasonCodes: string[] = [],
  ) {
    super(message);
    this.name = "SocialApiError";
    this.status = status;
    this.code = code;
    this.reasonCodes = reasonCodes;
  }
}

export const LAUNCH_RESTRICTED_COPY = "Comments and messages aren’t open yet.";

const REVOCATION_ERROR_CODES = new Set([
  "adult_required",
  "adult_only",
  "social_opt_in_required",
  "social_profile_inactive",
]);

export function isQualityGateError(error: unknown): error is SocialApiError {
  return error instanceof SocialApiError && error.code === "jadas_quality_gate";
}

export function isAdultRequiredError(error: unknown): boolean {
  return (
    error instanceof SocialApiError
    && (error.code === "adult_required" || error.code === "adult_only")
  );
}

export function isSocialRevocationError(error: unknown): error is SocialApiError {
  return (
    error instanceof SocialApiError
    && error.status === 403
    && REVOCATION_ERROR_CODES.has(error.code)
  );
}

export function isLaunchRestrictedError(error: unknown): error is SocialApiError {
  return (
    error instanceof SocialApiError
    && error.status === 403
    && error.code === "launch_restricted"
  );
}

type SocialRevocationListener = (error: SocialApiError) => void;
const revocationListeners = new Set<SocialRevocationListener>();

export function onSocialRevocation(listener: SocialRevocationListener): () => void {
  revocationListeners.add(listener);
  return () => {
    revocationListeners.delete(listener);
  };
}

function notifySocialRevocation(error: SocialApiError): void {
  for (const listener of revocationListeners) {
    try {
      listener(error);
    } catch {
      // Never let a listener failure suppress the API error.
    }
  }
}

export type SocialMeResponse = {
  adultVerified: boolean;
  hasProfile: boolean;
  tribe: Tribe | null;
  socialOptedIn: boolean;
  profile: SocialProfilePublic | null;
  avatarUrl: string | null;
  consents: Record<FlexMetric, boolean>;
  badges: FlexChip[];
};

export type SaveSocialProfileInput = {
  birthDate?: string;
  handle: string;
  displayName: string;
  bio?: string;
  tribe: Tribe;
  city?: string | null;
  consents?: Partial<Record<FlexMetric, boolean>>;
};

export type LeaveSocialResponse = {
  ok: boolean;
  socialOptedIn: boolean;
  consents: Record<FlexMetric, boolean>;
};

export type WithdrawPostResponse = {
  ok: boolean;
  id: string;
  status: "removed";
};

export type FeedTab = "for_you" | "sweet" | "salty" | "following";

export type SocialFeedParams = {
  filter?: FeedTab;
  circle?: string;
  city?: string;
  tag?: string;
  cursor?: string | null;
  limit?: number;
};

export type SocialFeedResponse = {
  items: SocialPostView[];
  nextCursor: string | null;
  totalEligible?: number;
};

export type UploadUrlInput = {
  mimeType: string;
  byteLength: number;
  durationSec?: number;
};

export type UploadUrlResponse = {
  bucket: string;
  path: string;
  signedUrl: string;
  token: string | null;
};

export type CreateSocialPostInput = {
  kind: PostKind;
  caption: string;
  tribe: Tribe;
  city?: string | null;
  tags?: string[];
  mediaPath?: string | null;
  posterPath?: string | null;
  mimeType?: string | null;
  durationSec?: number | null;
  previewFramesBase64?: string[];
  mealCostCents?: number | null;
  recipePayload?: SocialPostView["recipePayload"];
};

export type PostInteractionInput =
  | { action: "like" | "unlike" | "save_recipe" | "follow" | "unfollow" | "not_interested" | "block" }
  | { action: "report"; reason?: string }
  | { action: "watch_event"; watchMs: number; completed?: boolean };

export type ConversationSummary = {
  conversationId: string;
  peer: SocialProfilePublic;
  lastMessage: SocialMessageView | null;
  updatedAt: string;
};

export type MessagesResponse = {
  conversations: ConversationSummary[];
  messages: SocialMessageView[];
  activeConversationId: string | null;
};

export type SendMessageInput = {
  conversationId?: string;
  recipientProfileId?: string;
  recipientHandle?: string;
  body: string;
  sharedPostId?: string | null;
};

type ErrorPayload = {
  error?: string;
  code?: string;
  message?: string;
  reasonCodes?: string[];
};

export async function parseSocialResponse<T>(h: AccountHandle, res: Response): Promise<T> {
  if (res.ok) {
    return accountJson<T>(h, res);
  }
  let payload: ErrorPayload | null = null;
  try {
    payload = await accountJson<ErrorPayload>(h, res);
  } catch {
    payload = null;
  }
  const code = payload?.error ?? payload?.code ?? "social_error";
  if (res.status === 422 && code === "jadas_quality_gate") {
    throw new SocialApiError(
      422,
      "jadas_quality_gate",
      payload?.message || JADAS_QUALITY_GATE_MESSAGE,
      Array.isArray(payload?.reasonCodes) ? payload.reasonCodes : [],
    );
  }
  if (res.status === 403 && code === "launch_restricted") {
    throw new SocialApiError(403, "launch_restricted", LAUNCH_RESTRICTED_COPY);
  }
  let err: SocialApiError;
  if (res.status === 403 && (code === "adult_required" || code === "adult_only")) {
    err = new SocialApiError(
      403,
      code,
      payload?.message || "JADOS Community requires 18+ verification.",
    );
  } else {
    err = new SocialApiError(
      res.status,
      code,
      formatUserError({
        status: res.status,
        code,
        message: payload?.message,
        retryAfterHeader: res.headers.get("retry-after"),
        subject: "Community",
        fallback: "Something went wrong. Please try again.",
      }),
      Array.isArray(payload?.reasonCodes) ? payload.reasonCodes : [],
    );
  }
  if (isSocialRevocationError(err)) {
    notifySocialRevocation(err);
  }
  throw err;
}

export async function getSocialMe(): Promise<SocialMeResponse> {
  const h = accountHandle();
  const res = await accountFetch(h, "/api/social/profile", { cache: "no-store" }, { budget: "prefs" });
  return parseSocialResponse<SocialMeResponse>(h, res);
}

export async function saveSocialProfile(input: SaveSocialProfileInput): Promise<SocialMeResponse> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/profile",
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<SocialMeResponse>(h, res);
}

export async function leaveSocialCommunity(): Promise<LeaveSocialResponse> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/profile",
    { method: "DELETE" },
    { budget: "prefs" },
  );
  return parseSocialResponse<LeaveSocialResponse>(h, res);
}

export async function getPublicProfile(
  handle: string,
): Promise<{ profile: SocialProfilePublic; posts: SocialPostView[] }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/profiles/${encodeURIComponent(handle)}`,
    { cache: "no-store" },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ profile: SocialProfilePublic; posts: SocialPostView[] }>(h, res);
}

export async function getSocialFeed(params: SocialFeedParams = {}): Promise<SocialFeedResponse> {
  const h = accountHandle();
  const query = new URLSearchParams();
  if (params.filter) query.set("filter", params.filter);
  if (params.circle) query.set("circle", params.circle);
  if (params.city) query.set("city", params.city);
  if (params.tag) query.set("tag", params.tag);
  if (params.cursor) query.set("cursor", params.cursor);
  if (typeof params.limit === "number") query.set("limit", String(params.limit));
  const qs = query.toString();
  const url = qs ? `/api/social/feed?${qs}` : "/api/social/feed";
  const res = await accountFetch(h, url, { cache: "no-store" }, { budget: "search" });
  return parseSocialResponse<SocialFeedResponse>(h, res);
}

export async function requestUploadUrl(input: UploadUrlInput): Promise<UploadUrlResponse> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/media/upload-url",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<UploadUrlResponse>(h, res);
}

export async function createSocialPost(input: CreateSocialPostInput): Promise<{ post: SocialPostView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/posts",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "upload" },
  );
  return parseSocialResponse<{ post: SocialPostView }>(h, res);
}

export async function withdrawSocialPost(postId: string): Promise<WithdrawPostResponse> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/posts/${encodeURIComponent(postId)}`,
    { method: "DELETE" },
    { budget: "prefs" },
  );
  return parseSocialResponse<WithdrawPostResponse>(h, res);
}

export async function interactPost(
  postId: string,
  body: PostInteractionInput,
): Promise<Record<string, unknown>> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/posts/${encodeURIComponent(postId)}/interact`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<Record<string, unknown>>(h, res);
}

export async function getAdaptPreview(postId: string): Promise<AdaptPreviewResponse> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/posts/${encodeURIComponent(postId)}/adapt`,
    { cache: "no-store" },
    { budget: "search" },
  );
  return parseSocialResponse<AdaptPreviewResponse>(h, res);
}

export async function saveAdaptedMeal(
  postId: string,
  input: AdaptSaveRequest,
): Promise<AdaptSaveResponse> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/posts/${encodeURIComponent(postId)}/adapt`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<AdaptSaveResponse>(h, res);
}

export async function getComments(postId: string): Promise<{ items: SocialCommentView[] }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/posts/${encodeURIComponent(postId)}/comments`,
    { cache: "no-store" },
    { budget: "search" },
  );
  return parseSocialResponse<{ items: SocialCommentView[] }>(h, res);
}

export async function postComment(
  postId: string,
  body: { body: string },
): Promise<{ comment: SocialCommentView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    `/api/social/posts/${encodeURIComponent(postId)}/comments`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ comment: SocialCommentView }>(h, res);
}

export async function getMessages(conversationId?: string): Promise<MessagesResponse> {
  const h = accountHandle();
  if (conversationId) {
    const [convRes, msgRes] = await Promise.all([
      accountFetch(h, "/api/social/messages", { cache: "no-store" }, { budget: "search" }),
      accountFetch(
        h,
        `/api/social/messages?conversationId=${encodeURIComponent(conversationId)}`,
        { cache: "no-store" },
        { budget: "search" },
      ),
    ]);
    const convData = await parseSocialResponse<{ conversations?: ConversationSummary[] }>(h, convRes);
    const msgData = await parseSocialResponse<{
      conversationId?: string;
      messages?: SocialMessageView[];
    }>(h, msgRes);
    return {
      conversations: convData.conversations ?? [],
      messages: msgData.messages ?? [],
      activeConversationId: msgData.conversationId ?? conversationId,
    };
  }

  const res = await accountFetch(h, "/api/social/messages", { cache: "no-store" }, { budget: "search" });
  const data = await parseSocialResponse<{ conversations?: ConversationSummary[] }>(h, res);
  const conversations = data.conversations ?? [];
  const firstId = conversations[0]?.conversationId ?? null;
  if (!firstId) {
    return { conversations, messages: [], activeConversationId: null };
  }
  const firstMsgRes = await accountFetch(
    h,
    `/api/social/messages?conversationId=${encodeURIComponent(firstId)}`,
    { cache: "no-store" },
    { budget: "search" },
  );
  const firstMsgData = await parseSocialResponse<{
    conversationId?: string;
    messages?: SocialMessageView[];
  }>(h, firstMsgRes);
  return {
    conversations,
    messages: firstMsgData.messages ?? [],
    activeConversationId: firstMsgData.conversationId ?? firstId,
  };
}

export async function sendMessage(input: SendMessageInput): Promise<{ message: SocialMessageView }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/messages",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ message: SocialMessageView }>(h, res);
}

export async function getCircles(): Promise<{ circles: SocialCircle[] }> {
  const h = accountHandle();
  const res = await accountFetch(h, "/api/social/circles", { cache: "no-store" }, { budget: "search" });
  return parseSocialResponse<{ circles: SocialCircle[] }>(h, res);
}

export async function toggleCircle(
  circleId: string,
  join: boolean,
): Promise<{ circle: SocialCircle }> {
  const h = accountHandle();
  const res = await accountFetch(
    h,
    "/api/social/circles",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ circleId, join }),
    },
    { budget: "prefs" },
  );
  return parseSocialResponse<{ circle: SocialCircle }>(h, res);
}

/**
 * Extracts representative JPEG data-URL keyframes from a video file using `<video>` + `<canvas>`
 * so visual moderation sees keyframes alongside uploaded photos.
 */
export async function extractVideoFrames(file: File, maxFrames = 3): Promise<string[]> {
  if (
    typeof document === "undefined"
    || typeof URL === "undefined"
    || typeof URL.createObjectURL !== "function"
    || maxFrames <= 0
  ) {
    return [];
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";

  try {
    const loaded = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 5_000);
      video.onloadedmetadata = () => { clearTimeout(timer); resolve(true); };
      video.onerror = () => { clearTimeout(timer); resolve(false); };
      video.src = objectUrl;
    });
    if (!loaded || !video.videoWidth || !video.videoHeight) return [];

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const fractions = [0.1, 0.5, 0.85].slice(0, maxFrames);
    const maxWidth = 480;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];

    const frames: string[] = [];
    for (const frac of fractions) {
      const targetTime = Math.max(0, Math.min(duration - 0.05, duration * frac));
      const seeked = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 2_000);
        video.onseeked = () => { clearTimeout(timer); resolve(true); };
        video.onerror = () => { clearTimeout(timer); resolve(false); };
        video.currentTime = targetTime;
      });
      if (!seeked) continue;
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
      if (dataUrl.startsWith("data:image/")) frames.push(dataUrl);
    }
    return frames;
  } catch {
    return [];
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
