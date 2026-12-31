// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const ben = makeAuthor({ publicProfileId: "prof-ben", handle: "ben", displayName: "Ben Cook", bio: "Beans and bikes", followerCount: 4, isFollowing: false });
const post = (id: string, author = ben) => makePost({ id, caption: `Post ${id}`, author });
const shown = () => screen.queryAllByRole("article").map((a) => a.getAttribute("data-post-id"));
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function open() {
  const me = makeMe(), self = makeAuthor({ publicProfileId: me.profile!.publicProfileId, handle: me.profile!.handle });
  const sent: string[] = [], asked: string[] = [];
  const spy = mockSocialFetch({
    feedGet: (url) => {
      const who = new URL(url, "http://x").searchParams.get("author");
      if (who === "ben") return Response.json({ items: [post("ben-2"), post("ben-1")], nextCursor: null, person: ben });
      if (who === self.handle) return Response.json({ items: [], nextCursor: null, person: self });
      if (who) return Response.json({ error: "profile_not_found", message: "This profile is not here any more." }, { status: 404 });
      return Response.json({ items: [post("one", makeAuthor({ publicProfileId: "prof-ana", handle: "ana" })), post("ben-2")], nextCursor: null });
    },
  }, { me });
  spy.mockImplementation(((real) => async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("/api/social/profiles")) return real(input, init);
    if (init?.method === "POST") { sent.push(`${url.split("/").at(-1)} ${JSON.parse(String(init.body)).action}`); return Response.json({ ok: true }); }
    const q = new URL(url, "http://x").searchParams.get("q") ?? "";
    asked.push(q);
    return Response.json({ people: q === "zed" ? [] : [ben] });
  })(spy.getMockImplementation()!));
  render(<CommunityWorkspace />);
  await waitFor(() => expect(shown()).toEqual(["one", "ben-2"]));
  return { sent, asked, self };
}

describe("a person's profile", () => {
  it("opens from a post, with their posts, and goes back to the feed", async () => {
    await open();
    click("Open the profile of @ben");
    const card = await screen.findByRole("region", { name: "Profile of @ben" });
    await waitFor(() => expect(shown()).toEqual(["ben-2", "ben-1"]));
    expect(card.textContent).toContain("Ben Cook");
    expect(card.textContent).toContain("Beans and bikes");
    expect(card.textContent).toContain("4 followers");
    click("All posts");
    await waitFor(() => expect(shown()).toEqual(["one", "ben-2"]));
    expect(screen.queryByRole("region", { name: "Profile of @ben" })).toBeNull();
  });

  it("follows from the profile, and the posts agree", async () => {
    const { sent } = await open();
    click("Open the profile of @ben");
    const card = within(await screen.findByRole("region", { name: "Profile of @ben" }));
    fireEvent.click(await card.findByRole("button", { name: "Follow" }));
    expect(card.getByRole("button", { name: "Following" }).getAttribute("aria-pressed")).toBe("true");
    expect(card.getByText(/5 followers/)).toBeTruthy();
    expect(within(document.getElementById("post-ben-1")!).getByRole("button", { name: "Following" })).toBeTruthy();
    await waitFor(() => expect(sent).toEqual(["ben follow"]));
  });

  it("blocks from the profile, goes back to the feed and offers Undo", async () => {
    const { sent } = await open();
    click("Open the profile of @ben");
    const card = within(await screen.findByRole("region", { name: "Profile of @ben" }));
    fireEvent.click(await card.findByRole("button", { name: "Block" }));
    expect(await screen.findByText("You blocked @ben.")).toBeTruthy();
    await waitFor(() => expect(shown()).toEqual(["one"]));
    expect(sent).toEqual(["ben block"]);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("shows the member's own posts, with nothing to follow or report", async () => {
    const { self } = await open();
    click("Profile & Flex Chips");
    click("See your posts");
    const card = await screen.findByRole("region", { name: `Profile of @${self.handle}` });
    expect(await screen.findByText("No posts yet")).toBeTruthy();
    expect(within(card).getAllByRole("button").map((b) => b.textContent)).toEqual(["All posts"]);
  });
});

describe("Find people", () => {
  it("starts with the people followed, searches after a pause, and opens a profile", async () => {
    const { asked } = await open();
    click("Find people");
    expect(await screen.findByText("People you follow")).toBeTruthy();
    const field = screen.getByRole("searchbox", { name: "Search people" });
    for (const typed of ["z", "ze", "zed"]) fireEvent.change(field, { target: { value: typed } });
    expect(await screen.findByText('Nobody found for "zed".')).toBeTruthy();
    expect(asked).toEqual(["", "zed"]);
    fireEvent.change(field, { target: { value: "ben" } });
    fireEvent.click(await screen.findByRole("button", { name: /Ben Cook/ }));
    expect(await screen.findByRole("region", { name: "Profile of @ben" })).toBeTruthy();
    await waitFor(() => expect(shown()).toEqual(["ben-2", "ben-1"]));
    await waitFor(() => expect(screen.queryByRole("searchbox", { name: "Search people" })).toBeNull());
  });
});
