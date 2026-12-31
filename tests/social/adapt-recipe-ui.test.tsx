// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { forgetUnsavedPrefRefs, MEMBERSHIP_CACHE_PREFIX, writeStoredPrefRefs } from "@/lib/foods/pref-ref-store";
import { OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1 } from "./_ui-harness";

const SHRIMP_POST = makePost({
  id: "55000000-0000-4000-8000-000000000902",
  author: makeAuthor({ publicProfileId: "prof-creator", handle: "creator_bowl", displayName: "Creator Bowl", bio: "Bowls", city: "Seattle", followerCount: 10, followingCount: 4 }),
  kind: "recipe", caption: "Garlic shrimp rice bowl", city: "Seattle", tags: ["bowl"], mealCostCents: null,
  spectrumScore: 88, likeCount: 4, commentCount: 1, saveCount: 2, createdAt: "2026-12-12T12:00:00.000Z",
  recipePayload: {
    title: "Garlic Shrimp Bowl",
    ingredients: [{ name: "Shrimp", grams: 150 }, { name: "Rice, white, long-grain, cooked", grams: 180 }],
    steps: ["Sear shrimp", "Serve with rice"],
  },
});

const ME = makeMe({
  tribe: "salty",
  profile: { publicProfileId: "prof-viewer", handle: "viewer_one", displayName: "Viewer One", bio: "Meal prep", tribe: "salty", city: "Austin", followerCount: 2, followingCount: 3, badges: [] },
});

const adaptUrl = `/api/social/posts/${SHRIMP_POST.id}/adapt`;
const basePreview = (overrides: Record<string, unknown>) => ({
  postId: SHRIMP_POST.id, servings: 1, creator: { handle: "creator_bowl", displayName: "Creator Bowl" },
  steps: [], rulesToken: { rulesVersion: 5, evidenceVersion: 2 }, minIngredientsToOmit: 2, ...overrides,
});

setupSocialUi(UI_USER_1, { after: forgetUnsavedPrefRefs });

/** The sheet's code loads on first use, in a loading sheet that is another element. Wait for a text of the real one. */
async function openedSheet(text: string) {
  await screen.findByText(text, {}, { timeout: 5000 });
  return screen.getByRole("dialog", { name: "Adapt for me" });
}

