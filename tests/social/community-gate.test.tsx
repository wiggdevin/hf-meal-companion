// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import OptInSheet from "@/components/social/OptInSheet";
import PostMediaCard from "@/components/social/PostMediaCard";
import { resolvePostArt } from "@/lib/social/post-art";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

const ME = makeMe({
  profile: { publicProfileId: "prof-member", handle: "editorial_member", displayName: "Ari", bio: "Runs & bowls", tribe: "sweet", city: "Los Angeles", followerCount: 14, followingCount: 9, badges: [] },
});
const TIP_POST = makePost({
  id: "post-tip-1", author: makeAuthor({ publicProfileId: "prof-tip", handle: "ari_moves", displayName: "Ari", bio: "Runner", followerCount: 10, followingCount: 5, isFollowing: true }),
  caption: "Prep two proteins on Sunday so weeknight bowls take 6 minutes.", tags: ["quick", "high-protein"],
  mealCostCents: 740, spectrumScore: 95, likeCount: 11, commentCount: 2, createdAt: "2026-12-16T10:00:00.000Z",
});
const RECIPE_POST = {
  ...TIP_POST, id: "post-recipe-2", kind: "recipe" as const, caption: "Crispy salmon over warm jasmine rice", saveCount: 4,
  recipePayload: { title: "Salmon rice bowl", kcal: 620, proteinG: 42, carbsG: 68, fatG: 16, ingredients: [{ name: "Salmon fillet", grams: 160 }, { name: "Jasmine rice", grams: 180 }] },
};
const ROUTINE_POST = { ...TIP_POST, id: "post-routine-3", kind: "routine" as const, caption: "Hill day · week 4 progression", mealCostCents: null, durationSec: 2700, tags: ["running"] };

setupSocialUi("10000000-0000-4000-8000-000000000901");

describe("CommunityWorkspace 5-state editorial gate and segments", () => {
  it("1. Loading state renders the skeleton hero before profile settles", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    render(<CommunityWorkspace />);
    expect(screen.getByRole("status", { name: "Loading JADOS Community" }).querySelector(".community-skeleton-hero")).not.toBeNull();
  });

  it("2. Non-member state renders CommunityGateHero with non-focusable sample rail and no inline field wall", async () => {
    mockSocialFetch({ profileGet: () => Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null })) });
    render(<CommunityWorkspace />);
    await screen.findByTestId("community-gate-hero");
    for (const copy of ["JADOS / COMMUNITY · 18+", "Cook, train and share with your circle.", "Opt in to post and follow. Private planning stays private."]) {
      expect(screen.getByText(copy)).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Join the community" })).toBeTruthy();
    expect(screen.queryByLabelText("Date of birth (18+ check)")).toBeNull();
    expect(screen.queryByLabelText("Handle")).toBeNull();

    const sampleRail = screen.getByTestId("community-sample-rail");
    expect(sampleRail.getAttribute("aria-hidden")).toBe("true");
    expect(sampleRail.querySelectorAll("a, button, input, select, textarea, [tabindex]")).toHaveLength(0);
    expect(within(sampleRail).getAllByText("Sample")).toHaveLength(3);
    expect(screen.getByTestId("learning-guide-rail")).toBeTruthy();
  });

  it("3. Minor-locked state renders compact 18+ notice and private learning rail after under-18 check", async () => {
    mockSocialFetch({ profileGet: () => Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null })) });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Join the community" }));
    fireEvent.change(await screen.findByLabelText("Date of birth (18+ check)"), { target: { value: "2014-05-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Private planning stays active — JADOS Community requires 18+.");
    expect(screen.queryByTestId("community-gate-hero")).toBeNull();
    expect(screen.getByTestId("private-learning-view")).toBeTruthy();
  });

  it("4. Opted-in-but-not-member state renders Community membership card with LeaveCommunityControl", async () => {
    mockSocialFetch({ profileGet: () => Response.json(makeMe({ adultVerified: true, hasProfile: false, socialOptedIn: true, profile: null })) });
    render(<CommunityWorkspace />);
    await screen.findByText("Community membership");
    expect(screen.getByRole("button", { name: "Leave the community" })).toBeTruthy();
  });

  it("5. Member state drives Following (filter=following), Discover masonry with chips, and Clubs", async () => {
    const requestedUrls: string[] = [];
    mockSocialFetch({
      feedGet: (url) => {
        requestedUrls.push(url);
        return Response.json({ items: url.includes("pick=routines") ? [ROUTINE_POST] : [TIP_POST, RECIPE_POST, ROUTINE_POST], nextCursor: null });
      },
    }, { me: ME });
    render(<CommunityWorkspace />);
    await screen.findByText(TIP_POST.caption);
    const viewGroup = screen.getByRole("group", { name: "Community view" });
    fireEvent.click(within(viewGroup).getByRole("button", { name: "Following" }));
    await waitFor(() => expect(requestedUrls.some((u) => u.includes("/api/social/feed") && u.includes("filter=following"))).toBe(true));

    fireEvent.click(within(viewGroup).getByRole("button", { name: "Discover" }));
    fireEvent.click(within(await screen.findByRole("group", { name: "Discover filters" })).getByRole("button", { name: "Routines" }));
    expect(await screen.findByRole("button", { name: /Hill day/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Salmon rice bowl/i })).toBeNull();
  });
});

