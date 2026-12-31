import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import type { SocialMeResponse } from "@/components/social/social-client";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { SocialClubView, SocialPostView, SocialProfilePublic } from "@/lib/social/types";

export const UI_USER_1 = "11111111-1111-4111-8111-111111111111";
export const UI_USER_2 = "22222222-2222-4222-8222-222222222222";

export const DEFAULT_CONSENTS = { weight_milestone: false, avg_meal_cost: false, active_streak: false };

export function makeAuthor(overrides: Partial<SocialProfilePublic> = {}): SocialProfilePublic {
  return {
    publicProfileId: "prof-2", handle: "peer_chef", displayName: "Peer Chef", bio: "Meal prep",
    tribe: "salty", city: "Los Angeles", followerCount: 4, followingCount: 2, isFollowing: false, badges: [],
    ...overrides,
  };
}

export function makeMe(overrides: Partial<SocialMeResponse> = {}): SocialMeResponse {
  return {
    adultVerified: true, hasProfile: true, tribe: "sweet", socialOptedIn: true, avatarUrl: null,
    profile: {
      publicProfileId: "prof-1", handle: "me_jadas", displayName: "Sam", bio: "Meal prepping daily",
      tribe: "sweet", city: "Los Angeles", followerCount: 3, followingCount: 5, badges: [],
    },
    consents: { ...DEFAULT_CONSENTS }, badges: [],
    ...overrides,
  };
}

export function makePost(overrides: Partial<SocialPostView> = {}): SocialPostView {
  return {
    id: "post-1", author: makeAuthor(), kind: "tip", caption: "Sample post", mediaUrl: null,
    posterUrl: null, mimeType: null, durationSec: null, tribe: "salty", city: "Los Angeles",
    tags: ["prep"], recipePayload: null, mealCostCents: 650, spectrumScore: 90, likeCount: 2,
    commentCount: 0, saveCount: 0, viewerLiked: false, viewerSaved: false,
    createdAt: "2026-12-12T10:00:00.000Z", ...overrides,
  };
}

export function makeClub(overrides: Partial<SocialClubView> = {}): SocialClubView {
  return {
    id: "11111111-1111-4111-8111-111111111199", slug: "austin-tempo", name: "Austin Tempo Runners",
    description: "Easy aerobic runs and balanced meals", focus: "running", creatorHandle: "peer_cook",
    creatorDisplayName: "Peer Cook", memberCount: 5, joined: false, viewerRole: null,
    challenges: [{
      id: "22222222-2222-4222-8222-222222222299", clubId: "11111111-1111-4111-8111-111111111199",
      title: "10 steady sessions", summary: "Consistency over speed", metricKind: "sessions",
      startsOn: "2026-12-12", endsOn: "2026-12-26", createdByHandle: "peer_cook",
      target: null, participantCount: 3, joined: false, createdAt: "2026-12-12T08:00:00.000Z",
    }],
    createdAt: "2026-12-10T08:00:00.000Z", ...overrides,
  };
}

export type FetchHandlers = {
  profileGet?: () => Response | Promise<Response>;
  profilePut?: (body: Record<string, unknown>) => Response | Promise<Response>;
  profileDelete?: () => Response | Promise<Response>;
  feedGet?: (url: string) => Response | Promise<Response>;
  circlesGet?: () => Response | Promise<Response>;
  clubsGet?: (url: string) => Response | Promise<Response>;
  clubsPost?: (body: Record<string, unknown>) => Response | Promise<Response>;
  postsPost?: (body: Record<string, unknown>) => Response | Promise<Response>;
  postDelete?: (url: string) => Response | Promise<Response>;
  postPatch?: (url: string, body: Record<string, unknown>) => Response | Promise<Response>;
  uploadUrlPost?: (body: Record<string, unknown>) => Response | Promise<Response>;
  interactPost?: (url: string, body: Record<string, unknown>) => Response | Promise<Response>;
  adaptGet?: (url: string) => Response | Promise<Response>;
  adaptPost?: (url: string, body: Record<string, unknown>) => Response | Promise<Response>;
  commentsGet?: () => Response | Promise<Response>;
  commentsPost?: (body: Record<string, unknown>) => Response | Promise<Response>;
  messagesGet?: (url: string) => Response | Promise<Response>;
  messagesPost?: (body: Record<string, unknown>) => Response | Promise<Response>;
  reportsPost?: (body: Record<string, unknown>) => Response | Promise<Response>;
  dmPrefsGet?: () => Response | Promise<Response>;
  dmPrefsPut?: (body: Record<string, unknown>) => Response | Promise<Response>;
};

