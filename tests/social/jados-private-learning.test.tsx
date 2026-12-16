// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import PrivateLearningView from "@/components/social/PrivateLearningView";
import type { SocialMeResponse } from "@/components/social/social-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { SocialClubView, SocialPostView } from "@/lib/social/types";

const USER_ID = "10000000-0000-4000-8000-000000000801";

const ACTIVE_ME: SocialMeResponse = {
  adultVerified: true,
  hasProfile: true,
  tribe: "sweet",
  socialOptedIn: true,
  avatarUrl: null,
  profile: {
    publicProfileId: "prof-member-1",
    handle: "steady_runner",
    displayName: "Steady Runner",
    bio: "Zone 2 & oats",
    tribe: "sweet",
    city: "Austin",
    followerCount: 2,
    followingCount: 3,
    badges: [],
  },
  consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
  badges: [],
};

const SAMPLE_POST: SocialPostView = {
  id: "post-feed-1",
  author: {
    publicProfileId: "prof-peer-2",
    handle: "peer_cook",
    displayName: "Peer Cook",
    bio: "Meal prep",
    tribe: "salty",
    city: "Austin",
    followerCount: 4,
    followingCount: 2,
    isFollowing: false,
    badges: [],
  },
  kind: "tip",
  caption: "Post-lift turkey rice bowl",
  mediaUrl: null,
  posterUrl: null,
  mimeType: null,
  durationSec: null,
  tribe: "salty",
  city: "Austin",
  tags: ["high-protein"],
  recipePayload: null,
  mealCostCents: 650,
  spectrumScore: 90,
  likeCount: 3,
  commentCount: 0,
  saveCount: 1,
  viewerLiked: false,
  viewerSaved: false,
  createdAt: "2026-12-12T10:00:00.000Z",
};

const SAMPLE_CLUB: SocialClubView = {
  id: "11111111-1111-4111-8111-111111111199",
  slug: "austin-tempo",
  name: "Austin Tempo Runners",
  description: "Easy aerobic runs and balanced meals",
  focus: "running",
  creatorHandle: "peer_cook",
  creatorDisplayName: "Peer Cook",
  memberCount: 5,
  joined: false,
  viewerRole: null,
  challenges: [
    {
      id: "22222222-2222-4222-8222-222222222299",
      clubId: "11111111-1111-4111-8111-111111111199",
      title: "10 steady sessions",
      summary: "Consistency over speed",
      metricKind: "sessions",
      startsOn: "2026-12-12",
      endsOn: "2026-12-26",
      createdByHandle: "peer_cook",
      participantCount: 3,
      joined: false,
      createdAt: "2026-12-12T08:00:00.000Z",
    },
  ],
  createdAt: "2026-12-10T08:00:00.000Z",
};

beforeEach(() => {
  bindAccount(USER_ID);
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("PrivateLearningView (07a fallback)", () => {
  it("filters private learning guides by topic and expands takeaways with zero network calls", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    render(<PrivateLearningView />);
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
    expect(screen.getByText("Building balanced, filling meals")).toBeTruthy();
    expect(screen.getByText("Fueling before and after runs or lifts")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Recovery" }));
    expect(screen.getByText("Sleep, hydration, and fatigue signals")).toBeTruthy();
    expect(screen.queryByText("Building balanced, filling meals")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(screen.getByText(/scale back workout intensity before cutting nutrition/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open Today/i }).getAttribute("href")).toBe("/today");
    expect(screen.getByRole("link", { name: /Open Train/i }).getAttribute("href")).toBe("/train");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders PrivateLearningView for minor/ineligible and opted-out accounts without fetching social feeds or clubs", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        requestedUrls.push(url);
        if (url.startsWith("/api/social/profile")) {
          return Response.json({
            adultVerified: false,
            hasProfile: false,
            tribe: null,
            socialOptedIn: false,
            profile: null,
            avatarUrl: null,
            consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
            badges: [],
          });
        }
        return Response.json({ ok: true });
      }),
    );

    render(<CommunityWorkspace />);
    await screen.findByTestId("private-learning-view");
    expect(screen.getByRole("heading", { name: "Join JADOS Community" })).toBeTruthy();

    // Entering an under-18 DOB locks to 18+ notice + PrivateLearningView with zero social data queries
    fireEvent.change(screen.getByLabelText("Date of birth (18+ check)"), {
      target: { value: "2014-06-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Join JADOS Community" }));

    await screen.findByText("Private planning stays active — JADOS Community requires 18+.");
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
    expect(requestedUrls.some((u) => u.includes("/api/social/feed"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("/api/social/clubs"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("/api/social/circles"))).toBe(false);
  });
});

describe("CommunityWorkspace ClubsPanel, Train share link, ReportSheet, and S10 revocation", () => {
  it("switches to Clubs & Challenges, joins club, submits report, links to /train, and clears cleanly on 403 revocation", async () => {
    const reportBodies: Record<string, unknown>[] = [];
    let revokeOnNextClubAction = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

        if (url.startsWith("/api/social/profile")) return Response.json(ACTIVE_ME);
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [SAMPLE_POST], nextCursor: null });
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        if (url.startsWith("/api/social/clubs") && method === "GET") {
          return Response.json({ clubs: [SAMPLE_CLUB] });
        }
        if (url.startsWith("/api/social/clubs") && method === "POST") {
          if (revokeOnNextClubAction) {
            return Response.json(
              { error: "social_opt_in_required", message: "JADOS community requires an active social opt-in." },
              { status: 403 },
            );
          }
          if (body.action === "join_club") {
            return Response.json({ club: { ...SAMPLE_CLUB, joined: true, memberCount: 6, viewerRole: "member" } });
          }
        }
        if (url.startsWith("/api/social/reports") && method === "POST") {
          reportBodies.push(body);
          return Response.json(
            {
              report: {
                id: "rep-1",
                targetKind: body.targetKind,
                targetId: body.targetId,
                reason: body.reason,
                detail: body.detail ?? "",
                status: "open",
                createdAt: "2026-12-12T12:00:00.000Z",
              },
              duplicate: false,
            },
            { status: 201 },
          );
        }
        return Response.json({ ok: true });
      }),
    );

    render(<CommunityWorkspace />);
    await screen.findByText(SAMPLE_POST.caption);

    // Clean link to private 1-to-1 shares on /train
    const trainLink = screen.getByRole("link", { name: /1-to-1 activity shares on Train/i });
    expect(trainLink.getAttribute("href")).toBe("/train");

    // Switch to Clubs & Challenges panel
    fireEvent.click(screen.getByRole("button", { name: "Clubs & Challenges" }));
    await screen.findByText("Austin Tempo Runners");

    // Join club
    const joinBtns = screen.getAllByRole("button", { name: "Join" });
    fireEvent.click(joinBtns[0]);
    await screen.findByText(/6 members/);

    // Open Report sheet on club and submit structured safety report
    fireEvent.click(screen.getByRole("button", { name: "Report club Austin Tempo Runners" }));
    await screen.findByRole("dialog", { name: "Report content" });
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByText("Report received for safety review.");
    expect(reportBodies[0]).toMatchObject({
      targetKind: "club",
      targetId: SAMPLE_CLUB.id,
      reason: "unsafe_diet_advice",
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    // S10: Trigger 403 revocation -> ClubsPanel unmounts and PrivateLearningView appears
    revokeOnNextClubAction = true;
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => {
      expect(screen.queryByTestId("clubs-panel")).toBeNull();
    });
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
  });
});
