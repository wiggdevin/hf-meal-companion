// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import type { ClubMember, SocialClubView } from "@/lib/social/types";
import { makeAuthor, makeClub, makeMe, makePost, mockSocialFetch, setupSocialUi, type FetchHandlers } from "./_ui-harness";

setupSocialUi();

const CLUB = makeClub({ creatorHandle: "peer_chef" });
const MEMBERS: ClubMember[] = [
  { publicProfileId: "prof-2", handle: "peer_chef", displayName: "Peer Chef", role: "owner" },
  { publicProfileId: "prof-3", handle: "runner_r", displayName: "Rae", role: "member" },
];
const share = vi.fn(), copy = vi.fn();
/** The server: what it knows of the club depends on whether the viewer joined. */
function serve(joined: boolean, handlers: FetchHandlers = {}) {
  const club = (): SocialClubView => ({ ...CLUB, joined, viewerRole: joined ? "member" : null, memberCount: joined ? 6 : 5 });
  const asked: string[] = [];
  mockSocialFetch({
    clubsGet: () => Response.json({ clubs: [club()], next: null }),
    clubsPost: (body) => {
      joined = body.action === "join_club";
      return Response.json(joined ? { club: club() } : { ok: true });
    },
    feedGet: (url) => {
      asked[asked.length] = url;
      const inClub = url.includes("club=");
      return Response.json(inClub ? { items: joined ? [makePost({ id: "tempo", caption: "Easy miles today" })] : [], nextCursor: null, club: club(), members: joined ? MEMBERS : [] }
        : { items: [makePost({ id: "other", caption: "Anything else" })], nextCursor: null });
    },
    ...handlers,
  });
  return asked;
}
/** The club stands above its challenges, which can be joined too. */
const membership = (club: HTMLElement) => within(club).getAllByRole("button", { name: /^(Join|Leave)$/ })[0];
const page = () => screen.findByRole("region", { name: "Club Austin Tempo Runners" });
const visit = (search: string) => { window.history.replaceState(null, "", `/community${search}`); render(<CommunityWorkspace />); };

