// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const NO_MATCH = "No posts in this feed match that filter.";
const failed = () => Response.json({ error: "social_unavailable", message: "Community is not available right now." }, { status: 503 });
const loaded = (nextCursor: string | null = null) => Response.json({ items: [makePost({ caption: "Lentil bowl" })], nextCursor });

async function openDiscover() {
  fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
}

describe("Discover while the feed is not there", () => {
  it("says that the feed failed, not that no post matches, and tries again", async () => {
    const feedGet = vi.fn(failed);
    mockSocialFetch({ feedGet });
    render(<CommunityWorkspace />);
    await screen.findByText("Community is not available right now.");
    await openDiscover();
    expect(screen.getByRole("alert").textContent).toContain("Community is not available right now.");
    expect(screen.queryByText(NO_MATCH)).toBeNull();

    feedGet.mockImplementation(() => loaded());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^Lentil bowl, by Peer Chef/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows that it is loading, not that no post matches", async () => {
    let answer = (_: Response) => {};
    mockSocialFetch({ feedGet: () => new Promise<Response>((resolve) => { answer = resolve; }) });
    render(<CommunityWorkspace />);
    await screen.findByRole("status", { name: "Loading posts" });
    await openDiscover();
    expect(screen.getByRole("status", { name: "Loading posts" })).toBeTruthy();
    expect(screen.queryByText(NO_MATCH)).toBeNull();
    await act(async () => answer(loaded()));
    expect(await screen.findByRole("button", { name: /^Lentil bowl, by Peer Chef/ })).toBeTruthy();
  });

  it("keeps the posts on screen when loading more failed", async () => {
    mockSocialFetch({ feedGet: (url) => (url.includes("cursor=") ? failed() : loaded("next")) });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText("Community is not available right now.");
    await openDiscover();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Lentil bowl, by Peer Chef/ })).toBeTruthy();
  });

  it("does not show the feed's error in Clubs", async () => {
    mockSocialFetch({ feedGet: failed });
    render(<CommunityWorkspace />);
    await screen.findByText("Community is not available right now.");
    fireEvent.click(screen.getByRole("button", { name: "Clubs & Challenges" }));
    expect(screen.queryByText("Community is not available right now.")).toBeNull();
  });
});
