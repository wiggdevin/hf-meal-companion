// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const by = (handle: string, ids: string[]) =>
  ids.map((id) => makePost({ id, caption: `Post ${id}`, author: makeAuthor({ publicProfileId: `prof-${handle}`, handle }) }));
const [a1, a2, a3] = by("ana", ["a1", "a2", "a3"]);
const [b1, b2] = by("ben", ["b1", "b2"]);
const PAGE_1 = { items: [a1, b1, a2], nextCursor: "c2" };
const PAGE_2 = { items: [a3, b2], nextCursor: null };
const failed = () => Response.json({ error: "social_unavailable" }, { status: 503 });

const shown = () => screen.queryAllByRole("article").map((a) => a.getAttribute("data-post-id"));
const block = (handle: string) => {
  fireEvent.click(screen.getAllByRole("button", { name: `Hide, report or block @${handle}` })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Block" }));
};
const loadMore = () => fireEvent.click(screen.getByRole("button", { name: /Load more/ }));
let blocks: ((res: Response) => void)[];
let page2: () => void;
const settle = (fn: () => void) => act(async () => { fn(); });

beforeEach(async () => {
  blocks = [];
  mockSocialFetch({
    interactPost: () => new Promise<Response>((resolve) => { blocks = [...blocks, resolve]; }),
    feedGet: (url) => (url.includes("cursor=")
      ? new Promise<Response>((resolve) => { page2 = () => resolve(Response.json(PAGE_2)); }) : Response.json(PAGE_1)),
  }, { me: makeMe() });
  render(<CommunityWorkspace />);
  await waitFor(() => expect(shown()).toEqual(["a1", "b1", "a2"]));
});

describe("Load more around a block", () => {
  it("keeps the new page when the block fails, and shows the hidden posts in their places", async () => {
    block("ana");
    expect(shown()).toEqual(["b1"]);
    loadMore();
    await settle(() => page2());
    expect(shown()).toEqual(["b1", "b2"]);
    await settle(() => blocks[0](failed()));
    expect(shown()).toEqual(["a1", "b1", "a2", "a3", "b2"]);
  });

  it("shows no post of a blocked person when the new page arrives after the block is saved", async () => {
    loadMore();
    block("ana");
    await settle(() => blocks[0](Response.json({ ok: true })));
    await settle(() => page2());
    expect(shown()).toEqual(["b1", "b2"]);
  });

  it("keeps the order when two blocks fail", async () => {
    block("ana");
    block("ben");
    expect(shown()).toEqual([]);
    await settle(() => blocks[0](failed()));
    await settle(() => blocks[1](failed()));
    expect(shown()).toEqual(["a1", "b1", "a2"]);
  });
});