describe("JF-020 & JF-021: Adapt for me UI and plain Save refusal words", () => {
  it("shows plain Save refusal words on screen (no 'cannot be cloned') and opens Adapt for me from the meal post", async () => {
    const adaptPosts: Array<Record<string, unknown>> = [];
    let saveAttempts = 0;
    mockSocialFetch({
      interactPost: () => Response.json({ error: "recipe_policy_blocked", message: "Shrimp is on your Avoid list, so this meal was not saved. Adapt it instead." }, { status: 422 }),
      adaptGet: () => Response.json(basePreview({
        title: "Garlic Shrimp Bowl", steps: ["Sear shrimp", "Serve with rice"],
        before: { kcal: 398, proteinG: 39.1, carbsG: 52.7, fatG: 3.1 },
        ingredients: [
          {
            seq: 0, name: "Shrimp", grams: 150, status: "blocked", reasonCode: "avoid", reason: "Shrimp is on your Avoid list.",
            nutrition: { kcal: 164, proteinG: 34.2, carbsG: 2.3, fatG: 2.6 },
            replacements: [
              { foodRefId: "ref-chicken", name: "Chicken, breast, raw", grams: 150, nutrition: { kcal: 154, proteinG: 34.5, carbsG: 0, fatG: 1.8 } },
              { foodRefId: "ref-turkey", name: "Turkey, breast, roasted", grams: 150, nutrition: { kcal: 188, proteinG: 43.5, carbsG: 0, fatG: 1.5 } },
            ],
          },
          { seq: 1, name: "Rice, white, long-grain, cooked", grams: 180, status: "pass", reasonCode: null, reason: null, nutrition: { kcal: 234, proteinG: 4.9, carbsG: 50.4, fatG: 0.5 }, replacements: [] },
        ],
      })),
      adaptPost: (_url, body) => {
        saveAttempts += 1;
        adaptPosts.push(body);
        if (saveAttempts === 1) return Response.json({ error: "social_unavailable", message: "Could not save right now." }, { status: 503 });
        return Response.json({
          ok: true, idempotent: false,
          recipe: {
            recipeId: "rec-adapted-1", revisionId: "rev-adapted-1", name: "Garlic Shrimp Bowl (Adapted from @creator_bowl)",
            ingredientCount: 2, adapted: true, attribution: { postId: SHRIMP_POST.id, handle: "creator_bowl", displayName: "Creator Bowl" },
            nutrition: { kcal: 371, proteinG: 39.4, carbsG: 50.4, fatG: 2.3 },
          },
        });
      },
    }, { me: ME, posts: [SHRIMP_POST] });

    render(<CommunityWorkspace />);
    await screen.findByText("Garlic shrimp rice bowl");

    fireEvent.click(screen.getByRole("button", { name: "Save recipe (2)" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Shrimp is on your Avoid list, so this meal was not saved. Adapt it instead.");
    expect(alert.textContent).not.toMatch(/cloned/i);

    fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Adapt for me" }));
    const dialog = await openedSheet("Shrimp is on your Avoid list.");
    expect(dialog.textContent).not.toMatch(/\bcost\b|\$/i);

    const saveBtn = within(dialog).getByRole("button", { name: "Save adapted recipe" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    const omitBtn = within(dialog).queryByRole("button", { name: /Leave out/i }) as HTMLButtonElement | null;
    if (omitBtn) expect(omitBtn.disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole("button", { name: /Chicken, breast, raw/i }));
    expect(saveBtn.disabled).toBe(false);
    expect(within(dialog).getByText(/Replace Shrimp with Chicken, breast, raw/i)).toBeTruthy();
    expect(dialog.textContent).toContain("398 kcal");
    expect(dialog.textContent).toContain("388 kcal");

    const synced = vi.fn();
    window.addEventListener(OUTBOX_QUEUED_EVENT, synced);
    fireEvent.click(saveBtn);
    await within(dialog).findByText("Could not save right now.");
    expect(synced).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save adapted recipe" }));
    await within(dialog).findByText(/Garlic Shrimp Bowl \(Adapted from @creator_bowl\)/);
    expect(synced).toHaveBeenCalledTimes(1);
    // The database computes the numbers of the saved recipe, and they can differ from the preview.
    expect(dialog.textContent).toContain("371 kcal");
    expect(dialog.textContent).not.toContain("388 kcal");
    window.removeEventListener(OUTBOX_QUEUED_EVENT, synced);
    expect(adaptPosts).toHaveLength(2);
    expect(adaptPosts[0].requestId).toBe(adaptPosts[1].requestId);
  });

  it("shows no safe replacement with save disabled, allows leaving out when 3+ ingredients exist, and shows Unknown (never 0) for unknown nutrition", async () => {
    const fetchSpy = mockSocialFetch({
      adaptGet: () => Response.json(basePreview({
        title: "Mystery Peanut Bowl", before: { kcal: null, proteinG: null, carbsG: null, fatG: null },
        ingredients: [
          { seq: 0, name: "Chicken, breast, raw", grams: 150, status: "pass", reasonCode: null, reason: null, nutrition: { kcal: 154, proteinG: 34.5, carbsG: 0, fatG: 1.8 }, replacements: [] },
          { seq: 1, name: "Rice, white, long-grain, cooked", grams: 180, status: "pass", reasonCode: null, reason: null, nutrition: { kcal: 234, proteinG: 4.9, carbsG: 50.4, fatG: 0.5 }, replacements: [] },
          { seq: 2, name: "Peanut Spice Mix", grams: 15, status: "blocked", reasonCode: "policy", reason: "Peanut Spice Mix has peanut, which your rules exclude.", nutrition: null, replacements: [] },
        ],
      })),
      adaptPost: () => Response.json({ error: "rules_changed", message: "Your food rules changed since you opened this meal. Check again before saving." }, { status: 409 }),
    }, { me: ME, posts: [SHRIMP_POST] });

    render(<CommunityWorkspace />);
    await screen.findByText("Garlic shrimp rice bowl");
    fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Adapt for me" }));
    const dialog = await openedSheet("No safe replacement found under your food rules.");
    expect(within(dialog).getAllByText(/Unknown/i).length).toBeGreaterThanOrEqual(1);
    expect(dialog.textContent).not.toContain("0 kcal");

    const saveBtn = within(dialog).getByRole("button", { name: "Save adapted recipe" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: /Leave out Peanut Spice Mix/i }));
    expect(saveBtn.disabled).toBe(false);
    expect(dialog.textContent).toContain("388 kcal");

    fireEvent.click(saveBtn);
    await within(dialog).findByText(/Your food rules changed/);
    fireEvent.click(await within(dialog).findByRole("button", { name: /Check again/i }));
    await waitFor(() => {
      expect(fetchSpy.mock.calls.filter(([u, i]) => String(u) === adaptUrl && (i?.method ?? "GET").toUpperCase() === "GET").length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("an Avoid this phone holds and the server has not read yet", () => {
    const avoidHere = (name: string) => writeStoredPrefRefs(UI_USER_1, { [`${MEMBERSHIP_CACHE_PREFIX}${name}`]: { status: "avoid", rev: 1 } });
    const macros = { kcal: 100, proteinG: 10, carbsG: 5, fatG: 2 };
    const fits = (seq: number, name: string) => ({ seq, name, grams: 100, status: "pass", reasonCode: null, reason: null, nutrition: macros, replacements: [] });

    async function openSheet() {
      const saves: Array<{ choices: unknown[] }> = [];
      mockSocialFetch({
        adaptGet: () => Response.json(basePreview({
          title: "Garlic Shrimp Bowl", before: macros,
          ingredients: [
            fits(0, "Shrimp"), fits(1, "Rice, white, long-grain, cooked"),
            { ...fits(2, "Canned salmon, pink"), foodDbId: "canned-salmon-pink" },
            {
              ...fits(3, "Peanut sauce"), status: "blocked", reasonCode: "policy", reason: "Peanut sauce has peanut.",
              replacements: [{ foodRefId: "ref-tahini", name: "Tahini", grams: 20, nutrition: macros }, { foodRefId: "ref-salsa", name: "Salsa", grams: 20, nutrition: macros }],
            },
          ],
        })),
        adaptPost: (_url, body) => {
          saves.push(body as { choices: unknown[] });
          return Response.json({ error: "social_unavailable", message: "Could not save right now." }, { status: 503 });
        },
      }, { me: ME, posts: [SHRIMP_POST] });

      render(<CommunityWorkspace />);
      await screen.findByText("Garlic shrimp rice bowl");
      fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Adapt for me" }));
      const dialog = within(await openedSheet("Peanut sauce has peanut."));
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

    it.each([
      ["a kept ingredient", "shrimp", "Shrimp is on your Avoid list."],
      ["the chosen replacement", "salsa", null],
    ])("sends nothing when %s is put on Avoid while the sheet is open", async (_what, name, reason) => {
      const { saves, dialog, save } = await openSheet();
      fireEvent.click(dialog.getByRole("button", { name: "Salsa" }));
      expect(save.disabled).toBe(false);
      avoidHere(name);
      fireEvent.click(save);
      await dialog.findByText("Your Avoid list changed. Check the ingredients again before saving.");
      if (reason) dialog.getByText(reason);
      else expect(dialog.queryByRole("button", { name: "Salsa" })).toBeNull();
      expect(save.disabled).toBe(true);
      expect(saves).toHaveLength(0);
    });
  });
});
