// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const POST = makePost({ caption: "Quick lentil soup" });
const SALTY = makePost({ id: "post-2", caption: "Miso noodles", author: makeAuthor({ publicProfileId: "prof-3", handle: "other_cook" }) });
const refused = () => Response.json({ error: "social_unavailable", message: "Could not block right now." }, { status: 503 });
let settle: (answer: Promise<Response>) => Promise<void>;

/** Blocks the author of the only post; the request stays open until `settle`. */
beforeEach(async () => {
  let resolve!: (res: Promise<Response>) => void;
  mockSocialFetch({
    interactPost: () => new Promise<Response>((r) => { resolve = r; }),
    feedGet: (url) => Response.json({ items: [url.includes("filter=salty") ? SALTY : POST], nextCursor: null }),
  }, { me: makeMe() });
  render(<CommunityWorkspace />);
  await screen.findByText(POST.caption);
  fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
  fireEvent.click(screen.getByRole("button", { name: "Block" }));
  expect(screen.queryByText(POST.caption)).toBeNull();
  settle = (answer) => act(async () => { resolve(answer); });
});

describe("a community action that fails after the person moved on", () => {
  it("says so when another feed filter was picked, and leaves the new feed as the server sent it", async () => {
    fireEvent.click(within(screen.getByRole("group", { name: "Feed filter" })).getByRole("button", { name: /^Salty/ }));
    await screen.findByText(SALTY.caption);
    await settle(Promise.resolve(refused()));
    expect(screen.getByRole("alert").textContent).toContain("Could not block right now.");
    expect(screen.getByText(SALTY.caption)).toBeTruthy();
    expect(screen.queryByText(POST.caption)).toBeNull();
  });

  it("says so on Discover too, and names the action when the phone is offline", async () => {
    fireEvent.click(within(screen.getByRole("group", { name: "Community view" })).getByRole("button", { name: "Discover" }));
    await settle(Promise.reject(new TypeError("Load failed")));
    expect(screen.getByRole("alert").textContent).toContain("Could not block account.");
  });
});
