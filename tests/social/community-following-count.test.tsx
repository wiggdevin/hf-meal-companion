// @vitest-environment jsdom
// "Following (N)" is the server's number, read again after each follow, unfollow and block, refused or not.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { makeAuthor, makeMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1, UI_USER_2 } from "./_ui-harness";

setupSocialUi(UI_USER_1, { ready: true });

const count = (n: number) => screen.findByRole("button", { name: `Following (${n})` });
const followed = makePost({ author: makeAuthor({ isFollowing: true }) });
const refused = () => Response.json({ error: "social_unavailable" }, { status: 503 });

describe("the Following number", () => {
  /** A server that holds how many the viewer follows, and answers follow and unfollow when the test says. */
  function server(followingCount: number, post = makePost()) {
    const held = { count: followingCount, waiting: [] as ((r: Response) => void)[] };
    const me = () => makeMe({ profile: { ...makeMe().profile!, followingCount: held.count } });
    mockSocialFetch({
      profileGet: () => Response.json(me()),
      profilePut: () => Response.json(me()),
      interactPost: (_url, body) => body.action === "block" ? Response.json({ ok: true })
        : new Promise<Response>((resolve) => held.waiting.push(resolve)),
    }, { posts: [post] });
    render(<CommunityWorkspace />);
    return held;
  }
  const tap = async (name: string) => fireEvent.click(await screen.findByRole("button", { name, pressed: name === "Following" }));
  const block = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
  };
  const answer = (held: ReturnType<typeof server>, i: number, r: Response) => act(async () => held.waiting[i]!(r));
  const ok = () => Response.json({ ok: true });

  it("goes up with a follow and down with an unfollow", async () => {
    const held = server(5);
    await tap("Follow");
    held.count = 6;
    await answer(held, 0, ok());
    await count(6);
    await tap("Following");
    held.count = 5;
    await answer(held, 1, ok());
    await count(5);
  });

  it.each([["follow", makePost(), "Follow"], ["unfollow", followed, "Following"]] as const)(
    "stays when a %s is refused", async (_, post, button) => {
      const held = server(5, post);
      await tap(button);
      await answer(held, 0, refused());
      await screen.findByRole("alert");
      await count(5);
    });

  it("goes down when a followed person is blocked", async () => {
    const held = server(5, followed);
    await count(5);
    held.count = 4;
    await block();
    await count(4);
  });

  it("stays when a block is refused", async () => {
    mockSocialFetch({ interactPost: refused }, { me: makeMe(), posts: [followed] });
    render(<CommunityWorkspace />);
    await count(5);
    await block();
    await screen.findByRole("alert");
    await count(5);
  });

  it("keeps the newest read when an older one answers after it", async () => {
    const reads: ((r: Response) => void)[] = [];
    let held = false;
    const said = (followingCount: number) => Response.json(makeMe({ profile: { ...makeMe().profile!, followingCount } }));
    mockSocialFetch({ profileGet: () => held ? new Promise<Response>((resolve) => reads.push(resolve)) : said(5) },
      { posts: [makePost()] });
    render(<CommunityWorkspace />);
    await screen.findByRole("button", { name: "Follow" });
    held = true;
    await tap("Follow");
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    await tap("Following");
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => reads[1]!(said(5)));
    await act(async () => reads[0]!(said(6)));
    await count(5);
  });

  it("is right when a follow is refused after the same person was blocked", async () => {
    const held = server(5);
    await tap("Follow");
    await block();
    await answer(held, 0, refused());
    await count(5);
  });

  it("is right when a follow and the unfollow after it are both refused", async () => {
    const held = server(0);
    await tap("Follow");
    await tap("Following");
    await answer(held, 0, refused());
    await answer(held, 1, refused());
    await count(0);
  });

  it("is right when a follow is refused after the profile was saved", async () => {
    const held = server(5);
    await tap("Follow");
    fireEvent.click(await screen.findByRole("button", { name: "Profile & Flex Chips" }));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Save profile" })); });
    await answer(held, 0, refused());
    await count(5);
  });

  it("leaves the next account's number alone when a follow of the first fails late", async () => {
    let answer: (r: Response) => void = () => {}, me = makeMe();
    mockSocialFetch({ profileGet: () => Response.json(me), interactPost: () => new Promise<Response>((resolve) => { answer = resolve; }) },
      { posts: [makePost()] });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    me = makeMe({ profile: { ...makeMe().profile!, publicProfileId: "prof-9", followingCount: 9 } });
    await act(async () => { unbindAccount(); markAccountReady(bindAccount(UI_USER_2)); });
    await count(9);
    await act(async () => answer(refused()));
    await count(9);
  });
});
