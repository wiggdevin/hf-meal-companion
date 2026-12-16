// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import OptInSheet from "@/components/social/OptInSheet";
import PostMediaCard from "@/components/social/PostMediaCard";
import { resolvePostArt } from "@/lib/social/post-art";
import type { SocialMeResponse } from "@/components/social/social-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { SocialPostView } from "@/lib/social/types";

const USER_ID = "10000000-0000-4000-8000-000000000901";

function makeMe(overrides: Partial<SocialMeResponse> = {}): SocialMeResponse {
  return {
    adultVerified: true,
    hasProfile: true,
    tribe: "sweet",
    socialOptedIn: true,
    avatarUrl: null,
    profile: {
      publicProfileId: "prof-member",
      handle: "editorial_member",
      displayName: "Ari",
      bio: "Runs & bowls",
      tribe: "sweet",
      city: "Los Angeles",
      followerCount: 14,
      followingCount: 9,
      badges: [],
    },
    consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false },
    badges: [],
    ...overrides,
  };
}

const TIP_POST: SocialPostView = {
  id: "post-tip-1",
  author: {
    publicProfileId: "prof-tip",
    handle: "ari_moves",
    displayName: "Ari",
    bio: "Runner",
    tribe: "salty",
    city: "Los Angeles",
    followerCount: 10,
    followingCount: 5,
    isFollowing: true,
    badges: [],
  },
  kind: "tip",
  caption: "Prep two proteins on Sunday so weeknight bowls take 6 minutes.",
  mediaUrl: null,
  posterUrl: null,
  mimeType: null,
  durationSec: null,
  tribe: "salty",
  city: "Los Angeles",
  tags: ["quick", "high-protein"],
  recipePayload: null,
  mealCostCents: 740,
  spectrumScore: 95,
  likeCount: 11,
  commentCount: 2,
  saveCount: 0,
  viewerLiked: false,
  viewerSaved: false,
  createdAt: "2026-12-16T10:00:00.000Z",
};

const RECIPE_POST: SocialPostView = {
  ...TIP_POST,
  id: "post-recipe-2",
  kind: "recipe",
  caption: "Crispy salmon over warm jasmine rice",
  recipePayload: {
    title: "Salmon rice bowl",
    kcal: 620,
    proteinG: 42,
    carbsG: 68,
    fatG: 16,
    ingredients: [
      { name: "Salmon fillet", grams: 160 },
      { name: "Jasmine rice", grams: 180 },
    ],
  },
  saveCount: 4,
};

const ROUTINE_POST: SocialPostView = {
  ...TIP_POST,
  id: "post-routine-3",
  kind: "routine",
  caption: "Hill day · week 4 progression",
  mealCostCents: null,
  durationSec: 2700,
  tags: ["running"],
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

describe("CommunityWorkspace 5-state editorial gate and segments", () => {
  it("1. Loading state renders the skeleton hero before profile settles", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    render(<CommunityWorkspace />);
    const status = screen.getByRole("status", { name: "Loading JADOS Community" });
    expect(status.querySelector(".community-skeleton-hero")).not.toBeNull();
  });

  it("2. Non-member state renders CommunityGateHero with non-focusable sample rail and no inline field wall", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null }),
        ),
      ),
    );

    render(<CommunityWorkspace />);
    await screen.findByTestId("community-gate-hero");

    expect(screen.getByText("JADOS / COMMUNITY · 18+")).toBeTruthy();
    expect(screen.getByText("Cook, train and share with your circle.")).toBeTruthy();
    expect(screen.getByText("Opt in to post and follow. Private planning stays private.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join the community" })).toBeTruthy();
    // No 5-field wall mounted before tapping Join
    expect(screen.queryByLabelText("Date of birth (18+ check)")).toBeNull();
    expect(screen.queryByLabelText("Handle")).toBeNull();

    // Sample preview rail is aria-hidden and contains zero focusable elements
    const sampleRail = screen.getByTestId("community-sample-rail");
    expect(sampleRail.getAttribute("aria-hidden")).toBe("true");
    expect(sampleRail.querySelectorAll("a, button, input, select, textarea, [tabindex]")).toHaveLength(0);
    expect(within(sampleRail).getAllByText("Sample")).toHaveLength(3);

    // Visual private learning rail is present
    expect(screen.getByTestId("learning-guide-rail")).toBeTruthy();
  });

  it("3. Minor-locked state renders compact 18+ notice and private learning rail after under-18 check", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null }),
        ),
      ),
    );

    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Join the community" }));
    fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), {
      target: { value: "2014-05-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await screen.findByText("Private planning stays active — JADOS Community requires 18+.");
    expect(screen.queryByTestId("community-gate-hero")).toBeNull();
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
  });

  it("4. Opted-in-but-not-member state renders Community membership card with LeaveCommunityControl", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeMe({ adultVerified: true, hasProfile: false, socialOptedIn: true, profile: null }),
        ),
      ),
    );

    render(<CommunityWorkspace />);
    await screen.findByText("Community membership");
    expect(screen.getByRole("button", { name: "Leave the community" })).toBeTruthy();
  });

  it("5. Member state drives Following (filter=following), Discover masonry with chips, and Clubs", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("/api/social/profile")) return Response.json(makeMe());
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        if (url.startsWith("/api/social/feed")) {
          return Response.json({ items: [TIP_POST, RECIPE_POST, ROUTINE_POST], nextCursor: null });
        }
        if (url.startsWith("/api/social/clubs")) return Response.json({ clubs: [] });
        return Response.json({ ok: true });
      }),
    );

    render(<CommunityWorkspace />);
    await screen.findByText(TIP_POST.caption);

    const viewGroup = screen.getByRole("group", { name: "Community view" });
    fireEvent.click(within(viewGroup).getByRole("button", { name: "Following" }));
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes("/api/social/feed") && u.includes("filter=following"))).toBe(true);
    });

    fireEvent.click(within(viewGroup).getByRole("button", { name: "Discover" }));
    const discoverFilters = await screen.findByRole("group", { name: "Discover filters" });
    fireEvent.click(within(discoverFilters).getByRole("button", { name: "Routines" }));
    expect(screen.getByRole("button", { name: /Hill day/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Salmon rice bowl/i })).toBeNull();
  });
});

