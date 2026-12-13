// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import type { SocialMeResponse } from "@/components/social/social-client";
import { ACCOUNT_HEADER, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { SocialPostView } from "@/lib/social/types";

const USER_1 = "11111111-1111-4111-8111-111111111111";
const USER_2 = "22222222-2222-4222-8222-222222222222";

function makeMe(overrides: Partial<SocialMeResponse> = {}): SocialMeResponse {
  return {
    adultVerified: true,
    hasProfile: true,
    tribe: "sweet",
    socialOptedIn: true,
    avatarUrl: null,
    profile: {
      publicProfileId: "prof-1",
      handle: "me_jadas",
      displayName: "Sam",
      bio: "Meal prepping daily",
      tribe: "sweet",
      city: "Los Angeles",
      followerCount: 3,
      followingCount: 5,
      badges: [],
    },
    consents: {
      weight_milestone: false,
      avg_meal_cost: false,
      active_streak: false,
    },
    badges: [],
    ...overrides,
  };
}

const OTHER_POST_TOP: SocialPostView = {
  id: "post-other-top",
  author: {
    publicProfileId: "prof-2",
    handle: "peer_top",
    displayName: "Jordan",
    bio: "Bowls",
    tribe: "salty",
    city: "Los Angeles",
    followerCount: 4,
    followingCount: 2,
    isFollowing: false,
    badges: [],
  },
  kind: "tip",
  caption: "Peer top savory bowl",
  mediaUrl: null,
  posterUrl: null,
  mimeType: null,
  durationSec: null,
  tribe: "salty",
  city: "Los Angeles",
  tags: ["savory"],
  recipePayload: null,
  mealCostCents: 700,
  spectrumScore: 90,
  likeCount: 2,
  commentCount: 0,
  saveCount: 0,
  viewerLiked: false,
  viewerSaved: false,
  createdAt: "2026-12-12T12:00:00.000Z",
};

const OWN_POST: SocialPostView = {
  ...OTHER_POST_TOP,
  id: "post-own-mid",
  author: {
    publicProfileId: "prof-1",
    handle: "me_jadas",
    displayName: "Sam",
    bio: "Meal prepping daily",
    tribe: "sweet",
    city: "Los Angeles",
    followerCount: 3,
    followingCount: 5,
    isFollowing: false,
    badges: [],
  },
  tribe: "sweet",
  caption: "My own oats bowl to withdraw",
  createdAt: "2026-12-12T11:00:00.000Z",
};

const OTHER_POST_BOTTOM: SocialPostView = {
  ...OTHER_POST_TOP,
  id: "post-other-bot",
  author: {
    ...OTHER_POST_TOP.author,
    publicProfileId: "prof-3",
    handle: "peer_bottom",
    displayName: "Taylor",
  },
  caption: "Peer bottom crisp salad",
  createdAt: "2026-12-12T10:00:00.000Z",
};

const ACCOUNT_2_POST: SocialPostView = {
  ...OTHER_POST_TOP,
  id: "post-acct2",
  author: {
    publicProfileId: "prof-acct2",
    handle: "second_member",
    displayName: "Riley",
    bio: "Runner",
    tribe: "salty",
    city: "Austin",
    followerCount: 1,
    followingCount: 1,
    isFollowing: false,
    badges: [],
  },
  caption: "Second account fresh feed post",
  createdAt: "2026-12-12T12:30:00.000Z",
};

beforeEach(() => {
  bindAccount(USER_1);
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("CommunityFeed withdraw post UI", () => {
  it("shows Withdraw post only on own posts, asks once for confirmation, supports cancel, and removes card on success", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
      if (url.startsWith("/api/social/circles") && method === "GET") return Response.json({ circles: [] });
      if (url.startsWith("/api/social/feed") && method === "GET") {
        return Response.json({ items: [OTHER_POST_TOP, OWN_POST, OTHER_POST_BOTTOM], nextCursor: null });
      }
      if (url === `/api/social/posts/${OWN_POST.id}` && method === "DELETE") {
        return Response.json({ ok: true, id: OWN_POST.id, status: "removed" });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<CommunityWorkspace />);
    await screen.findByText("My own oats bowl to withdraw");

    const feed = screen.getByTestId("community-feed");
    const articles = within(feed).getAllByRole("article");
    expect(articles).toHaveLength(3);

    // Other members' posts never show Withdraw post
    expect(within(articles[0]).queryByRole("button", { name: /withdraw post/i })).toBeNull();
    expect(within(articles[2]).queryByRole("button", { name: /withdraw post/i })).toBeNull();

    // Own post shows Withdraw post control
    const ownCard = articles[1];
    const trigger = within(ownCard).getByRole("button", { name: "Withdraw post" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // First click asks once for confirmation without sending DELETE yet
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(within(ownCard).getByRole("button", { name: "Withdraw now" })).toBeTruthy();
    expect(fetchSpy.mock.calls.filter(([, i]) => (i?.method ?? "GET").toUpperCase() === "DELETE")).toHaveLength(0);

    // Cancel closes the confirmation without calling DELETE
    fireEvent.click(within(ownCard).getByRole("button", { name: "Cancel" }));
    expect(within(ownCard).queryByRole("button", { name: "Withdraw now" })).toBeNull();
    expect(fetchSpy.mock.calls.filter(([, i]) => (i?.method ?? "GET").toUpperCase() === "DELETE")).toHaveLength(0);

    // Open again and confirm Withdraw now -> sends DELETE with account header and removes card
    fireEvent.click(trigger);
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw now" }));

    await waitFor(() => {
      expect(screen.queryByText("My own oats bowl to withdraw")).toBeNull();
    });

    const delCall = fetchSpy.mock.calls.find(
      ([u, i]) => String(u) === `/api/social/posts/${OWN_POST.id}` && (i?.method ?? "GET").toUpperCase() === "DELETE",
    );
    expect(delCall).toBeTruthy();
    const headers = new Headers(delCall?.[1]?.headers);
    expect(headers.get(ACCOUNT_HEADER)).toBe(USER_1);
    expect(within(feed).getAllByRole("article").map((el) => el.getAttribute("data-post-id"))).toEqual([
      OTHER_POST_TOP.id,
      OTHER_POST_BOTTOM.id,
    ]);
  });

  it("restores the withdrawn card in its original position with a plain message when DELETE fails", async () => {
    let rejectDelete!: (res: Response) => void;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
      if (url.startsWith("/api/social/circles") && method === "GET") return Response.json({ circles: [] });
      if (url.startsWith("/api/social/feed") && method === "GET") {
        return Response.json({ items: [OTHER_POST_TOP, OWN_POST, OTHER_POST_BOTTOM], nextCursor: null });
      }
      if (url === `/api/social/posts/${OWN_POST.id}` && method === "DELETE") {
        return new Promise<Response>((resolve) => {
          rejectDelete = resolve;
        });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<CommunityWorkspace />);
    await screen.findByText("My own oats bowl to withdraw");

    const feed = screen.getByTestId("community-feed");
    const ownCard = within(feed).getAllByRole("article")[1];
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw post" }));
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw now" }));

    // Optimistically removed while request is in flight
    await waitFor(() => {
      expect(screen.queryByText("My own oats bowl to withdraw")).toBeNull();
    });

    // Server answers 503 failure -> card returns in place (index 1) with plain message
    await act(async () => {
      rejectDelete(
        Response.json(
          { error: "social_unavailable", message: "Could not withdraw post right now." },
          { status: 503 },
        ),
      );
    });

    await screen.findByText("Could not withdraw post right now.");
    expect(within(feed).getAllByRole("article").map((el) => el.getAttribute("data-post-id"))).toEqual([
      OTHER_POST_TOP.id,
      OWN_POST.id,
      OTHER_POST_BOTTOM.id,
    ]);
  });

  it("ignores a late DELETE failure or response after an account switch so the new account's list is untouched", async () => {
    let settleDelete!: (res: Response) => void;
    let activeProfileUser = USER_1;

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/social/profile") && method === "GET") {
        if (activeProfileUser === USER_2) {
          return Response.json(
            makeMe({
              profile: {
                publicProfileId: "prof-acct2",
                handle: "second_member",
                displayName: "Riley",
                bio: "Runner",
                tribe: "salty",
                city: "Austin",
                followerCount: 1,
                followingCount: 1,
                badges: [],
              },
            }),
          );
        }
        return Response.json(makeMe());
      }
      if (url.startsWith("/api/social/circles") && method === "GET") return Response.json({ circles: [] });
      if (url.startsWith("/api/social/feed") && method === "GET") {
        if (activeProfileUser === USER_2) {
          return Response.json({ items: [ACCOUNT_2_POST], nextCursor: null });
        }
        return Response.json({ items: [OWN_POST], nextCursor: null });
      }
      if (url === `/api/social/posts/${OWN_POST.id}` && method === "DELETE") {
        return new Promise<Response>((resolve) => {
          settleDelete = resolve;
        });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<CommunityWorkspace />);
    await screen.findByText("My own oats bowl to withdraw");

    const feed = screen.getByTestId("community-feed");
    const ownCard = within(feed).getAllByRole("article")[0];
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw post" }));
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw now" }));

    // Account switches while DELETE is still in flight
    await act(async () => {
      activeProfileUser = USER_2;
      unbindAccount();
      const nextHandle = bindAccount(USER_2);
      markAccountReady(nextHandle);
    });

    await screen.findByText("Second account fresh feed post");

    // Late error from Account 1's DELETE arrives after Account 2's feed loaded
    await act(async () => {
      settleDelete(
        Response.json(
          { error: "social_unavailable", message: "Stale withdraw error from account 1" },
          { status: 503 },
        ),
      );
    });

    // Account 2's feed stays intact with neither Account 1's post nor Account 1's error
    expect(screen.getByText("Second account fresh feed post")).toBeTruthy();
    expect(screen.queryByText("My own oats bowl to withdraw")).toBeNull();
    expect(screen.queryByText("Stale withdraw error from account 1")).toBeNull();
    expect(within(screen.getByTestId("community-feed")).getAllByRole("article").map((el) => el.getAttribute("data-post-id"))).toEqual([
      ACCOUNT_2_POST.id,
    ]);
  });

  it("ignores a late DELETE failure after a lost session (sign-out) so cleared state stays empty", async () => {
    let settleDelete!: (res: Response) => void;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
      if (url.startsWith("/api/social/circles") && method === "GET") return Response.json({ circles: [] });
      if (url.startsWith("/api/social/feed") && method === "GET") {
        return Response.json({ items: [OWN_POST], nextCursor: null });
      }
      if (url === `/api/social/posts/${OWN_POST.id}` && method === "DELETE") {
        return new Promise<Response>((resolve) => {
          settleDelete = resolve;
        });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<CommunityWorkspace />);
    await screen.findByText("My own oats bowl to withdraw");

    const feed = screen.getByTestId("community-feed");
    const ownCard = within(feed).getAllByRole("article")[0];
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw post" }));
    fireEvent.click(within(ownCard).getByRole("button", { name: "Withdraw now" }));

    // Session lost while DELETE is in flight
    await act(async () => {
      unbindAccount();
    });

    await act(async () => {
      settleDelete(
        Response.json(
          { error: "social_unavailable", message: "Late error after sign-out" },
          { status: 503 },
        ),
      );
    });

    expect(screen.queryByText("My own oats bowl to withdraw")).toBeNull();
    expect(screen.queryByText("Late error after sign-out")).toBeNull();
  });
});
