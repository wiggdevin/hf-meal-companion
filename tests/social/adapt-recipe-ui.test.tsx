// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import type { SocialMeResponse } from "@/components/social/social-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { forgetUnsavedPrefRefs, MEMBERSHIP_CACHE_PREFIX, writeStoredPrefRefs } from "@/lib/foods/pref-ref-store";
import type { SocialPostView } from "@/lib/social/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";

function makeMe(): SocialMeResponse {
  return {
    adultVerified: true,
    hasProfile: true,
    tribe: "salty",
    socialOptedIn: true,
    avatarUrl: null,
    profile: {
      publicProfileId: "prof-viewer",
      handle: "viewer_one",
      displayName: "Viewer One",
      bio: "Meal prep",
      tribe: "salty",
      city: "Austin",
      followerCount: 2,
      followingCount: 3,
      badges: [],
    },
    consents: {
      weight_milestone: false,
      avg_meal_cost: false,
      active_streak: false,
    },
    badges: [],
  };
}

const SHRIMP_POST: SocialPostView = {
  id: "55000000-0000-4000-8000-000000000902",
  author: {
    publicProfileId: "prof-creator",
    handle: "creator_bowl",
    displayName: "Creator Bowl",
    bio: "Bowls",
    tribe: "salty",
    city: "Seattle",
    followerCount: 10,
    followingCount: 4,
    isFollowing: false,
    badges: [],
  },
  kind: "recipe",
  caption: "Garlic shrimp rice bowl",
  mediaUrl: null,
  posterUrl: null,
  mimeType: null,
  durationSec: null,
  tribe: "salty",
  city: "Seattle",
  tags: ["bowl"],
  recipePayload: {
    title: "Garlic Shrimp Bowl",
    ingredients: [
      { name: "Shrimp", grams: 150 },
      { name: "Rice, white, long-grain, cooked", grams: 180 },
    ],
    steps: ["Sear shrimp", "Serve with rice"],
  },
  mealCostCents: null,
  spectrumScore: 88,
  likeCount: 4,
  commentCount: 1,
  saveCount: 2,
  viewerLiked: false,
  viewerSaved: false,
  createdAt: "2026-12-12T12:00:00.000Z",
};

beforeEach(() => {
  bindAccount(USER_ID);
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  localStorage.clear();
  forgetUnsavedPrefRefs();
});

