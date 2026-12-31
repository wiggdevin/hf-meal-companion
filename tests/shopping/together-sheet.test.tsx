// @vitest-environment jsdom
/** Shop together: a link brings somebody on a list, both see what the other one does, and either can end it. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => ({ enabled: true, loading: false, unavailable: false, retry: () => {} }) }));
vi.mock("@/components/HeaderAvatar", () => ({ default: () => null }));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));
const week = vi.hoisted(() => ({ stamp: vi.fn(async () => "x") }));
vi.mock("@/lib/shopping/week/load", () => ({ WEEK_DAYS_MAX: 14, readWeek: () => new Promise(() => {}), stampNow: week.stamp }));
import ShopView from "@/app/shop/ShopView";
import { LOOK_EVERY_MS } from "@/components/shopping/useSharedList";
import { currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { localToday } from "@/lib/shopping/labels";
import type { ListPeople } from "@/lib/shopping/list-people";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { heldInvite, holdInvite } from "@/lib/training/held-invite";
import { bindReady, btn, chk, clickBtn, fBtn, fill, fTxt, jsonRes, mkLine, mkPeriod, mkStore, qBtn, qTxt, rgn, setVisible, txt } from "./_s3_ui";

const today = localToday(), CODE = "a".repeat(43), NEW = "b".repeat(43), ANN = "77777777-7777-4777-8777-777777777777";
type Shelf = { period: ShoppingPeriod; lines: ShoppingLine[]; stores?: SavedStore[]; windows?: unknown[] };
const list = (id: string, title: string, names: string[], over: Partial<ShoppingPeriod> = {}): Shelf =>
  ({ period: mkPeriod(id, today, addDays(today, 6), title, over), lines: names.map((name) => mkLine({ id: `${id}-${name}`, periodId: id, name })) });
/** What the server holds. */
const server = { people: { role: "alone", link: null } as ListPeople, lists: [] as Shelf[], theirs: [] as Shelf[], sent: [] as string[], refuse: null as null | [number, string], lost: false, down: false, reads: 0 };
const until = `${addDays(today, 7)}T10:00:00Z`;
const as = ({ period: { shared: _was, ...period }, ...rest }: Shelf, shared: ShoppingPeriod["shared"]): Shelf => { void _was; return { ...rest, period: { ...period, ...(shared && { shared }) } }; };
function people(body: { action: string; personId?: string }): Response {
  server.sent.push([body.action, body.personId].filter(Boolean).join(" "));
  if (server.refuse) return jsonRes({ error: "x", message: server.refuse[1] }, server.refuse[0]);
  if (body.action === "link") server.people = { ...(server.people as { role: "alone" }), link: until };
  if (body.action === "end") server.people = { ...(server.people as { role: "alone" }), link: null };
  if (body.action === "remove") server.people = { role: "alone", link: null };
  if (body.action === "join") { server.people = { role: "guest", host: "d…n@example.com" }; server.lists = [...server.theirs, ...server.lists.map((l) => as(l, "aside"))]; }
  if (body.action === "leave") { server.people = { role: "alone", link: null }; server.lists = server.lists.filter((l) => l.period.shared !== "theirs").map((l) => as(l, undefined)); }
  if (server.lost) { server.lost = false; throw new TypeError("Failed to fetch"); }
  return jsonRes({ people: server.people, ...(body.action === "link" ? { code: NEW } : {}) });
}
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(String(input), "https://app.test"), body = init?.body ? JSON.parse(String(init.body)) : null;
  if (pathname === "/api/shopping/people") return server.down ? jsonRes({ error: "x" }, 503) : body ? people(body) : jsonRes({ people: server.people });
  if (pathname === "/api/shopping/periods") {
    if (!body) return jsonRes({ periods: server.lists.map((l) => l.period) });
    server.sent.push("new list"); const made = list("made", "", [], { title: null, shared: server.people.role === "guest" ? "theirs" : undefined }); server.lists = [made, ...server.lists];
    return jsonRes({ period: made.period }, 201);
  }
  if (pathname === "/api/shopping/pantry") return jsonRes({ items: [], pantry: [] });
  if (pathname === "/api/shopping/stores") return jsonRes({ stores: [] });
  const id = /^\/api\/shopping\/periods\/([^/]+)$/.exec(pathname)?.[1], shelf = server.lists.find((l) => l.period.id === id);
  if (!id) return jsonRes({}, 404);
  if (init?.method === "PATCH" && shelf) {
    // The answer to a new name does not say who else shops from the list.
    const { shared, ...own } = shelf.period, period = { ...own, title: body.patch.title, revision: own.revision + 1 };
    shelf.period = { ...period, ...(shared && { shared }) }; return jsonRes({ period });
  }
  server.reads += 1;
  return shelf ? jsonRes({ ...shelf, purchaseWindows: shelf.windows ?? [], readComplete: true }) : jsonRes({ error: "not_found" }, 404);
}
const share = vi.fn<(data: { text: string }) => Promise<void>>(), copy = vi.fn<(text: string) => Promise<void>>();
const open = async (hash = "") => { window.history.replaceState(null, "", `/shop${hash}`); render(<main><ShopView /></main>); await screen.findByRole("heading", { name: "Your list" }); };
const sheet = async () => { const found = await screen.findByRole("dialog", { name: "Shop together" }); await waitFor(() => expect(qTxt("Looking who shops with you…")).toBeNull()); return found; };
const openSheet = async () => { clickBtn("More"); clickBtn("Shop together"); return sheet(); };
const title = () => rgn("Shopping list").querySelector("h2 + p")!.textContent;
const oneSheet = () => { const all = screen.getAllByRole("dialog"); expect(all).toHaveLength(1); return all[0].getAttribute("aria-label") ?? within(all[0]).getByRole("heading", { level: 2 }).textContent; };
const close = async () => { fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Close" })[0]); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); };

beforeEach(() => {
  Object.assign(server, { people: { role: "alone", link: null }, lists: [list("mine", "Mine", ["Soap"])], theirs: [list("ours", "Ours", ["Rice", "Eggs"], { shared: "theirs" })], sent: [], refuse: null, lost: false, down: false, reads: 0 });
  share.mockReset().mockResolvedValue(undefined); copy.mockReset().mockResolvedValue(undefined); week.stamp.mockClear();
  vi.stubGlobal("fetch", vi.fn(answer)); Object.defineProperty(navigator, "share", { configurable: true, value: share });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
  bindReady();
});
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); vi.useRealTimers(); window.history.replaceState(null, "", "/shop"); });

