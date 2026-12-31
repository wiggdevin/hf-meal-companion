// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();
const guides = () => screen.queryByTestId("private-learning-view");

describe("the learning guides for a member", () => {
  it("are on Discover, and open there", async () => {
    mockSocialFetch({}, { posts: [makePost()] });
    render(<CommunityWorkspace />);
    await screen.findByText("Sample post");
    expect(guides()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    expect(guides()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Recovery" }));
    fireEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(screen.getByRole("dialog", { name: "Sleep, hydration, and fatigue signals" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clubs & Challenges" }));
    expect(guides()).toBeNull();
  });
  it("fill a feed that has no posts yet, but not one that is still loading", async () => {
    // Every request waits for this. The page can ask after the skeleton is there, or ask twice, on a slow machine.
    let answer = () => {};
    const waiting = new Promise<void>((done) => { answer = done; });
    mockSocialFetch({ feedGet: async () => { await waiting; return Response.json({ items: [], nextCursor: null }); } });
    render(<CommunityWorkspace />);
    await screen.findByLabelText("Loading posts");
    expect(guides()).toBeNull();
    answer();
    await screen.findByText("No posts in this view yet");
    await waitFor(() => expect(guides()).toBeTruthy());
  });
  it("stay when the posts of Discover cannot be loaded", async () => {
    mockSocialFetch({ feedGet: () => Response.json({ error: "social_unavailable" }, { status: 503 }) });
    render(<CommunityWorkspace />);
    await screen.findByRole("button", { name: "Discover" });
    fireEvent.click(screen.getByRole("button", { name: "Discover" }));
    expect(guides()).toBeTruthy();
  });
});
