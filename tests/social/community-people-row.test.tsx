// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeAuthor, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();
const native = Element.prototype.scrollIntoView;
afterEach(() => { Element.prototype.scrollIntoView = native; });

it.each(["For You", "Discover", "Clubs & Challenges"])("a tap on a followed person's picture in %s opens their post", async (view) => {
  const shown: string[] = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { shown.splice(0, shown.length, this.id); });
  mockSocialFetch({}, { posts: [makePost({ id: "first" }),
    makePost({ id: "friend", author: makeAuthor({ publicProfileId: "prof-3", handle: "friend_cook", isFollowing: true }) })] });
  render(<CommunityWorkspace />);
  const picture = await screen.findByRole("button", { name: "View @friend_cook’s post" });
  fireEvent.click(within(screen.getByRole("group", { name: "Community view" })).getByRole("button", { name: view }));
  fireEvent.click(picture);
  await waitFor(() => expect(shown).toEqual(["post-friend"]));
  // The keyboard goes on from the post, not from the picture at the top of the page.
  expect(document.activeElement?.id).toBe("post-friend");
  expect(screen.getByTestId("community-feed")).toBeTruthy();
});