describe("sharing a list", () => {
  it("sends a link, says first what the other person sees, and sends the same one again", async () => {
    await open(); await openSheet();
    expect([txt(/They do not see your meals, your kitchen or your food rules/), txt(/Tell each other about allergies/)]).toHaveLength(2);
    clickBtn("Send a link");
    const again = await fBtn("Send the link"), url = `${window.location.origin}/shop#join=${NEW}`;
    expect(share.mock.calls[0][0].text).toBe(`Shop from my list with me: ${url}`);
    expect((screen.getByLabelText("Your link") as HTMLInputElement).value).toBe(url);
    fireEvent.click(again); await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    expect([server.sent, share.mock.calls[1][0].text]).toEqual([["link"], share.mock.calls[0][0].text]);
  });
  it("copies the link where the phone cannot share, and says so", async () => {
    share.mockRejectedValue(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    await open(); await openSheet(); clickBtn("Send a link");
    expect(await fTxt("The link is copied.")).toBeTruthy(); expect(copy.mock.calls[0][0]).toContain(`#join=${NEW}`);
    copy.mockRejectedValue(new Error("no")); clickBtn("Send the link"); expect((await screen.findByRole("alert")).textContent).toContain("The link could not be copied.");
  });
  it("cannot show an open link again: it offers a new one, and stops the old one", async () => {
    server.people = { role: "alone", link: until }; await open(); await openSheet();
    expect(txt(/A new one ends it/)).toBeTruthy(); expect(screen.queryByLabelText("Your link")).toBeNull();
    clickBtn("Stop the link"); await fBtn("Send a link"); expect(server.sent).toEqual(["end"]);
  });
  it("says who is on the list, and asks before it takes somebody off", async () => {
    server.people = { role: "owner", link: null, people: [{ id: ANN, name: "a…n@example.com", joinedAt: `${today}T10:00:00Z` }] };
    await open(); await openSheet();
    expect(within(screen.getByRole("list", { name: "On your list" })).getByText("a…n@example.com")).toBeTruthy();
    clickBtn("Take off a…n@example.com"); expect(oneSheet()).toBe("Take this person off your list?"); expect(server.sent).toEqual([]);
    clickBtn("Take off"); await fBtn("Send a link");
    expect([oneSheet(), server.sent, title()]).toEqual(["Shop together", [`remove ${ANN}`], "Mine"]);
  });
  it("says why it did not work, and when it did not load", async () => {
    server.down = true; await open(); await openSheet(); expect(txt("This did not load.")).toBeTruthy();
    server.down = false; clickBtn("Try again"); await fBtn("Send a link");
    server.refuse = [409, "5 people shop from your list already."]; clickBtn("Send a link"); expect(await fTxt("5 people shop from your list already.")).toBeTruthy();
    server.refuse = [503, "secret words"]; clickBtn("Send a link"); expect(await fTxt("That did not work. Check your connection and try again.")).toBeTruthy(); expect(qTxt("secret words")).toBeNull();
  });
});

describe("the list of somebody else", () => {
  it("joins with a link only after a tap, and opens their list in the place of an own one", async () => {
    await open(`#join=${CODE}`); expect(title()).toBe("Mine"); await sheet();
    expect([server.sent, txt(/They see the foods you add and tick/)]).toEqual([[], expect.anything()]);
    clickBtn("Join the list"); await fBtn("Leave this list"); expect(screen.getByRole("dialog").textContent).toContain("You shop from the list of d…n@example.com. You both see it");
    await waitFor(() => expect(title()).toBe("Ours")); expect(server.sent).toEqual(["join"]);
    expect(window.location.hash).toBe(`#join=${CODE}`); await close(); expect(window.location.hash).toBe("");
    expect(chk("Rice, to buy")).toBeTruthy(); expect(qTxt("Soap")).toBeNull();
  });
  it("has joined when the answer got lost on the way, as the link works only once", async () => {
    await open(`#join=${CODE}`); await sheet(); server.lost = true; clickBtn("Join the list"); await fBtn("Leave this list");
    await waitFor(() => expect(title()).toBe("Ours")); expect([server.sent, qTxt(/That did not work/)]).toEqual([["join"], null]);
  });
  it("opens the link that somebody tapped before they had an account, until they close it", async () => {
    holdInvite(currentAccountOrNull(), CODE, Date.now(), "list"); await open(); await sheet(); expect([!!btn("Join the list"), title()]).toEqual([true, "Mine"]);
    await close(); expect(heldInvite(currentAccountOrNull()!, Date.now(), "list")).toBeNull();
    cleanup(); await open(); expect(screen.queryByRole("dialog")).toBeNull();
    // The app can close with the sheet open after they joined.
    cleanup(); holdInvite(currentAccountOrNull(), CODE, Date.now(), "list"); await open(); await sheet(); clickBtn("Join the list"); await fBtn("Leave this list"); expect(heldInvite(currentAccountOrNull()!, Date.now(), "list")).toBeNull();
  });
  it("does not go back to an own list by itself when the shared one is over, and opens it when they pick it", async () => {
    const [ours] = server.theirs, [mine] = server.lists; server.people = { role: "guest", host: null };
    server.lists = [{ ...ours, period: { ...ours.period, startDate: addDays(today, -7), endDate: addDays(today, -1) } }, { ...mine, period: { ...mine.period, shared: "aside" } }];
    await open(); expect(title()).toBe("Ours"); clickBtn("More"); clickBtn("Your lists"); fireEvent.click(await fBtn(/^Mine.*Only yours$/)); await waitFor(() => expect(title()).toBe("Mine"));
  });
  it("makes the first list for both with the first food, when the other person has none for today", async () => {
    server.theirs = []; await open(`#join=${CODE}`); await sheet(); clickBtn("Join the list"); await fBtn("Leave this list"); await close();
    await waitFor(() => expect(qTxt("Soap")).toBeNull()); expect(server.sent).toEqual(["join"]);
    fill("Add something else", "Rice"); clickBtn("Add"); await waitFor(() => expect(server.sent).toEqual(["join", "new list"]));
  });
  it("goes over to the shared list when this person joined it on another device, and stays on an own one that they picked", async () => {
    await open(); expect(title()).toBe("Mine"); server.people = { role: "guest", host: null }; server.lists = [...server.theirs, as(server.lists[0], "aside")];
    setVisible(); await waitFor(() => expect(title()).toBe("Ours")); expect(txt("You shop from a shared list now.")).toBeTruthy();
    clickBtn("More"); clickBtn("Your lists"); fireEvent.click(await fBtn(/^Mine.*Only yours$/)); await waitFor(() => expect(title()).toBe("Mine"));
    const reads = server.reads; setVisible(); await waitFor(() => expect(server.reads).toBeGreaterThan(reads)); expect(title()).toBe("Mine");
  });
  it("tells the owner of a month's plan that it is not shared", async () => {
    const month = list("month", "Month", ["Rice"], { endDate: addDays(today, 27) }); server.lists = [{ ...month, windows: [{ id: "w", periodId: "month", lineId: "month-Rice" }] }];
    await open(); await openSheet(); expect(txt(/Your plan for the month stays yours alone/)).toBeTruthy();
  });
  it("leaves after a question, and shows the own list again", async () => {
    server.people = { role: "guest", host: null }; server.lists = [...server.theirs, ...server.lists];
    await open(); expect(title()).toBe("Ours"); await openSheet(); expect(screen.getByRole("dialog").textContent).toContain("You shop from the list of somebody else.");
    clickBtn("Leave this list"); expect(oneSheet()).toBe("Leave this list?"); clickBtn("Leave");
    await waitFor(() => expect(title()).toBe("Mine")); expect(server.sent).toEqual(["leave"]);
  });
  it("says it when the link does not work any more, and that an owner cannot join", async () => {
    server.refuse = [404, "This link does not work any more. Ask for a new one."]; await open(`#join=${CODE}`); await sheet(); clickBtn("Join the list");
    expect(await fTxt("This link does not work any more. Ask for a new one.")).toBeTruthy(); expect(title()).toBe("Mine");
    cleanup(); server.people = { role: "owner", link: null, people: [{ id: ANN, name: null, joinedAt: `${today}T10:00:00Z` }] };
    await open(`#join=${CODE}`); await sheet(); expect([txt(/you cannot join another one/), qBtn("Join the list")]).toEqual([expect.anything(), null]);
  });
  it("names the owner's store, leaves renaming and deleting to them, and never asks about the guest's own meals", async () => {
    const [ours] = server.theirs; server.lists = [{ ...ours, lines: ours.lines.map((l) => ({ ...l, storePlaceId: "aldi" })), stores: [mkStore("aldi", "Aldi")] }, ...server.lists];
    await open(); await waitFor(() => expect(rgn("This week's groceries").querySelector("h2")!.textContent).toBe("2 left at Aldi"));
    clickBtn("More"); clickBtn("Your lists"); await fTxt(/· Shared$/);
    expect([qBtn("Rename Ours"), qBtn("Delete Ours"), !!btn("Rename Mine"), !!btn("Delete Mine")]).toEqual([null, null, true, true]);
    expect(week.stamp).not.toHaveBeenCalled();
  });
});

describe("while two people shop", () => {
  const look = () => act(async () => { await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS + 50); });
  it("shows what the other one ticks, and asks the server for no more than the one list as long as nothing changes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); server.lists = [list("ours", "Ours", ["Rice", "Eggs"], { shared: "mine" })]; await open();
    const calls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/api/shopping/periods")).length, before = [server.reads, calls()];
    await look(); expect([server.reads - before[0], calls() - before[1]]).toEqual([1, 0]);
    server.lists[0].lines = server.lists[0].lines.map((l) => (l.name === "Rice" ? { ...l, checked: true, revision: 2 } : l));
    await look(); await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Rice, to buy" })).toBeNull()); expect(chk("Eggs, to buy")).toBeTruthy();
  });
  it("shows the first food of somebody who joins while the page is open, and still looks after a new name", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open(); await openSheet(); clickBtn("Send a link"); await fBtn("Send the link"); await close();
    server.lists = [{ ...server.lists[0], period: { ...server.lists[0].period, shared: "mine" } }]; await look();
    const put = (name: string) => { server.lists = [{ ...server.lists[0], lines: [...server.lists[0].lines, mkLine({ id: name, periodId: "mine", name })] }]; };
    put("Rice"); await look(); expect(await screen.findByRole("checkbox", { name: "Rice, to buy" })).toBeTruthy();
    clickBtn("More"); clickBtn("Your lists"); clickBtn(await fTxt(/Shared$/).then(() => "Rename Mine")); fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Home" } }); clickBtn("Save");
    await waitFor(() => expect(title()).toBe("Home")); expect(txt(/· Shared$/)).toBeTruthy(); await close();
    put("Eggs"); await look(); expect(await screen.findByRole("checkbox", { name: "Eggs, to buy" })).toBeTruthy();
  });
  it("says that it shows another shared list when the owner deleted this one", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); server.lists = [...server.theirs, list("too", "Also theirs", ["Milk"], { shared: "theirs", startDate: addDays(today, -1) }), list("mine", "Mine", ["Soap"], { shared: "aside" })];
    await open(); expect(title()).toBe("Ours"); server.lists = server.lists.slice(1); await look();
    await waitFor(() => expect(title()).toBe("Also theirs")); expect(txt("That list is gone. This is another one you share.")).toBeTruthy();
  });
  it("goes back to the own list when the other person took them off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); server.lists = [...server.theirs, ...server.lists]; await open(); expect(title()).toBe("Ours");
    server.lists = server.lists.slice(1); await look(); await waitFor(() => expect(title()).toBe("Mine")); expect(txt("The shared list is gone. This is your own.")).toBeTruthy();
  });
  it("goes back to it on the way back to the page too, and says nothing of it to somebody who left", async () => {
    server.lists = [...server.theirs, ...server.lists]; server.people = { role: "guest", host: null }; await open(); await openSheet(); clickBtn("Leave this list"); clickBtn("Leave");
    await waitFor(() => expect(title()).toBe("Mine")); expect(qTxt("The shared list is gone. This is your own.")).toBeNull();
    cleanup(); server.lists = [...server.theirs, list("mine", "Mine", ["Soap"])]; await open(); expect(title()).toBe("Ours");
    server.lists = server.lists.slice(1); setVisible(); await waitFor(() => expect(title()).toBe("Mine")); expect(txt("The shared list is gone. This is your own.")).toBeTruthy();
  });
  it("does not look again and again at a list that nobody shares", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open(); const before = server.reads; await look(); expect(server.reads).toBe(before);
  });
});
