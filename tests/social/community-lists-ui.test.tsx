// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const post = (id: string, handle = "ana") => makePost({ id, caption: `Post ${id}`, author: makeAuthor({ publicProfileId: `prof-${handle}`, handle }) });
const shown = () => screen.queryAllByRole("article").map((a) => a.getAttribute("data-post-id"));
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const listOf = (url: string) => new URL(url, "http://x").searchParams.get("list");
const MARKED: Record<string, ReturnType<typeof post>[]> = { saved: [post("old-saved")], liked: [post("old-liked", "ben")], hidden: [post("old-hidden")] };

async function open(marked = MARKED) {
  const feed = [post("one"), post("two", "ben"), post("three")];
  const sent: string[] = [], gone: string[] = [];
  const spy = mockSocialFetch({
    feedGet: (url) => Response.json({ items: listOf(url) ? marked[listOf(url)!] : feed, nextCursor: null }),
    interactPost: (url, body) => { sent.push(`${url.split("/").at(-2)} ${body.action}`); return Response.json({ ok: true }); },
  }, { me: makeMe() });
  spy.mockImplementation(((real) => async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("/api/social/blocks")) return real(input, init);
    if (init?.method === "DELETE") { gone.push(url.split("=")[1]); return Response.json({ ok: true }); }
    return Response.json({ people: [{ publicProfileId: "prof-ben", handle: "ben", displayName: "Ben" }, { publicProfileId: "prof-x", handle: null, displayName: null }] });
  })(spy.getMockImplementation()!));
  render(<CommunityWorkspace />);
  await waitFor(() => expect(shown()).toEqual(feed.map((p) => p.id)));
  return { sent, gone };
}

describe("the member's own lists", () => {
  it("opens saved, liked and hidden posts from the server, and goes back to the feed", async () => {
    await open();
    click("Your saved, liked and hidden posts");
    await waitFor(() => expect(shown()).toEqual(["old-saved"]));
    const lists = within(screen.getByRole("group", { name: "Your lists" }));
    fireEvent.click(lists.getByRole("button", { name: "Liked" }));
    await waitFor(() => expect(shown()).toEqual(["old-liked"]));
    fireEvent.click(lists.getByRole("button", { name: "Hidden" }));
    await waitFor(() => expect(shown()).toEqual(["old-hidden"]));
    click("All posts");
    await waitFor(() => expect(shown()).toEqual(["one", "two", "three"]));
    expect(screen.queryByRole("group", { name: "Your lists" })).toBeNull();
  });

  it("says what an empty list is for", async () => {
    await open({ ...MARKED, saved: [] });
    click("Your saved, liked and hidden posts");
    expect(await screen.findByText("Save a recipe from a post, and the post is kept here.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create first post" })).toBeNull();
  });

  it("hides a post, and puts it back in its place with Undo", async () => {
    const { sent } = await open();
    click("Hide, report or block @ben");
    click("Hide post");
    expect(shown()).toEqual(["one", "three"]);
    expect(await screen.findByText("Post hidden. You find it under Hidden.")).toBeTruthy();
    click("Undo");
    expect(shown()).toEqual(["one", "two", "three"]);
    await waitFor(() => expect(sent).toEqual(["two not_interested", "two interested"]));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows a hidden post again from the Hidden list", async () => {
    const { sent } = await open();
    click("Your saved, liked and hidden posts");
    fireEvent.click(await screen.findByRole("button", { name: "Hidden" }));
    await waitFor(() => expect(shown()).toEqual(["old-hidden"]));
    click("Hide, report or block @ana");
    click("Show again");
    await waitFor(() => expect(sent).toEqual(["old-hidden interested"]));
    expect(shown()).toEqual([]);
  });
});

describe("undo a block", () => {
  it("offers Undo right after a block, and shows the posts again", async () => {
    const { gone } = await open();
    click("Hide, report or block @ben");
    click("Block");
    expect(shown()).toEqual(["one", "three"]);
    expect(await screen.findByText("You blocked @ben.")).toBeTruthy();
    click("Undo");
    await waitFor(() => expect(shown()).toEqual(["one", "two", "three"]));
    expect(gone).toEqual(["prof-ben"]);
  });

  it("lists blocked accounts in the profile, also one that left", async () => {
    const { gone } = await open();
    click("Profile & Flex Chips");
    click("Blocked accounts");
    expect(await screen.findByRole("button", { name: "Unblock A member who left" })).toBeTruthy();
    click("Unblock @ben");
    await waitFor(() => expect(screen.queryByText("@ben", { selector: "span" })).toBeNull());
    expect(gone).toEqual(["prof-ben"]);
  });
});
