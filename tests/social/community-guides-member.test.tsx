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
    let answer = (_res: Response) => {};
    mockSocialFetch({ feedGet: () => new Promise<Response>((done) => { answer = done; }) });
    render(<CommunityWorkspace />);
    await screen.findByLabelText("Loading posts");
    expect(guides()).toBeNull();
    answer(Response.json({ items: [], nextCursor: null }));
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
