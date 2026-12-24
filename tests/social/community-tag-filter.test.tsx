// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const TAGGED = makePost({ caption: "Quick lentil soup", tags: ["lunch"] });
const feedParamsOf = (spy: ReturnType<typeof mockSocialFetch>) =>
  spy.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/social/feed"))
    .map((u) => Object.fromEntries(new URL(u, "http://localhost").searchParams));

/** Answers like the server: a city or tag that no post carries gives an empty feed. */
async function openFeed() {
  const spy = mockSocialFetch({
    feedGet: (url) => {
      const q = new URL(url, "http://localhost").searchParams;
      const hit = (!q.has("city") || q.get("city") === TAGGED.city) && (!q.has("tag") || TAGGED.tags.includes(q.get("tag")!));
      return Response.json({ items: hit ? [TAGGED] : [], nextCursor: null });
    },
  }, { me: makeMe() });
  render(<CommunityWorkspace />);
  await screen.findByText(TAGGED.caption);
  return spy;
}

describe("a tag button on a community post", () => {
  it("shows posts with that tag, and a second tap keeps them", async () => {
    const spy = await openFeed();
    fireEvent.click(screen.getByRole("button", { name: "#lunch" }));
    await waitFor(() => expect(feedParamsOf(spy)).toEqual([{ filter: "for_you" }, { filter: "for_you", tag: "lunch" }]));
    await screen.findByText(TAGGED.caption);
    expect((screen.getByLabelText("Search city or tag") as HTMLInputElement).value).toBe("#lunch");

    fireEvent.click(screen.getByRole("button", { name: "#lunch" }));
    expect(screen.getByText(TAGGED.caption)).toBeTruthy();
    expect(screen.queryByText("No posts in this view yet")).toBeNull();
  });

  it("opens For You from Following, where the filter can be seen and cleared", async () => {
    const spy = await openFeed();
    fireEvent.click(within(screen.getByRole("group", { name: "Community view" })).getByRole("button", { name: "Following" }));
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual({ filter: "following" }));
    fireEvent.click(await screen.findByRole("button", { name: "#lunch" }));
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual({ filter: "for_you", tag: "lunch" }));
    expect((screen.getByLabelText("Search city or tag") as HTMLInputElement).value).toBe("#lunch");
  });
});