beforeEach(() => {
  share.mockReset(); copy.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.create(window.navigator, { share: { value: undefined, configurable: true }, clipboard: { value: { writeText: copy } } }) as Navigator);
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("the page of a club", () => {
  it("opens from the list of clubs, with an address of its own, and goes back to the list", async () => {
    serve(true);
    visit("");
    const clubsTab = await screen.findByRole("button", { name: "Clubs & Challenges" });
    fireEvent.click(clubsTab);
    fireEvent.click(await screen.findByRole("button", { name: "Austin Tempo Runners" }));
    const club = await page();
    await waitFor(() => expect(document.activeElement).toBe(club));
    expect(window.location.search).toBe("?club=austin-tempo");
    expect(clubsTab.getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByText("Easy miles today")).toBeTruthy();
    expect(screen.queryByText("Anything else")).toBeNull();

    fireEvent.click(within(club).getByRole("button", { name: "All clubs" }));
    await screen.findByTestId("clubs-panel");
    expect(window.location.search).toBe("");
  });

  it("opens from an invite, says what joining shows, and then shows it", async () => {
    const asked = serve(false);
    visit("?club=Austin-Tempo");
    const club = await page();
    expect(asked.at(-1)).toContain("club=austin-tempo");
    expect(within(club).getByText("Join to see who is in the club and what they post. The other members see you too.")).toBeTruthy();
    expect(within(club).queryByText("Members")).toBeNull();
    expect(screen.queryByText("No posts yet")).toBeNull();

    fireEvent.click(membership(club));
    expect(await screen.findByText("Easy miles today")).toBeTruthy();
    fireEvent.click(within(await page()).getByRole("button", { name: /^Members/ }));
    expect(within(await page()).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Peer Chef@peer_chef · Started the club", "Rae@runner_r"]);
    expect(within(await page()).getByText("And 4 more.")).toBeTruthy();
  });

  it("takes the members and their posts away when the viewer leaves", async () => {
    serve(true);
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(membership(await page()));
    await waitFor(() => expect(screen.queryByText("Easy miles today")).toBeNull());
    expect(within(await page()).queryByRole("button", { name: /^Members/ })).toBeNull();
    expect(membership(await page()).textContent).toBe("Join");
  });

  it("drops more posts of the members that arrive after the viewer left", async () => {
    let late = (_: Response) => {}, joined = true;
    const club = () => ({ ...CLUB, joined, viewerRole: joined ? "member" : null });
    serve(true, {
      clubsPost: () => { joined = false; return Response.json({ ok: true }); },
      feedGet: (url) => url.includes("cursor=") ? new Promise<Response>((done) => { late = done; })
        : Response.json({ items: joined ? [makePost({ id: "tempo", caption: "Easy miles today" })] : [], nextCursor: joined ? "next" : null, club: club(), members: joined ? MEMBERS : [] }),
    });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    fireEvent.click(membership(await page()));
    await waitFor(() => expect(screen.queryByText("Easy miles today")).toBeNull());
    late(Response.json({ items: [makePost({ id: "late", caption: "Track night" })], nextCursor: null }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("Track night")).toBeNull();
  });

  it("opens a member's profile, and leaves out someone who was just blocked", async () => {
    serve(true, { interactPost: () => Response.json({ ok: true }) });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(within(await page()).getByRole("button", { name: /^Members/ }));
    fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(async () => expect(within(await page()).getAllByRole("listitem")).toHaveLength(1));
    fireEvent.click(within(await page()).getByRole("button", { name: /^Rae/ }));
    expect(await screen.findByRole("region", { name: "Profile of @runner_r" })).toBeTruthy();
    expect(window.location.search).toBe("");
  });

  it("waits for someone who has to join Community first", async () => {
    let member = false;
    serve(false, { profileGet: () => Response.json(member ? makeMe() : { ...makeMe(), adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null }) });
    visit("?club=austin-tempo");
    expect(await screen.findByText("You opened a link to a club. Join the community to see it.")).toBeTruthy();
    expect(window.location.search).toBe("?club=austin-tempo");
    member = true;
    const { bindAccount, markAccountReady } = await import("@/lib/device/account");
    markAccountReady(bindAccount("11111111-1111-4111-8111-111111111111"));
    expect(await page()).toBeTruthy();
  });

  it("says that a club is gone, with a way back", async () => {
    serve(false, { feedGet: () => Response.json({ error: "club_not_found", message: "Club not found." }, { status: 404 }) });
    visit("?club=gone-club");
    expect((await screen.findByRole("alert")).textContent).toMatch(/not found|not there|no longer/i);
    fireEvent.click(screen.getByRole("button", { name: "All clubs" }));
    await screen.findByTestId("clubs-panel");
  });
});

describe("inviting to a club", () => {
  const LINK = "http://localhost:3000/community?club=austin-tempo";
  const invite = async () => fireEvent.click(within(await page()).getByRole("button", { name: "Invite" }));

  it("copies the link where the phone has no share menu", async () => {
    serve(false);
    visit("?club=austin-tempo");
    await invite();
    expect(await screen.findByText("The invite link is copied.")).toBeTruthy();
    expect(copy.mock.calls).toEqual([[LINK]]);
  });

  it("shows the link when it cannot be copied", async () => {
    copy.mockRejectedValue(new Error("denied"));
    serve(false);
    visit("?club=austin-tempo");
    await invite();
    expect(await screen.findByText(`Copy this link: ${LINK}`)).toBeTruthy();
  });

  it("uses the share menu, and says nothing when it is closed again", async () => {
    Object.defineProperty(navigator, "share", { value: share });
    share.mockRejectedValue(Object.assign(new Error("closed"), { name: "AbortError" }));
    serve(false);
    visit("?club=austin-tempo");
    await invite();
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: "Austin Tempo Runners", url: LINK,
      text: "Join “Austin Tempo Runners” in JADOS Community. It is for adults (18+)." }));
    expect(copy).not.toHaveBeenCalled();
    expect(screen.queryByText(/invite link is copied|Copy this link/)).toBeNull();
  });
});

it("knows a post by someone who is not in the open club from a post of a member", async () => {
  serve(false, { postsPost: () => Response.json({ post: makePost({ id: "new", author: makeAuthor({ publicProfileId: "prof-1", handle: "me_jadas" }), caption: "My first run" }) }, { status: 201 }) });
  visit("?club=austin-tempo");
  await page();
  fireEvent.click(screen.getByRole("button", { name: "Create a post" }));
  const sheet = await screen.findByRole("dialog", { name: "New JADOS post" });
  fireEvent.click(within(sheet).getByRole("button", { name: "Tip" }));
  fireEvent.change(within(sheet).getByLabelText("Caption"), { target: { value: "My first run" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "Publish post" }));
  expect(await screen.findByText("Your post is in the feed.")).toBeTruthy();
  expect(document.getElementById("post-new")).toBeNull();
});
