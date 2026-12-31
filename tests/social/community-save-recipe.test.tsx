// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import { makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

describe("Save recipe on a community post", () => {
  it("asks the phone to sync, and a second save asks the server again without counting twice", async () => {
    const sent = vi.fn((_url: string, _body: Record<string, unknown>) => Response.json({ ok: true, saved: true }));
    mockSocialFetch({ interactPost: sent }, {
      me: makeMe(),
      posts: [makePost({ kind: "recipe", recipePayload: { title: "Rice bowl", ingredients: [{ name: "Rice, cooked", grams: 200 }], steps: ["Boil"] } })],
    });
    const synced = vi.fn();
    window.addEventListener(OUTBOX_QUEUED_EVENT, synced);
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Save recipe (0)" }));
    await waitFor(() => expect(synced).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Saved to your Recipes. The steps stay with the post, under Saved.")).toBeTruthy();

    // The recipe may have been removed from Recipes since, and only the server knows.
    fireEvent.click(screen.getByRole("button", { name: "Save recipe (1)" }));
    await waitFor(() => expect(synced).toHaveBeenCalledTimes(2));
    expect(sent.mock.calls.map(([, body]) => body.action)).toEqual(["save_recipe", "save_recipe"]);
    expect(screen.getByRole("button", { name: "Save recipe (1)" }).getAttribute("aria-pressed")).toBe("true");
    window.removeEventListener(OUTBOX_QUEUED_EVENT, synced);
  });

  it("sends one save for a double tap, and a refused save does not stay marked as saved", async () => {
    const sent = vi.fn(() => Response.json({ error: "recipe_policy_blocked", message: "Rice is on your Avoid list." }, { status: 422 }));
    mockSocialFetch({ interactPost: sent }, {
      me: makeMe(),
      posts: [makePost({ kind: "recipe", recipePayload: { title: "Rice bowl", ingredients: [{ name: "Rice, cooked", grams: 200 }] } })],
    });
    render(<CommunityWorkspace />);
    const button = await screen.findByRole("button", { name: "Save recipe (0)" });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText("Rice is on your Avoid list.");
    expect(sent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Save recipe (0)" }).getAttribute("aria-pressed")).toBe("false");
  });
});
