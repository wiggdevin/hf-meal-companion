// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import type { SocialMeResponse } from "@/components/social/social-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { SocialPostView } from "@/lib/social/types";

const USER_ID = "10000000-0000-4000-8000-000000000301";

const ACTIVE_ME: SocialMeResponse = {
  adultVerified: true,
  hasProfile: true,
  tribe: "sweet",
  socialOptedIn: true,
  avatarUrl: null,
  profile: {
    publicProfileId: "prof-rev-1",
    handle: "rev_member",
    displayName: "Rev Member",
    bio: "Meal prep",
    tribe: "sweet",
    city: "Austin",
    followerCount: 1,
    followingCount: 1,
    badges: [],
  },
  consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
  badges: [],
};

const FEED_POST: SocialPostView = {
  id: "post-stale-1",
  author: {
    publicProfileId: "prof-peer-2",
    handle: "peer_chef",
    displayName: "Peer Chef",
    bio: "Oats",
    tribe: "sweet",
    city: "Austin",
    followerCount: 5,
    followingCount: 2,
    isFollowing: false,
    badges: [],
  },
  kind: "tip",
  caption: "Stale community post that must disappear after revocation",
  mediaUrl: null,
  posterUrl: null,
  mimeType: null,
  durationSec: null,
  tribe: "sweet",
  city: "Austin",
  tags: ["prep"],
  recipePayload: null,
  mealCostCents: 600,
  spectrumScore: 88,
  likeCount: 2,
  commentCount: 1,
  saveCount: 0,
  viewerLiked: false,
  viewerSaved: false,
  createdAt: "2026-12-12T10:00:00.000Z",
};

describe("Stale client visibility after revocation (JF-011)", () => {
  beforeEach(() => {
    bindAccount(USER_ID);
  });

  afterEach(() => {
    cleanup();
    unbindAccount();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("clears community posts when the signed-in account signs out via unbindAccount", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/social/profile")) return Response.json(ACTIVE_ME);
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [FEED_POST], nextCursor: null });
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        return Response.json({ ok: true });
      }),
    );

    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);

    unbindAccount();
    await waitFor(() => {
      expect(screen.queryByText(FEED_POST.caption)).toBeNull();
    });
  });

  it("JF-011a: CommunityWorkspace must clear stale posts when a subsequent interaction returns 403 revocation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.startsWith("/api/social/profile")) return Response.json(ACTIVE_ME);
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [FEED_POST], nextCursor: null });
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        if (url.includes("/interact") && method === "POST") {
          return Response.json(
            { error: "social_opt_in_required", message: "JADOS community requires an active social opt-in." },
            { status: 403 },
          );
        }
        return Response.json({ ok: true });
      }),
    );

    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);

    // Trigger an interaction that receives 403 revocation from the server
    fireEvent.click(screen.getByRole("button", { name: /^Like/i }));
    await screen.findByRole("alert");

    // Stale community post MUST be cleared from the DOM immediately on 403 revocation
    expect(screen.queryByText(FEED_POST.caption)).toBeNull();
  });

  it("JF-011b: CommunityWorkspace must unmount open CommentsSheet and clear posts when feed reload returns 403 adult_required", async () => {
    let feedCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/social/profile")) return Response.json(ACTIVE_ME);
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        if (url.endsWith("/comments")) return Response.json({ items: [] });
        if (url.startsWith("/api/social/feed")) {
          feedCalls += 1;
          if (feedCalls === 1) return Response.json({ items: [FEED_POST], nextCursor: null });
          return Response.json(
            { error: "adult_required", message: "JADOS community is strictly 18+ with a verified birth date." },
            { status: 403 },
          );
        }
        return Response.json({ ok: true });
      }),
    );

    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);

    // Open CommentsSheet on the cached post
    fireEvent.click(screen.getByRole("button", { name: /^Comment\b/i }));
    await screen.findByLabelText("Add a supportive comment");

    // Switch tab to trigger a new feed request that returns 403 adult_required
    fireEvent.click(screen.getByRole("button", { name: "Salty (Salt)" }));
    await screen.findByRole("alert");

    // Both the stale CommentsSheet and the member feed view MUST be cleared on 403 revocation
    expect(screen.queryByLabelText("Add a supportive comment")).toBeNull();
    expect(screen.queryByText(FEED_POST.caption)).toBeNull();
  });

  it("JF-008: shows launch-restricted notice on comments and messages without revoking posts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/social/profile")) return Response.json(ACTIVE_ME);
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [FEED_POST], nextCursor: null });
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        if (url.endsWith("/comments") || url.startsWith("/api/social/messages")) {
          return Response.json({ error: "launch_restricted" }, { status: 403 });
        }
        return Response.json({ ok: true });
      }),
    );

    render(React.createElement(CommunityWorkspace));
    await screen.findByText(FEED_POST.caption);

    fireEvent.click(screen.getByRole("button", { name: /Comment/i }));
    await screen.findByText("Comments and messages aren’t open yet.");
    expect(screen.queryByLabelText("Add a supportive comment")).toBeNull();
    expect(screen.getByText(FEED_POST.caption)).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Comments" })).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Share via DM" }));
    await screen.findByText("Comments and messages aren’t open yet.");
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.getByText(FEED_POST.caption)).toBeTruthy();
  });
});