describe("OptInSheet", () => {
  const sheetProps = (overrides: Record<string, unknown> = {}) => ({
    tribe: "sweet" as const, onTribeChange: vi.fn(), getSessionEpoch: () => 0, onMinorLocked: vi.fn(),
    onClearAccessError: vi.fn(), onJoined: vi.fn(), onRefetchAccount: vi.fn(async () => {}), onClose: vi.fn(), ...overrides,
  });

  it("3-step opt-in stepper with consent beside Join: steps DOB -> identity -> tribe + consent copy", async () => {
    const onJoined = vi.fn();
    const onClose = vi.fn();
    mockSocialFetch({}, { me: ME });
    render(<OptInSheet {...sheetProps({ onJoined, onClose })} />);
    fireEvent.change(screen.getByLabelText("Date of birth (18+ check)"), { target: { value: "1992-08-14" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "ari_chef" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ari" } });
    fireEvent.change(screen.getByLabelText("City (optional)"), { target: { value: "Austin" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("group", { name: "Opt-in Tribe" })).toBeTruthy();
    expect(screen.getByText(/Meal Companion remains private whether you join or not/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Join JADOS Community" }));
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("under-18 DOB locks cleanly: calls onMinorLocked and closes without network write", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onMinorLocked = vi.fn();
    const onClose = vi.fn();
    render(<OptInSheet {...sheetProps({ onMinorLocked, onClose })} />);
    fireEvent.change(screen.getByLabelText("Date of birth (18+ check)"), { target: { value: "2015-03-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onMinorLocked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("PostMediaCard and deterministic local art", () => {
  const cardProps = { active: true, viewerProfileId: "prof-viewer", onLike: vi.fn(), onSaveRecipe: vi.fn(), onToggleFollow: vi.fn(), onBlock: vi.fn(), onReport: vi.fn(), onWithdraw: vi.fn() };

  it("editorial tip poster backdrop: renders poster backdrop for text-only tip and local art for recipe/routine/photo", () => {
    expect(resolvePostArt(TIP_POST).kind).toBe("poster");
    expect(resolvePostArt(RECIPE_POST)).toEqual({ kind: "image", src: "/meal-art/salmon.webp", fit: "cover" });
    expect(resolvePostArt(ROUTINE_POST).kind).toBe("runner");
    expect(resolvePostArt({ ...TIP_POST, kind: "photo" }).kind).toBe("cat");
    const { container } = render(<PostMediaCard post={TIP_POST} {...cardProps} />);
    expect(container.querySelector('[data-post-art="poster"]')).not.toBeNull();
    expect(screen.getByText(TIP_POST.caption)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide, report or block @ari_moves" })).toBeTruthy();
  });

  it("recipe photo: never shows a food that only the caption names", () => {
    const recipe = (title: string, names: string[]) => resolvePostArt({
      ...RECIPE_POST, caption: "Swapped the salmon for lentils",
      recipePayload: { title, ingredients: names.map((name) => ({ name, grams: 200 })) },
    });
    const plainDish = { kind: "image", src: "/jados/dish.svg", fit: "contain" };
    expect(recipe("Lentil bowl", ["Lentils, cooked"])).toEqual(plainDish);
    expect(recipe("My bowl", [])).toEqual(plainDish);
  });

  it("recipe post with Adapt and Save controls: renders local meal art, macro chip, Adapt for me, and Save", () => {
    const onAdapt = vi.fn();
    const onSave = vi.fn();
    const { container } = render(<PostMediaCard post={RECIPE_POST} {...cardProps} onAdaptRecipe={onAdapt} onSaveRecipe={onSave} />);
    expect(container.querySelector('[data-post-art="meal"]')).not.toBeNull();
    expect(screen.getByText("$7.40")).toBeTruthy();
    expect(screen.getByText(/42 g protein/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adapt for me" }));
    expect(onAdapt).toHaveBeenCalledWith(RECIPE_POST);
    fireEvent.click(screen.getByRole("button", { name: "Save recipe (4)" }));
    expect(onSave).toHaveBeenCalledWith(RECIPE_POST);
  });
});
