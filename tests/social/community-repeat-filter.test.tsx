// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const EMPTY = "No posts in this view yet";

describe("choosing the same feed filter again", () => {
  async function openFeed() {
    const feed = { loads: 0, hold: null as Promise<void> | null };
    mockSocialFetch({ feedGet: async () => {
      feed.loads += 1;
      await feed.hold;
      return Response.json({ items: [makePost({ caption: "Prep day", tags: ["high-protein"] })], nextCursor: null });
    } }, { me: makeMe() });
    render(<CommunityWorkspace />);
    await screen.findAllByText("Prep day");
    return feed;
  }

  it("keeps the posts when the same tag is tapped twice", async () => {
    const feed = await openFeed();
    fireEvent.click(screen.getByRole("button", { name: /high-protein/ }));
    await waitFor(() => expect(feed.loads).toBe(2));
    await screen.findAllByText("Prep day");
    fireEvent.click(screen.getAllByRole("button", { name: /high-protein/ }).at(-1)!);
    expect(screen.getAllByText("Prep day").length).toBeGreaterThan(0);
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(feed.loads).toBe(2);
  });

  it("does not load again for a space, and keeps the space in the search box", async () => {
    const feed = await openFeed();
    const search = screen.getByLabelText("Search city or tag") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "LA" } });
    await waitFor(() => expect(feed.loads).toBe(2));
    await screen.findAllByText("Prep day");
    fireEvent.change(search, { target: { value: "LA " } });
    expect(search.value).toBe("LA ");
    expect(screen.getAllByText("Prep day").length).toBeGreaterThan(0);
    expect(feed.loads).toBe(2);
  });

  it("shows that it is loading, not an empty feed, when a filter is set and taken back at once", async () => {
    const feed = await openFeed();
    let release = () => {};
    feed.hold = new Promise<void>((ok) => { release = ok; });
    const search = screen.getByLabelText("Search city or tag");
    fireEvent.change(search, { target: { value: "LA" } });
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.getByRole("status", { name: "Loading posts" })).toBeTruthy();
    release();
    await screen.findAllByText("Prep day");
  });
});
