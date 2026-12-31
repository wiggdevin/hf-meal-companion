// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { holdClub, takeHeldClub } from "@/lib/social/held-club";
import { accountHandle } from "@/lib/device/account";
import type { ClubMember, SocialClubView } from "@/lib/social/types";
import { UI_USER_1, makeAuthor, makeClub, makeMe, makePost, mockSocialFetch, setupSocialUi, type FetchHandlers } from "./_ui-harness";

/** The address as the router of the app knows it. A test moves it with `goTo`. */
const router = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const watch = (go: () => void) => { router.listeners.add(go); return () => router.listeners.delete(go); };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(watch, () => window.location.search, () => "")) };
});
const goTo = (search: string) => act(() => { window.history.replaceState(null, "", `/community${search}`); for (const go of router.listeners) go(); });

setupSocialUi();

const CLUB = makeClub({ creatorHandle: "runner_r" });
const MEMBERS: ClubMember[] = [
  { publicProfileId: "prof-3", handle: "runner_r", displayName: "Rae", role: "owner" },
  { publicProfileId: "prof-2", handle: "peer_chef", displayName: "Peer Chef", role: "member" },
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
const membership = (club: HTMLElement) => within(club).getByRole("button", { name: /^(Join|Leave)$/ });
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

    // A browser takes the focus from a button that is switched off. jsdom leaves it there.
    fireEvent.click(membership(club)); (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    expect(await screen.findByText("Easy miles today")).toBeTruthy();
    // The button was off while it worked, so the keyboard goes to the head of the club.
    await waitFor(() => expect(document.activeElement).toBe(club));
    fireEvent.click(within(await page()).getByRole("button", { name: /^Members/ }));
    expect(within(await page()).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Rae@runner_r · Started the club", "Peer Chef@peer_chef"]);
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

  it("does so at once, also when the club cannot be read again", async () => {
    let left = false;
    serve(true, {
      clubsPost: () => { left = true; return Response.json({ ok: true }); },
      feedGet: () => left ? Response.json({ error: "social_unavailable", message: "Community is not available right now." }, { status: 503 })
        : Response.json({ items: [makePost({ id: "tempo", caption: "Easy miles today" })], nextCursor: null, club: { ...CLUB, joined: true, viewerRole: "member" }, members: MEMBERS }),
    });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(membership(await page()));
    expect(await screen.findByText("Community is not available right now.")).toBeTruthy();
    expect(screen.queryByText("Easy miles today")).toBeNull();
    expect(within(await page()).queryByRole("button", { name: /^Members/ })).toBeNull();
    expect(screen.queryByText(/No posts yet|Private learning/)).toBeNull();
  });

  it("does not bring them back when the club was opened again before the server knew", async () => {
    let answerLeave = (_: Response) => {}, answerOld = (_: Response) => {}, reads = 0;
    const inside = () => Response.json({ items: [makePost({ id: "tempo", caption: "Easy miles today" })], nextCursor: null, club: { ...CLUB, joined: true, viewerRole: "member" }, members: MEMBERS });
    serve(true, {
      clubsPost: () => new Promise<Response>((done) => { answerLeave = done; }),
      feedGet: (url) => { if (url.includes("club=")) reads += 1; return reads === 1 ? inside() : reads === 2 ? new Promise<Response>((done) => { answerOld = done; }) : Response.json({ items: [], nextCursor: null, club: CLUB, members: [] }); },
    });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(membership(await page()));
    fireEvent.click(within(await page()).getByRole("button", { name: "All clubs" }));
    fireEvent.click(await screen.findByRole("button", { name: "Austin Tempo Runners" }));
    await waitFor(() => expect(reads).toBe(2));
    await act(async () => { answerLeave(Response.json({ ok: true })); });
    await act(async () => { answerOld(inside()); });
    await waitFor(() => expect(membership(screen.getByRole("region", { name: "Club Austin Tempo Runners" })).textContent).toBe("Join"));
    expect(screen.queryByText("Easy miles today")).toBeNull();
  });

  it("leaves another club alone that was opened in the meantime", async () => {
    let answerJoin = (_: Response) => {};
    const other = makeClub({ id: "33333333-3333-4333-8333-333333333399", slug: "oat-club", name: "Oat Club", challenges: [] });
    serve(false, {
      clubsPost: () => new Promise<Response>((done) => { answerJoin = done; }),
      feedGet: (url) => Response.json({ items: [], nextCursor: null, club: url.includes("oat-club") ? other : CLUB, members: [] }),
    });
    visit("?club=austin-tempo");
    fireEvent.click(membership(await page()));
    goTo("?club=oat-club");
    const oats = await screen.findByRole("region", { name: "Club Oat Club" });
    await act(async () => { answerJoin(Response.json({ club: { ...CLUB, joined: true, viewerRole: "member" } })); });
    expect(within(oats).getByText("Oat Club")).toBeTruthy();
    expect(membership(oats).textContent).toBe("Join");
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
    expect(within(await page()).getByRole("button", { name: /^Members/ }).textContent).toContain("5");
    expect(within(await page()).getByText("And 4 more.")).toBeTruthy();
    fireEvent.click(within(await page()).getByRole("button", { name: /^Rae/ }));
    expect(await screen.findByRole("region", { name: "Profile of @runner_r" })).toBeTruthy();
    expect(window.location.search).toBe("");
  });

  it("reads the numbers of the club again after a block, and keeps the posts where they are", async () => {
    let blocked = false; const asked: string[] = [];
    const ch = { ...CLUB.challenges[0], joined: true, done: 1, shown: false };
    serve(true, { interactPost: () => { blocked = true; return Response.json({ ok: true }); }, feedGet: (url) => {
      asked[asked.length] = url;
      return Response.json({ items: [makePost({ id: "mine", caption: "Mine", author: makeAuthor({ publicProfileId: "prof-3", handle: "runner_r" }) }), makePost({ id: "tempo", caption: "Easy miles today" })].slice(0, url.includes("limit=1") ? 1 : 2),
        nextCursor: null, members: blocked ? MEMBERS.slice(0, 1) : MEMBERS, club: { ...CLUB, joined: true, viewerRole: "member", memberCount: blocked ? 5 : 6, challenges: [{ ...ch, participantCount: blocked ? 2 : 3, othersShown: blocked ? 0 : 1 }] } });
    } });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    expect(screen.getByRole("button", { name: /^Counts the others show/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Counts the others show/ })).toBeNull());
    expect(within(await page()).getByText(/2 joined/)).toBeTruthy();
    expect([asked.length, asked[1].includes("limit=1"), screen.queryByText("Mine") !== null]).toEqual([2, true, true]);
  });

  it("keeps what was done in it while an older answer was on its way", async () => {
    const waiting: ((res: Response) => void)[] = []; let reads = 0, shown = false;
    const view = (over: object = {}) => Response.json({ items: [makePost({ id: "tempo", caption: "Easy miles today" })], nextCursor: null, members: MEMBERS,
      club: { ...CLUB, joined: true, viewerRole: "member", challenges: [{ ...CLUB.challenges[0], joined: true, done: 1, shown, showKey: "k", othersShown: 0, ...over }] } });
    serve(true, { interactPost: () => Response.json({ ok: true }), clubsPost: () => { shown = true; return Response.json({ ok: true, shown: true, showKey: "k2" }); },
      feedGet: () => { reads += 1; return reads === 2 ? new Promise<Response>((done) => { waiting[0] = done; }) : view(); } });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(reads).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: /^Show my count/ }));
    expect(await screen.findByText("The others in this challenge see your count and your name.")).toBeTruthy();
    // Read before the count was shown.
    await act(async () => { waiting[0](view({ shown: false })); });
    await waitFor(() => expect(reads).toBe(3));
    expect(screen.getByText("The others in this challenge see your count and your name.")).toBeTruthy();
  });

  it("keeps what was done in it while the whole page was read again after an unblock", async () => {
    let reads = 0, answerOld: (res: Response) => void = () => {};
    const view = (shown: boolean) => Response.json({ items: [makePost({ id: "tempo", caption: "Easy miles today" })], nextCursor: null, members: MEMBERS,
      club: { ...CLUB, joined: true, viewerRole: "member", challenges: [{ ...CLUB.challenges[0], joined: true, done: 1, shown, showKey: "k", othersShown: 0 }] } });
    serve(true, { interactPost: () => Response.json({ ok: true }), clubsPost: () => Response.json({ ok: true, shown: true, showKey: "k2" }),
      feedGet: () => { reads += 1; return reads === 3 ? new Promise<Response>((done) => { answerOld = done; }) : view(reads > 3); } });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(reads).toBe(3));
    fireEvent.click(screen.getByRole("button", { name: /^Show my count/ }));
    expect(await screen.findByText("The others in this challenge see your count and your name.")).toBeTruthy();
    await act(async () => { answerOld(view(false)); });
    await waitFor(() => expect(reads).toBe(4));
    expect(screen.getByText("The others in this challenge see your count and your name.")).toBeTruthy();
  });

  it("reads the events again after a change without an answer, and keeps the newest of two answers", async () => {
    const saved: string[] = [], waiting: (() => void)[] = [];
    const event = (id: string) => ({ id, title: `Run ${id}`, place: "Park", note: "", startsAt: "2026-12-26T14:00:00.000Z", timeZone: "UTC", hostHandle: "runner_r", cancelled: false,
      going: saved.includes(id), goingCount: 1, with: [], mine: false, canCancel: false });
    const answer = () => Response.json({ items: [], nextCursor: null, members: MEMBERS, club: { ...CLUB, joined: true, viewerRole: "member", events: [event("a"), event("b")] } });
    serve(true, {
      clubsPost: (body) => { saved[saved.length] = String(body.eventId); return Response.json({ error: "social_unavailable", message: "No answer." }, { status: 503 }); },
      feedGet: () => { const res = answer(); return saved.length && waiting.length < 2 ? new Promise<Response>((done) => { waiting[waiting.length] = () => done(res); }) : res; },
    });
    visit("?club=austin-tempo");
    for (const [n, id] of ["a", "b"].entries()) {
      fireEvent.click(await screen.findByRole("button", { name: `I'll go: Run ${id}` }));
      await waitFor(() => expect(waiting).toHaveLength(n + 1));
    }
    await act(async () => { waiting[1](); });
    await act(async () => { waiting[0](); });
    expect(await screen.findByRole("button", { name: "I can't go: Run a" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I can't go: Run b" })).toBeTruthy();
  });

  it("stays the club that is open when a change in another club fails late", async () => {
    let answer = () => {}; const waiting = new Promise<void>((done) => { answer = done; }), asked: string[] = [];
    const event = { id: "a", title: "Run", place: "Park", note: "", startsAt: "2026-12-26T14:00:00.000Z", timeZone: "UTC", hostHandle: "runner_r", cancelled: false, going: false, goingCount: 1, with: [], mine: false, canCancel: false };
    const lift = makeClub({ id: "club-2", slug: "lift-crew", name: "Lift Crew" }), club = (url: string) => ({ ...(url.includes("lift-crew") ? lift : CLUB), joined: true, viewerRole: "member", events: [event] });
    serve(true, {
      clubsPost: async () => { await waiting; return Response.json({ error: "social_unavailable" }, { status: 503 }); },
      feedGet: (url) => { asked[asked.length] = url; return Response.json({ items: [], nextCursor: null, members: MEMBERS, club: club(url) }); },
    });
    visit("?club=austin-tempo");
    fireEvent.click(await screen.findByRole("button", { name: "I'll go: Run" }));
    goTo("?club=lift-crew");
    await screen.findByRole("region", { name: "Club Lift Crew" });
    const before = asked.length;
    await act(async () => { answer(); });
    await waitFor(() => expect(asked).toHaveLength(before + 1));
    expect(asked[before]).toContain("lift-crew");
    await act(async () => {});
    expect(screen.getByRole("region", { name: "Club Lift Crew" })).toBeTruthy();
  });

  it("closes the counts of the others after a block when the club cannot be read again", async () => {
    let reads = 0;
    serve(true, { interactPost: () => Response.json({ ok: true }), feedGet: () => (reads += 1) > 1 ? Response.json({ error: "social_unavailable" }, { status: 503 })
      : Response.json({ items: [makePost({ id: "tempo", caption: "Easy miles today" })], nextCursor: null, members: MEMBERS,
        club: { ...CLUB, joined: true, viewerRole: "member", challenges: [{ ...CLUB.challenges[0], joined: true, done: 1, shown: false, othersShown: 1 }] } }) });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    expect(screen.getByRole("button", { name: /^Counts the others show/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Counts the others show/ })).toBeNull());
  });

  it("closes when the person who started it is blocked", async () => {
    serve(true, { interactPost: () => Response.json({ ok: true, left: ["Austin Tempo Runners"] }),
      feedGet: () => Response.json({ items: [makePost({ id: "tempo", caption: "Easy miles today" })], nextCursor: null, club: { ...CLUB, creatorHandle: "peer_chef", joined: true, viewerRole: "member" }, members: MEMBERS }) });
    visit("?club=austin-tempo");
    await screen.findByText("Easy miles today");
    fireEvent.click(screen.getByRole("button", { name: "Hide, report or block @peer_chef" }));
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await screen.findByTestId("clubs-panel");
    expect(await screen.findByText("You blocked @peer_chef and left Austin Tempo Runners.")).toBeTruthy();
    expect(window.location.search).toBe("");
  });

  it("follows the address: the tab bar closes the club, and the way back opens it again", async () => {
    serve(true);
    visit("?club=austin-tempo");
    await page();
    goTo("");
    expect(await screen.findByText("Anything else")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /^Club / })).toBeNull();
    goTo("?club=austin-tempo");
    expect(await screen.findByText("Easy miles today")).toBeTruthy();
    expect(await page()).toBeTruthy();
  });

  it("is forgotten when the viewer leaves Community", async () => {
    serve(true, { profileDelete: () => Response.json({ ok: true, socialOptedIn: false }) });
    visit("?club=austin-tempo");
    await page();
    fireEvent.click(screen.getByRole("button", { name: "Profile & Flex Chips" }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave the community" }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave now" }));
    expect(await screen.findByText(/^You left the community/)).toBeTruthy();
    expect(screen.queryByText(/You opened a link to a club/)).toBeNull();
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

describe("an invite that a new person opened before they set up their account", () => {
  it("opens the club when they come to Community, once", async () => {
    serve(false);
    holdClub(accountHandle(), "?club=Austin-Tempo");
    visit("");
    expect(await page()).toBeTruthy();
    expect(window.location.search).toBe("?club=austin-tempo");
    cleanup();
    visit("");
    expect(await screen.findByText("Anything else")).toBeTruthy();
  });

  it("does not take the place of the link that is open, and is forgotten after a week", async () => {
    const at = Date.now(), week = 7 * 86_400_000;
    holdClub(accountHandle(), "?club=austin-tempo", at - week);
    expect(takeHeldClub(accountHandle(), at)).toBeNull();
    for (const no of ["", "?club=", "?club=../x", `?club=${"a".repeat(60)}`]) { holdClub(accountHandle(), no); expect(takeHeldClub(accountHandle())).toBeNull(); }
    localStorage.setItem(`smc:u:${UI_USER_1}:community-club`, "{");
    expect(takeHeldClub(accountHandle())).toBeNull();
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

it("reports an event or a challenge that someone else made, and never one's own", async () => {
  const sent: Record<string, unknown>[] = [], EVENT = { id: "e-1", title: "Night run", place: "The lake", note: "", startsAt: "2027-01-02T14:00:00.000Z", timeZone: "UTC",
    hostHandle: "peer_chef", cancelled: false, going: false, goingCount: 1, with: [], mine: false, canCancel: false };
  const [challenge] = CLUB.challenges, club = { ...CLUB, joined: true, viewerRole: "member" as const,
    events: [EVENT, { ...EVENT, id: "e-2", title: "Called off", cancelled: true }, { ...EVENT, id: "e-3", title: "My run", mine: true, canCancel: true }, { ...EVENT, id: "e-4", title: "My old run", mine: true, cancelled: true }],
    challenges: [challenge, { ...challenge, id: "mine", title: "My ten", createdByHandle: "me_jadas" }] };
  serve(true, {
    feedGet: () => Response.json({ items: [], nextCursor: null, club, members: MEMBERS }),
    reportsPost: (body) => { sent[sent.length] = body; return Response.json({ report: { id: "r", ...body }, duplicate: false }, { status: 201 }); },
  });
  visit("?club=austin-tempo");
  const names = within(await page()).getAllByRole("button", { name: /^Report (event|challenge)/ }).map((b) => b.getAttribute("aria-label"));
  expect(names).toEqual(["Report challenge 10 steady sessions", "Report event: Night run", "Report event: Called off"]);
  expect(screen.getAllByRole("button", { name: /^I'll go/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["I'll go: Night run"]);
  for (const [name, label] of [["Report event: Night run", 'Flagging event "Night run"'], ["Report challenge 10 steady sessions", 'Flagging challenge "10 steady sessions"']]) {
    fireEvent.click(screen.getByRole("button", { name }));
    const sheet = await screen.findByRole("dialog", { name: "Report content" });
    expect(within(sheet).getByText(label)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Submit report" }));
    fireEvent.click(await within(sheet).findByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  expect(sent).toMatchObject([{ targetKind: "event", targetId: "e-1" }, { targetKind: "challenge", targetId: challenge.id }]);
});