export function mockSocialFetch(handlers: FetchHandlers = {}, defaults?: { me?: SocialMeResponse; posts?: SocialPostView[]; circles?: unknown[] }) {
  const me = () => defaults?.me ?? makeMe();
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (url.startsWith("/api/social/profile") && method === "GET") return handlers.profileGet ? handlers.profileGet() : Response.json(me());
    if (url.startsWith("/api/social/profile") && method === "PUT") return handlers.profilePut ? handlers.profilePut(body) : Response.json(me());
    if (url.startsWith("/api/social/profile") && method === "DELETE") {
      return handlers.profileDelete ? handlers.profileDelete() : Response.json({ ok: true, socialOptedIn: false, consents: DEFAULT_CONSENTS });
    }
    if (url.startsWith("/api/social/feed") && method === "GET") {
      return handlers.feedGet ? handlers.feedGet(url) : Response.json({ items: defaults?.posts ?? [], nextCursor: null });
    }
    if (url.startsWith("/api/social/circles") && method === "GET") return handlers.circlesGet ? handlers.circlesGet() : Response.json({ circles: defaults?.circles ?? [] });
    if (url.startsWith("/api/social/clubs") && method === "GET") return handlers.clubsGet ? handlers.clubsGet(url) : Response.json({ clubs: [] });
    if (url.startsWith("/api/social/clubs") && method === "POST" && handlers.clubsPost) return handlers.clubsPost(body);
    if (url === "/api/social/posts" && method === "POST" && handlers.postsPost) return handlers.postsPost(body);
    if (url.startsWith("/api/social/posts/") && method === "DELETE" && handlers.postDelete) return handlers.postDelete(url);
    if (url.startsWith("/api/social/posts/") && method === "PATCH" && handlers.postPatch) return handlers.postPatch(url, body);
    if (url === "/api/social/media/upload-url" && method === "POST") {
      return handlers.uploadUrlPost
        ? handlers.uploadUrlPost(body)
        : Response.json({ bucket: "social-media", path: "prof-1/clip.webm", signedUrl: "https://signed.local/upload/clip.webm", token: null });
    }
    if (url.includes("/interact") && method === "POST") return handlers.interactPost ? handlers.interactPost(url, body) : Response.json({ ok: true });
    if (url.endsWith("/adapt") && method === "GET" && handlers.adaptGet) return handlers.adaptGet(url);
    if (url.endsWith("/adapt") && method === "POST" && handlers.adaptPost) return handlers.adaptPost(url, body);
    if (url.endsWith("/comments") && method === "GET") return handlers.commentsGet ? handlers.commentsGet() : Response.json({ items: [] });
    if (url.endsWith("/comments") && method === "POST") return handlers.commentsPost ? handlers.commentsPost(body) : Response.json({ comment: { id: "c1", body: String(body.body ?? "") } });
    if (url.startsWith("/api/social/messages") && method === "GET") {
      return handlers.messagesGet ? handlers.messagesGet(url) : Response.json({ conversations: [], messages: [], conversationId: null });
    }
    if (url.startsWith("/api/social/messages") && method === "POST" && handlers.messagesPost) return handlers.messagesPost(body);
    if (url.startsWith("/api/social/reports") && method === "POST" && handlers.reportsPost) return handlers.reportsPost(body);
    if (url === "/api/social/dm-preferences" && method === "GET" && handlers.dmPrefsGet) return handlers.dmPrefsGet();
    if (url === "/api/social/dm-preferences" && method === "PUT" && handlers.dmPrefsPut) return handlers.dmPrefsPut(body);
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

export function setupSocialUi(userId = UI_USER_1, opts?: { ready?: boolean; after?: () => void }) {
  beforeEach(() => {
    // jsdom has none, and a post is scrolled to in the next frame, which can come after the test.
    Element.prototype.scrollIntoView ??= () => {};
    if (opts?.ready) {
      window.localStorage.clear();
      unbindAccount();
      markAccountReady(bindAccount(userId));
    } else {
      bindAccount(userId);
    }
  });
  afterEach(() => {
    cleanup();
    unbindAccount();
    vi.unstubAllGlobals();
    localStorage.clear();
    opts?.after?.();
  });
}
