// @vitest-environment jsdom
// "Following (N)" moves with a follow, an unfollow and a block, and takes the step back when the server refuses it.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1, UI_USER_2 } from "./_ui-harness";

setupSocialUi(UI_USER_1, { ready: true });

const count = (n: number) => screen.findByRole("button", { name: `Following (${n})` });
const followed = makePost({ author: makeAuthor({ isFollowing: true }) });
const refused = () => Response.json({ error: "social_unavailable" }, { status: 503 });

describe("the Following number", () => {
  it("goes up with a follow and down with an unfollow", async () => {
    mockSocialFetch({}, { me: makeMe(), posts: [makePost()] });
    render(<CommunityWorkspace />);
    await count(5);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    await count(6);
    fireEvent.click(screen.getByRole("button", { name: "Following", pressed: true }));
    await count(5);
  });

  it.each([["follow", makePost(), "Follow", 6], ["unfollow", followed, "Following", 4]] as const)(
    "takes a refused %s back", async (_, post, button, shown) => {
      let answer: (r: Response) => void = () => {};
      mockSocialFetch({ interactPost: () => new Promise<Response>((resolve) => { answer = resolve; }) }, { me: makeMe(), posts: [post] });
      render(<CommunityWorkspace />);
      fireEvent.click(await screen.findByRole("button", { name: button, pressed: button === "Following" }));
      await count(shown);
      await act(async () => answer(refused()));
      await count(5);
    });

  it.each([["goes down when a followed person is blocked", true, 4], ["stays when the block is refused", false, 5]] as const)(
    "%s", async (_, ok, shown) => {
      mockSocialFetch(ok ? {} : { interactPost: refused }, { me: makeMe(), posts: [followed] });
      render(<CommunityWorkspace />);
      await count(5);
      fireEvent.click(await screen.findByRole("button", { name: "Report or block @peer_chef" }));
      fireEvent.click(screen.getByRole("button", { name: "Block" }));
      if (!ok) await screen.findByRole("alert");
      await count(shown);
    });

  it("leaves the next account's number alone when a follow of the first fails late", async () => {
    let answer: (r: Response) => void = () => {}, me = makeMe();
    mockSocialFetch({ profileGet: () => Response.json(me), interactPost: () => new Promise<Response>((resolve) => { answer = resolve; }) },
      { posts: [makePost()] });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    await count(6);
    me = makeMe({ profile: { ...makeMe().profile!, publicProfileId: "prof-9", followingCount: 9 } });
    await act(async () => { unbindAccount(); markAccountReady(bindAccount(UI_USER_2)); });
    await count(9);
    await act(async () => answer(refused()));
    await count(9);
  });
});
