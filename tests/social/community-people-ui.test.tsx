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

async function open({ act, more = null }: { act?: () => Response | Promise<Response>; more?: string | null } = {}) {
  const me = makeMe(), self = makeAuthor({ publicProfileId: me.profile!.publicProfileId, handle: me.profile!.handle });
  const sent: string[] = [], asked: string[] = [];
  const spy = mockSocialFetch({
    feedGet: (url) => {
      const who = new URL(url, "http://x").searchParams.get("author");
      if (who === "ben" && url.includes("cursor=")) return Response.json({ items: [post("ben-0")], nextCursor: null });
      if (who === "ben") return Response.json({ items: [post("ben-2"), post("ben-1")], nextCursor: more, person: ben });
      if (who === self.handle) return Response.json({ items: [], nextCursor: null, person: self });
      if (who) return Response.json({ error: "profile_not_found", message: "This profile is not here any more." }, { status: 404 });
      return Response.json({ items: [post("one", makeAuthor({ publicProfileId: "prof-ana", handle: "ana" })), post("ben-2")], nextCursor: null });
    },
  }, { me });
  spy.mockImplementation(((real) => async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("/api/social/profiles")) return real(input, init);
    if (init?.method === "POST") { sent.push(`${url.split("/").at(-1)} ${JSON.parse(String(init.body)).action}`); return act ? act() : Response.json({ ok: true }); }
    const q = new URL(url, "http://x").searchParams.get("q") ?? "";
    asked.push(q);
    if (q === "late") await new Promise((done) => setTimeout(done, 60));
    return Response.json({ people: q === "zed" ? [] : [q === "late" ? { ...ben, displayName: "Late Answer" } : ben], more: q === "many" });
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
    await waitFor(() => expect(document.activeElement).toBe(card)); // the focus moves one frame after the profile shows
    click("All posts");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "JADOS Community feed" })));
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
    fireEvent.click(card.getByRole("button", { name: "Following" }));
    await waitFor(() => expect(sent).toEqual(["ben follow", "ben unfollow"]));
    expect(card.getByText(/4 followers/)).toBeTruthy();
  });

  it("takes the follow and the count back when it is refused", async () => {
    await open({ act: () => Response.json({ error: "x", message: "No luck." }, { status: 503 }) });
    click("Open the profile of @ben");
    const card = within(await screen.findByRole("region", { name: "Profile of @ben" }));
    fireEvent.click(await card.findByRole("button", { name: "Follow" }));
    expect(await screen.findByText("No luck.")).toBeTruthy();
    expect(card.getByRole("button", { name: "Follow" })).toBeTruthy();
    expect(card.getByText(/4 followers/)).toBeTruthy();
  });

  it("keeps who it is when more posts load", async () => {
    await open({ more: "next" });
    click("Open the profile of @ben");
    fireEvent.click(await screen.findByRole("button", { name: /Load more/ }));
    await waitFor(() => expect(shown()).toEqual(["ben-2", "ben-1", "ben-0"]));
    expect(screen.getByRole("region", { name: "Profile of @ben" }).textContent).toContain("Beans and bikes");
  });

  it("sends one block while the first is on its way, and does not say that there are no posts", async () => {
    let answer: (res: Response) => void = () => {};
    const { sent } = await open({ act: () => new Promise<Response>((done) => { answer = done; }) });
    click("Open the profile of @ben");
    const card = within(await screen.findByRole("region", { name: "Profile of @ben" }));
    const button = await card.findByRole("button", { name: "Block" });
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(sent).toEqual(["ben block"]));
    expect(screen.queryByText("No posts yet")).toBeNull();
    answer(Response.json({ ok: true }));
    expect(await screen.findByText("You blocked @ben.")).toBeTruthy();
  });

  it("says which clubs a block took the member out of, also after Undo", async () => {
    await open({ act: () => Response.json({ ok: true, left: ["Tempo Crew", "Oat Club"] }) });
    click("Open the profile of @ben");
    fireEvent.click(await within(await screen.findByRole("region", { name: "Profile of @ben" })).findByRole("button", { name: "Block" }));
    expect(await screen.findByText("You blocked @ben and left Tempo Crew and Oat Club.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/^You unblocked @ben\..* You are still out of Tempo Crew and Oat Club\. Join again if you want\.$/)).toBeTruthy();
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
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "Profile of @ben" })));
  });

  it("drops an answer that is late, reads @ as nothing, and says when there are more", async () => {
    const { asked } = await open();
    click("Find people");
    const field = await screen.findByRole("searchbox", { name: "Search people" });
    fireEvent.change(field, { target: { value: "@" } });
    expect(await screen.findByText("People you follow")).toBeTruthy();
    fireEvent.change(field, { target: { value: "late" } });
    await waitFor(() => expect(asked).toContain("late"));
    fireEvent.change(field, { target: { value: "many" } });
    expect(await screen.findByText("The closest members. Type more to find others.")).toBeTruthy();
    await new Promise((done) => setTimeout(done, 80));
    expect(screen.queryByText("Late Answer")).toBeNull();
  });
});