describe("JF-020 & JF-021: Adapt for me UI and plain Save refusal words", () => {
  it("shows plain Save refusal words on screen (no 'cannot be cloned') and opens Adapt for me from the meal post", async () => {
    const adaptPosts: Array<Record<string, unknown>> = [];
    let saveAttempts = 0;

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

      if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
      if (url.startsWith("/api/social/circles") && method === "GET") return Response.json({ circles: [] });
      if (url.startsWith("/api/social/feed") && method === "GET") {
        return Response.json({ items: [SHRIMP_POST], nextCursor: null });
      }
      if (url === `/api/social/posts/${SHRIMP_POST.id}/interact` && method === "POST") {
        return Response.json(
          {
            error: "recipe_policy_blocked",
            message: "Shrimp is on your Avoid list, so this meal was not saved. Adapt it instead.",
          },
          { status: 422 },
        );
      }
      if (url === `/api/social/posts/${SHRIMP_POST.id}/adapt` && method === "GET") {
        return Response.json({
          postId: SHRIMP_POST.id,
          title: "Garlic Shrimp Bowl",
          servings: 1,
          creator: { handle: "creator_bowl", displayName: "Creator Bowl" },
          steps: ["Sear shrimp", "Serve with rice"],
          rulesToken: { rulesVersion: 5, evidenceVersion: 2 },
          before: { kcal: 398, proteinG: 39.1, carbsG: 52.7, fatG: 3.1 },
          minIngredientsToOmit: 2,
          ingredients: [
            {
              seq: 0,
              name: "Shrimp",
              grams: 150,
              status: "blocked",
              reasonCode: "avoid",
              reason: "Shrimp is on your Avoid list.",
              nutrition: { kcal: 164, proteinG: 34.2, carbsG: 2.3, fatG: 2.6 },
              replacements: [
                {
                  foodRefId: "ref-chicken",
                  name: "Chicken, breast, raw",
                  grams: 150,
                  nutrition: { kcal: 154, proteinG: 34.5, carbsG: 0, fatG: 1.8 },
                },
                {
                  foodRefId: "ref-turkey",
                  name: "Turkey, breast, roasted",
                  grams: 150,
                  nutrition: { kcal: 188, proteinG: 43.5, carbsG: 0, fatG: 1.5 },
                },
              ],
            },
            {
              seq: 1,
              name: "Rice, white, long-grain, cooked",
              grams: 180,
              status: "pass",
              reasonCode: null,
              reason: null,
              nutrition: { kcal: 234, proteinG: 4.9, carbsG: 50.4, fatG: 0.5 },
              replacements: [],
            },
          ],
        });
      }
      if (url === `/api/social/posts/${SHRIMP_POST.id}/adapt` && method === "POST") {
        saveAttempts += 1;
        adaptPosts.push(body);
        if (saveAttempts === 1) {
          return Response.json(
            { error: "social_unavailable", message: "Could not save right now." },
            { status: 503 },
          );
        }
        return Response.json({
          ok: true,
          idempotent: false,
          recipe: {
            recipeId: "rec-adapted-1",
            revisionId: "rev-adapted-1",
            name: "Garlic Shrimp Bowl (Adapted from @creator_bowl)",
            ingredientCount: 2,
            adapted: true,
            attribution: {
              postId: SHRIMP_POST.id,
              handle: "creator_bowl",
              displayName: "Creator Bowl",
            },
            nutrition: { kcal: 388, proteinG: 39.4, carbsG: 50.4, fatG: 2.3 },
          },
        });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<CommunityWorkspace />);
    await screen.findByText("Garlic shrimp rice bowl");

    // 1. Clicking Save recipe shows the plain refusal words on screen (JF-021)
    fireEvent.click(screen.getByRole("button", { name: "Save recipe (2)" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Shrimp is on your Avoid list, so this meal was not saved. Adapt it instead.");
    expect(alert.textContent).not.toMatch(/cloned/i);

    // 2. "Adapt for me" sits next to Save recipe on the post card and opens the lazy sheet
    const article = screen.getByRole("article");
    const adaptTrigger = within(article).getByRole("button", { name: "Adapt for me" });
    fireEvent.click(adaptTrigger);

    const dialog = await screen.findByRole("dialog", { name: "Adapt for me" });
    await within(dialog).findByText("Shrimp is on your Avoid list.");

    // Cost is unknown -> says nothing about cost
    expect(dialog.textContent).not.toMatch(/\bcost\b|\$/i);

    // Save stays disabled until the blocked ingredient is replaced
    const saveBtn = within(dialog).getByRole("button", { name: "Save adapted recipe" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Leaving out is disabled because only 2 ingredients exist
    const omitBtn = within(dialog).queryByRole("button", { name: /Leave out/i }) as HTMLButtonElement | null;
    if (omitBtn) expect(omitBtn.disabled).toBe(true);

    // Pick replacement -> shows change, recomputes before/after macros, enables save
    fireEvent.click(within(dialog).getByRole("button", { name: /Chicken, breast, raw/i }));
    expect(saveBtn.disabled).toBe(false);
    expect(within(dialog).getByText(/Replace Shrimp with Chicken, breast, raw/i)).toBeTruthy();
    expect(dialog.textContent).toContain("398 kcal");
    expect(dialog.textContent).toContain("388 kcal");

    // First save fails with 503; retry sends the EXACT same requestId
    fireEvent.click(saveBtn);
    await within(dialog).findByText("Could not save right now.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save adapted recipe" }));

    await within(dialog).findByText(/Garlic Shrimp Bowl \(Adapted from @creator_bowl\)/);
    expect(adaptPosts).toHaveLength(2);
    expect(adaptPosts[0].requestId).toBe(adaptPosts[1].requestId);
  });

  it("shows no safe replacement with save disabled, allows leaving out when 3+ ingredients exist, and shows Unknown (never 0) for unknown nutrition", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.startsWith("/api/social/profile") && method === "GET") return Response.json(makeMe());
      if (url.startsWith("/api/social/circles") && method === "GET") return Response.json({ circles: [] });
      if (url.startsWith("/api/social/feed") && method === "GET") {
        return Response.json({ items: [SHRIMP_POST], nextCursor: null });
      }
      if (url === `/api/social/posts/${SHRIMP_POST.id}/adapt` && method === "GET") {
        return Response.json({
          postId: SHRIMP_POST.id,
          title: "Mystery Peanut Bowl",
          servings: 1,
          creator: { handle: "creator_bowl", displayName: "Creator Bowl" },
          steps: [],
          rulesToken: { rulesVersion: 5, evidenceVersion: 2 },
          before: { kcal: null, proteinG: null, carbsG: null, fatG: null },
          minIngredientsToOmit: 2,
          ingredients: [
            {
              seq: 0,
              name: "Chicken, breast, raw",
              grams: 150,
              status: "pass",
              reasonCode: null,
              reason: null,
              nutrition: { kcal: 154, proteinG: 34.5, carbsG: 0, fatG: 1.8 },
              replacements: [],
            },
            {
              seq: 1,
              name: "Rice, white, long-grain, cooked",
              grams: 180,
              status: "pass",
              reasonCode: null,
              reason: null,
              nutrition: { kcal: 234, proteinG: 4.9, carbsG: 50.4, fatG: 0.5 },
              replacements: [],
            },
            {
              seq: 2,
              name: "Peanut Spice Mix",
              grams: 15,
              status: "blocked",
              reasonCode: "policy",
              reason: "Peanut Spice Mix has peanut, which your rules exclude.",
              nutrition: null,
              replacements: [],
            },
          ],
        });
      }
      if (url === `/api/social/posts/${SHRIMP_POST.id}/adapt` && method === "POST") {
        return Response.json(
          { error: "rules_changed", message: "Your food rules changed since you opened this meal. Check again before saving." },
          { status: 409 },
        );
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<CommunityWorkspace />);
    await screen.findByText("Garlic shrimp rice bowl");

    fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Adapt for me" }));
    const dialog = await screen.findByRole("dialog", { name: "Adapt for me" });

    await within(dialog).findByText("No safe replacement found under your food rules.");
    // Before nutrition is Unknown, never 0 kcal
    expect(within(dialog).getAllByText(/Unknown/i).length).toBeGreaterThanOrEqual(1);
    expect(dialog.textContent).not.toContain("0 kcal");

    const saveBtn = within(dialog).getByRole("button", { name: "Save adapted recipe" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Leaving Peanut Spice Mix out leaves 2 ingredients -> Save enables, After becomes known (388 kcal)
    fireEvent.click(within(dialog).getByRole("button", { name: /Leave out Peanut Spice Mix/i }));
    expect(saveBtn.disabled).toBe(false);
    expect(within(dialog).getByText(/Leave out Peanut Spice Mix/i)).toBeTruthy();
    expect(dialog.textContent).toContain("388 kcal");

    // Rules changed at save time -> shows 409 notice with Re-check rules
    fireEvent.click(saveBtn);
    await within(dialog).findByText(/Your food rules changed/);
    const recheckBtn = await within(dialog).findByRole("button", { name: /Re-check/i });
    fireEvent.click(recheckBtn);
    await waitFor(() => {
      const getAdaptCalls = fetchSpy.mock.calls.filter(
        ([u, i]) => String(u) === `/api/social/posts/${SHRIMP_POST.id}/adapt` && (i?.method ?? "GET").toUpperCase() === "GET",
      );
      expect(getAdaptCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("an Avoid this phone holds and the server has not read yet", () => {
    const avoidHere = (name: string) =>
      writeStoredPrefRefs(USER_ID, { [`${MEMBERSHIP_CACHE_PREFIX}${name}`]: { status: "avoid", rev: 1 } });
    const macros = { kcal: 100, proteinG: 10, carbsG: 5, fatG: 2 };
    const fits = (seq: number, name: string) => ({ seq, name, grams: 100, status: "pass", reasonCode: null,
      reason: null, nutrition: macros, replacements: [] });

    /** Opens the sheet on a meal the server says fits, apart from a blocked sauce with two swaps. */
    async function openSheet() {
      const saves: Array<{ choices: unknown[] }> = [];
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const post = (init?.method ?? "GET").toUpperCase() === "POST";
        if (url.startsWith("/api/social/profile")) return Response.json(makeMe());
        if (url.startsWith("/api/social/circles")) return Response.json({ circles: [] });
        if (url.startsWith("/api/social/feed")) return Response.json({ items: [SHRIMP_POST], nextCursor: null });
        if (url === `/api/social/posts/${SHRIMP_POST.id}/adapt` && post) {
          saves.push(JSON.parse(String(init?.body)) as { choices: unknown[] });
          return Response.json({ error: "social_unavailable", message: "Could not save right now." }, { status: 503 });
        }
        if (url === `/api/social/posts/${SHRIMP_POST.id}/adapt`) {
          return Response.json({
            postId: SHRIMP_POST.id, title: "Garlic Shrimp Bowl", servings: 1,
            creator: { handle: "creator_bowl", displayName: "Creator Bowl" }, steps: [],
            rulesToken: { rulesVersion: 5, evidenceVersion: 2 }, before: macros, minIngredientsToOmit: 2,
            ingredients: [fits(0, "Shrimp"), fits(1, "Rice, white, long-grain, cooked"), { ...fits(2, "Canned salmon, pink"), foodDbId: "canned-salmon-pink" },
              { ...fits(3, "Peanut sauce"), status: "blocked", reasonCode: "policy", reason: "Peanut sauce has peanut.",
                replacements: [{ foodRefId: "ref-tahini", name: "Tahini", grams: 20, nutrition: macros },
                  { foodRefId: "ref-salsa", name: "Salsa", grams: 20, nutrition: macros }] }],
          });
        }
        return Response.json({ ok: true });
      }));
      render(<CommunityWorkspace />);
      await screen.findByText("Garlic shrimp rice bowl");
      fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Adapt for me" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Adapt for me" }));
      await dialog.findByText("Peanut sauce has peanut.");
      return { saves, dialog, save: dialog.getByRole("button", { name: "Save adapted recipe" }) as HTMLButtonElement };
    }

    it("holds the ingredient and drops the replacement before anything is sent", async () => {
      avoidHere("shrimp");
      avoidHere("tahini");
      const { saves, dialog, save } = await openSheet();
      dialog.getByText("Shrimp is on your Avoid list.");
      expect(dialog.queryByRole("button", { name: "Tahini" })).toBeNull();
      fireEvent.click(dialog.getByRole("button", { name: "Salsa" }));
      expect(save.disabled).toBe(true);
      fireEvent.click(dialog.getByRole("button", { name: "Leave out Shrimp" }));
      expect(save.disabled).toBe(false);
      fireEvent.click(save);
      await dialog.findByText("Could not save right now.");
      expect(saves).toHaveLength(1);
      expect(saves[0].choices).toContainEqual({ seq: 0, action: "omit" });
    });

    it("holds an ingredient that is a kind of the food on Avoid", async () => {
      avoidHere("salmon");
      const { dialog, save } = await openSheet();
      dialog.getByText("Canned salmon, pink is on your Avoid list.");
      fireEvent.click(dialog.getByRole("button", { name: "Salsa" }));
      expect(save.disabled).toBe(true);
    });

    it.each([["a kept ingredient", "shrimp", "Shrimp is on your Avoid list."],
      ["the chosen replacement", "salsa", null]])("sends nothing when %s is put on Avoid while the sheet is open",
      async (_what, name, reason) => {
        const { saves, dialog, save } = await openSheet();
        fireEvent.click(dialog.getByRole("button", { name: "Salsa" }));
        expect(save.disabled).toBe(false);
        avoidHere(name); // no event reaches this page: the mark came from another tab
        fireEvent.click(save);
        await dialog.findByText("Your Avoid list changed. Check the ingredients again before saving.");
        if (reason) dialog.getByText(reason);
        else expect(dialog.queryByRole("button", { name: "Salsa" })).toBeNull();
        expect(save.disabled).toBe(true);
        expect(saves).toHaveLength(0);
      });
  });
});
