// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { ACCOUNT_HEADER, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1, UI_USER_2 } from "./_ui-harness";

const OTHER_TOP = makePost({
  id: "post-other-top", caption: "Peer top savory bowl", tags: ["savory"], mealCostCents: 700,
  author: makeAuthor({ publicProfileId: "prof-2", handle: "peer_top", displayName: "Jordan", bio: "Bowls" }),
  createdAt: "2026-12-12T12:00:00.000Z",
});
const OWN_POST = makePost({
  id: "post-own-mid", caption: "My own oats bowl to withdraw", tribe: "sweet", tags: ["savory"], mealCostCents: 700,
  author: makeAuthor({ publicProfileId: "prof-1", handle: "me_jadas", displayName: "Sam", bio: "Meal prepping daily", tribe: "sweet", followerCount: 3, followingCount: 5 }),
  createdAt: "2026-12-12T11:00:00.000Z",
});
const OTHER_BOT = makePost({
  id: "post-other-bot", caption: "Peer bottom crisp salad", tags: ["savory"], mealCostCents: 700,
  author: { ...OTHER_TOP.author, publicProfileId: "prof-3", handle: "peer_bottom", displayName: "Taylor" },
  createdAt: "2026-12-12T10:00:00.000Z",
});
const ACCT_2_POST = makePost({
  id: "post-acct2", caption: "Second account fresh feed post", tags: ["savory"], mealCostCents: 700,
  author: makeAuthor({ publicProfileId: "prof-acct2", handle: "second_member", displayName: "Riley", bio: "Runner", city: "Austin", followerCount: 1, followingCount: 1 }),
  createdAt: "2026-12-12T12:30:00.000Z",
});

const openWithdraw = (card: HTMLElement) => {
  fireEvent.click(within(card).getByRole("button", { name: "Withdraw post" }));
  fireEvent.click(within(card).getByRole("button", { name: "Withdraw now" }));
};
const articleIds = (el: HTMLElement) => within(el).getAllByRole("article").map((a) => a.getAttribute("data-post-id"));

setupSocialUi(UI_USER_1);

describe("CommunityFeed withdraw post UI", () => {
  it("shows Withdraw post only on own posts, asks once for confirmation, supports cancel, and removes card on success", async () => {
    const fetchSpy = mockSocialFetch({
      postDelete: () => Response.json({ ok: true, id: OWN_POST.id, status: "removed" }),
    }, { posts: [OTHER_TOP, OWN_POST, OTHER_BOT] });

    render(<CommunityWorkspace />);
    await screen.findByText(OWN_POST.caption);
    const feed = screen.getByTestId("community-feed");
    const articles = within(feed).getAllByRole("article");
    expect(articles).toHaveLength(3);
    expect(within(articles[0]).queryByRole("button", { name: /withdraw post/i })).toBeNull();
    expect(within(articles[2]).queryByRole("button", { name: /withdraw post/i })).toBeNull();

    const ownCard = articles[1];
    const trigger = within(ownCard).getByRole("button", { name: "Withdraw post" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(within(ownCard).getByRole("button", { name: "Withdraw now" })).toBeTruthy();
    expect(fetchSpy.mock.calls.filter(([, i]) => (i?.method ?? "GET").toUpperCase() === "DELETE")).toHaveLength(0);

    fireEvent.click(within(ownCard).getByRole("button", { name: "Cancel" }));
    expect(within(ownCard).queryByRole("button", { name: "Withdraw now" })).toBeNull();
    expect(fetchSpy.mock.calls.filter(([, i]) => (i?.method ?? "GET").toUpperCase() === "DELETE")).toHaveLength(0);

    openWithdraw(ownCard);
    await waitFor(() => expect(screen.queryByText(OWN_POST.caption)).toBeNull());
    const delCall = fetchSpy.mock.calls.find(([u, i]) => String(u) === `/api/social/posts/${OWN_POST.id}` && (i?.method ?? "GET").toUpperCase() === "DELETE");
    expect(new Headers(delCall?.[1]?.headers).get(ACCOUNT_HEADER)).toBe(UI_USER_1);
    expect(articleIds(feed)).toEqual([OTHER_TOP.id, OTHER_BOT.id]);
  });

  it("restores the withdrawn card in its original position with a plain message when DELETE fails", async () => {
    let rejectDelete!: (res: Response) => void;
    mockSocialFetch({ postDelete: () => new Promise<Response>((r) => { rejectDelete = r; }) }, { posts: [OTHER_TOP, OWN_POST, OTHER_BOT] });
    render(<CommunityWorkspace />);
    await screen.findByText(OWN_POST.caption);
    const feed = screen.getByTestId("community-feed");
    openWithdraw(within(feed).getAllByRole("article")[1]);
    await waitFor(() => expect(screen.queryByText(OWN_POST.caption)).toBeNull());

    await act(async () => {
      rejectDelete(Response.json({ error: "social_unavailable", message: "Could not withdraw post right now." }, { status: 503 }));
    });
    await screen.findByText("Could not withdraw post right now.");
    expect(articleIds(feed)).toEqual([OTHER_TOP.id, OWN_POST.id, OTHER_BOT.id]);
  });

  it("ignores a late DELETE failure or response after an account switch so the new account's list is untouched", async () => {
    let settleDelete!: (res: Response) => void;
    let activeUser = UI_USER_1;
    mockSocialFetch({
      profileGet: () => Response.json(activeUser === UI_USER_2
        ? makeMe({ profile: { publicProfileId: "prof-acct2", handle: "second_member", displayName: "Riley", bio: "Runner", tribe: "salty", city: "Austin", followerCount: 1, followingCount: 1, badges: [] } })
        : makeMe()),
      feedGet: () => Response.json({ items: [activeUser === UI_USER_2 ? ACCT_2_POST : OWN_POST], nextCursor: null }),
      postDelete: () => new Promise<Response>((r) => { settleDelete = r; }),
    });
    render(<CommunityWorkspace />);
    await screen.findByText(OWN_POST.caption);
    openWithdraw(within(screen.getByTestId("community-feed")).getAllByRole("article")[0]);

    await act(async () => { activeUser = UI_USER_2; unbindAccount(); markAccountReady(bindAccount(UI_USER_2)); });
    await screen.findByText(ACCT_2_POST.caption);
    await act(async () => {
      settleDelete(Response.json({ error: "social_unavailable", message: "Stale withdraw error from account 1" }, { status: 503 }));
    });
    expect(screen.getByText(ACCT_2_POST.caption)).toBeTruthy();
    expect(screen.queryByText(OWN_POST.caption)).toBeNull();
    expect(screen.queryByText("Stale withdraw error from account 1")).toBeNull();
    expect(articleIds(screen.getByTestId("community-feed"))).toEqual([ACCT_2_POST.id]);
  });

  it("ignores a late DELETE failure after a lost session (sign-out) so cleared state stays empty", async () => {
    let settleDelete!: (res: Response) => void;
    mockSocialFetch({ postDelete: () => new Promise<Response>((r) => { settleDelete = r; }) }, { posts: [OWN_POST] });
    render(<CommunityWorkspace />);
    await screen.findByText(OWN_POST.caption);
    openWithdraw(within(screen.getByTestId("community-feed")).getAllByRole("article")[0]);

    await act(async () => { unbindAccount(); });
    await act(async () => {
      settleDelete(Response.json({ error: "social_unavailable", message: "Late error after sign-out" }, { status: 503 }));
    });
    expect(screen.queryByText(OWN_POST.caption)).toBeNull();
    expect(screen.queryByText("Late error after sign-out")).toBeNull();
  });
});