describe("OptInSheet", () => {
  it("3-step opt-in stepper with consent beside Join: steps DOB -> identity -> tribe + consent copy", async () => {
    const onJoined = vi.fn();
    const onClose = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(makeMe())),
    );

    render(
      <OptInSheet
        tribe="sweet"
        onTribeChange={vi.fn()}
        getSessionEpoch={() => 0}
        onMinorLocked={vi.fn()}
        onClearAccessError={vi.fn()}
        onJoined={onJoined}
        onRefetchAccount={vi.fn(async () => {})}
        onClose={onClose}
      />,
    );

    // Step 1: DOB
    fireEvent.change(screen.getByLabelText("Date of birth (18+ check)"), {
      target: { value: "1992-08-14" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 2: Handle, Display name, City
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "ari_chef" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ari" } });
    fireEvent.change(screen.getByLabelText("City (optional)"), { target: { value: "Austin" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3: Tribe + consent copy right beside Join button
    expect(screen.getByRole("group", { name: "Opt-in Tribe" })).toBeTruthy();
    expect(screen.getByText(/Meal Companion remains private whether you join or not/i)).toBeTruthy();
    const joinBtn = screen.getByRole("button", { name: "Join JADOS Community" });
    fireEvent.click(joinBtn);

    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("under-18 DOB locks cleanly: calls onMinorLocked and closes without network write", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onMinorLocked = vi.fn();
    const onClose = vi.fn();

    render(
      <OptInSheet
        tribe="sweet"
        onTribeChange={vi.fn()}
        getSessionEpoch={() => 0}
        onMinorLocked={onMinorLocked}
        onClearAccessError={vi.fn()}
        onJoined={vi.fn()}
        onRefetchAccount={vi.fn(async () => {})}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText("Date of birth (18+ check)"), {
      target: { value: "2015-03-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onMinorLocked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("PostMediaCard and deterministic local art", () => {
  it("editorial tip poster backdrop: renders poster backdrop for text-only tip and local art for recipe/routine/photo", () => {
    expect(resolvePostArt(TIP_POST).kind).toBe("poster");
    expect(resolvePostArt(RECIPE_POST)).toEqual({
      kind: "image",
      src: "/meal-art/salmon.webp",
      fit: "cover",
    });
    expect(resolvePostArt(ROUTINE_POST).kind).toBe("runner");
    expect(resolvePostArt({ ...TIP_POST, kind: "photo" }).kind).toBe("cat");

    const { container } = render(
      <PostMediaCard
        post={TIP_POST}
        active
        viewerProfileId="prof-viewer"
        onLike={vi.fn()}
        onSaveRecipe={vi.fn()}
        onToggleFollow={vi.fn()}
        onBlock={vi.fn()}
        onReport={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-post-art="poster"]')).not.toBeNull();
    expect(screen.getByText(TIP_POST.caption)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Report or block @ari_moves" })).toBeTruthy();
  });

  it("recipe post with Adapt and Save controls: renders local meal art, macro chip, Adapt for me, and Save", () => {
    const onAdapt = vi.fn();
    const onSave = vi.fn();
    const { container } = render(
      <PostMediaCard
        post={RECIPE_POST}
        active
        viewerProfileId="prof-viewer"
        onLike={vi.fn()}
        onSaveRecipe={onSave}
        onAdaptRecipe={onAdapt}
        onToggleFollow={vi.fn()}
        onBlock={vi.fn()}
        onReport={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-post-art="meal"]')).not.toBeNull();
    expect(screen.getByText("$7.40")).toBeTruthy();
    expect(screen.getByText(/42 g protein/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adapt for me" }));
    expect(onAdapt).toHaveBeenCalledWith(RECIPE_POST);
    fireEvent.click(screen.getByRole("button", { name: "Save recipe (4)" }));
    expect(onSave).toHaveBeenCalledWith(RECIPE_POST);
  });
});
