// @vitest-environment jsdom
/** The next page is counted from the server's ranking, which an unlike, a block, an unfollow or a withdrawal changes. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const by = (handle: string, ids: string[]) =>
  ids.map((id) => makePost({ id, caption: `Post ${id}`, viewerLiked: id === "a1",
    author: makeAuthor({ publicProfileId: `prof-${handle}`, handle, isFollowing: true }) }));
const [a1, a2] = by("ana", ["a1", "a2"]);
const [b1, b2, b3, b4] = by("ben", ["b1", "b2", "b3", "b4"]);

const shown = () => screen.queryAllByRole("article").map((a) => a.getAttribute("data-post-id"));
const click = (name: RegExp | string) => act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[0]); });
const loadMore = () => click(/Load more/);

/** Pages of three, counted by offset, over a ranking that the request changes. */
async function open(change: () => void, ranking: () => ReturnType<typeof by>) {
  mockSocialFetch({
    interactPost: () => { change(); return Response.json({ ok: true }); },
    feedGet: (url) => {
      const from = Number(new URL(url, "http://x").searchParams.get("cursor") ?? 0);
      const all = ranking();
      return Response.json({ items: all.slice(from, from + 3), nextCursor: from + 3 < all.length ? String(from + 3) : null });
    },
  }, { me: makeMe() });
  render(<CommunityWorkspace />);
  await waitFor(() => expect(shown()).toHaveLength(3));
}

it("skips no post on the next page after a block", async () => {
  let all = [a1, b1, a2, b2, b3, b4];
  await open(() => { all = [b1, b2, b3, b4]; }, () => all);
  await click("Hide, report or block @ana");
  await click("Block");
  await loadMore();
  await waitFor(() => expect(shown()).toEqual(["b1", "b2", "b3"]));
  await loadMore();
  await waitFor(() => expect(shown()).toEqual(["b1", "b2", "b3", "b4"]));
  expect(screen.queryByRole("button", { name: /Load more/ })).toBeNull();
});

it("skips no post on the next page after a like is taken back", async () => {
  let all = [a1, b1, a2, b2, b3, b4];
  // Without the like, the posts that shared its tags fall behind.
  await open(() => { all = [b2, a1, b1, a2, b3, b4]; }, () => all);
  await click(/unlike|like/i);
  await loadMore();
  await waitFor(() => expect(shown()).toContain("b2"));
});

it("asks who to send your own post to", async () => {
  const mine = makePost({ id: "mine", author: makeAuthor({ publicProfileId: "prof-1", handle: "me_jadas" }) });
  mockSocialFetch({}, { me: makeMe(), posts: [mine] });
  render(<CommunityWorkspace />);
  await waitFor(() => expect(shown()).toEqual(["mine"]));
  await click("Share via DM");
  await waitFor(() => expect(screen.getByLabelText("Recipient @handle")).toBeTruthy());
});
