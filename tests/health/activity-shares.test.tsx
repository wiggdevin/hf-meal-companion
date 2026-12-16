// @vitest-environment jsdom
/**
 * Activity sharing UI and its online-only client, against a contract stub of /api/training/shares.
 * Synthetic activities only. The route, the database and its access rules are verified separately.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityShares from "@/components/training/ActivityShares";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import type { ActivityCard, ShareAction, ShareDraft, SharePreview } from "@/lib/training/shares";
import { actOnShare, previewShare, readShare, readShares, revokeShare, viewerHandle } from "@/lib/training/shares-client";

const ENDPOINT = "/api/training/shares";
const OWNER = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
const HANDLES: Record<string, string> = { [OWNER]: "alice_owner", [VIEWER]: "bob_viewer" };
const LIFT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHORT_RUN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CARD_LIFT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CARD_RUN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const REVISION = "a".repeat(64);

const CHOICES = [
  { kind: "lift", id: LIFT, label: "My secret lift title" },
  { kind: "track", id: RUN, label: "Run, 5 km" },
  { kind: "track", id: SHORT_RUN, label: "Short run" },
] as const;
const SHOWN: Record<string, Omit<SharePreview, "owner" | "viewer">> = {
  [LIFT]: { kind: "lift", segments: [], exercises: ["Row", "Bench press"], distanceM: null },
  [RUN]: { kind: "run", segments: [[{ lat: 0.012345, lon: 0 }, { lat: 0.02, lon: 0.01 }], [{ lat: 0.03, lon: 0.02 }, { lat: 0.04, lon: 0.02 }]],
    exercises: [], distanceM: 5000 },
  [SHORT_RUN]: { kind: "run", segments: [], exercises: [], distanceM: 400 },
};
const cardOf = (id: string, source: string, flags: Partial<ActivityCard> = {}): ActivityCard =>
  ({ ...SHOWN[source], owner: "alice_owner", viewer: "bob_viewer", id, mine: false, kudos: false, copied: false, ...flags });

type Call = { method: string; url: string; account: string; cache?: RequestCache; signal?: AbortSignal | null; body: ShareAction | null };
let calls: Call[];
let cards: ActivityCard[];
let intercept: ((call: Call) => Response | Promise<Response> | null) | null;
let h: AccountHandle;

const status = (code: number) => Response.json({ error: "no" }, { status: code });
function serve({ account, url, body }: Call): Response {
  const handle = HANDLES[account];
  const seen = () => cards.filter((c) => c.owner === handle || c.viewer === handle).map((c) => ({ ...c, mine: c.owner === handle }));
  if (body === null) {
    const id = new URL(url, "http://localhost").searchParams.get("id");
    if (id === null) return Response.json({ choices: handle === "alice_owner" ? CHOICES : [], cards: seen(), handle });
    const card = seen().find((c) => c.id === id);
    return card ? Response.json({ card }) : status(404);
  }
  if (body.action === "preview") {
    return Response.json({ preview: { ...SHOWN[body.draft.id], owner: handle, viewer: body.draft.viewer }, revision: REVISION });
  }
  if (body.action === "share") {
    if (!cards.some((c) => c.id === body.requestId)) cards.unshift(cardOf(body.requestId, body.draft.id, { viewer: body.draft.viewer }));
    return Response.json({ card: seen().find((c) => c.id === body.requestId) });
  }
  if (!seen().some((c) => c.id === body.id)) return status(404);
  if (body.action === "revoke") { cards = cards.filter((c) => c.id !== body.id); return Response.json({ revoked: true }); }
  cards = cards.map((c) => (c.id !== body.id ? c : body.action === "kudos" ? { ...c, kudos: true } : { ...c, copied: true }));
  return Response.json({ card: seen().find((c) => c.id === body.id) });
}

const sent = (action: ShareAction["action"]) => calls.filter((c) => c.body?.action === action);
const reads = () => calls.filter((c) => c.body === null);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const toggle = () => click("Activity sharing");
function hold(match: (call: Call) => boolean, answer?: () => Response) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  intercept = (call) => (match(call) ? gate.then(() => (answer ?? (() => serve(call)))()) : null);
  return async () => { intercept = null; release(); await settled(); };
}
async function opened(account = OWNER) {
  h = bindAccount(account);
  const view = render(<ActivityShares h={h} />);
  toggle();
  await screen.findByText(`Sharing as @${HANDLES[account]}.`);
  return view;
}
async function previewed(label = "My secret lift title") {
  fireEvent.change(screen.getByLabelText("Share with one handle"), { target: { value: "@bob_viewer" } });
  fireEvent.click(screen.getByRole("combobox", { name: "Activity" }));
  fireEvent.click(screen.getByRole("option", { name: label }));
  click("Preview card");
  return screen.findByRole("region", { name: "Share preview" });
}

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
  calls = [];
  cards = [];
  intercept = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(ENDPOINT)) throw new Error(`Unexpected request: ${url}`);
    const call: Call = { method: init?.method ?? "GET", url, account: new Headers(init?.headers).get("x-smc-account") ?? "",
      cache: init?.cache, signal: init?.signal, body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return intercept?.(call) ?? serve(call);
  }));
});
afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shares-client", () => {
  const draft: ShareDraft = { kind: "lift", id: LIFT, viewer: "bob_viewer" };
  beforeEach(() => { h = bindAccount(OWNER); });

  it("takes exactly one handle, with or without the @", () => {
    expect(viewerHandle(" @Bob_Viewer ")).toBe("bob_viewer");
    for (const typed of ["", "@", "ab", "one two", "one,two", "@@bob_viewer"]) expect(viewerHandle(typed)).toBeNull();
  });

  it.each([[403, "forbidden"], [404, "unavailable"], [409, "changed"], [429, "busy"], [503, "busy"], [500, "failed"]])(
    "maps HTTP %i to %s", async (code, trouble) => {
      intercept = () => status(code);
      expect(await readShares(h)).toEqual({ ok: false, trouble });
      expect(await previewShare(h, draft)).toEqual({ ok: false, trouble });
    });

  it("refuses answers that are malformed or about something else, and sends nothing offline", async () => {
    intercept = () => Response.json({ card: cardOf(CARD_RUN, RUN), extra: true });
    expect(await readShare(h, CARD_RUN)).toEqual({ ok: false, trouble: "failed" });
    intercept = () => Response.json({ card: cardOf(CARD_RUN, RUN) });
    expect(await readShare(h, CARD_LIFT)).toEqual({ ok: false, trouble: "failed" });
    expect(await actOnShare(h, "kudos", CARD_RUN)).toEqual({ ok: false, trouble: "failed" });
    intercept = () => Response.json({ preview: { ...SHOWN[LIFT], owner: "alice_owner", viewer: "someone_else" }, revision: REVISION });
    expect(await previewShare(h, draft)).toEqual({ ok: false, trouble: "failed" });
    intercept = () => Response.json({ revoked: false });
    expect(await revokeShare(h, CARD_RUN)).toEqual({ ok: false, trouble: "failed" });
    calls = [];
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await readShares(h)).toEqual({ ok: false, trouble: "offline" });
    expect(calls).toEqual([]);
  });
});

describe("ActivityShares", () => {
  it("reads nothing until it is opened, keeps nothing, and reads again on every open", async () => {
    h = bindAccount(OWNER);
    render(<ActivityShares h={h} />);
    await settled();
    expect(calls).toEqual([]);
    toggle();
    await screen.findByText("No shared cards");
    expect(screen.getByText("Private 1-to-1 sharing")).toBeTruthy();
    expect(calls).toEqual([expect.objectContaining({ method: "GET", url: ENDPOINT, account: OWNER, cache: "no-store" })]);
    toggle();
    cards = [cardOf(CARD_LIFT, LIFT)];
    toggle();
    await screen.findByRole("article", { name: "Lift shared with @bob_viewer" });
    expect(reads()).toHaveLength(2);
    expect(localStorage.length).toBe(0);
  });

  it("asks for one activity and one other handle before any preview", async () => {
    await opened();
    click("Preview card");
    expect(screen.getByText("Choose an activity.")).toBeTruthy();
    expect(screen.getByText(/Enter one handle/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Share with one handle"), { target: { value: "@alice_owner" } });
    expect(screen.getByText("That is your own handle.")).toBeTruthy();
    expect(sent("preview")).toEqual([]);
  });

  it("previews exactly the recipient's card, and declining writes nothing", async () => {
    await opened();
    const region = await previewed();
    expect(sent("preview")[0].body).toEqual({ action: "preview", draft: { kind: "lift", id: LIFT, viewer: "bob_viewer" } });
    expect(document.activeElement).toBe(within(region).getByRole("heading", { name: "What @bob_viewer will see" }));
    expect(within(region).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Row", "Bench press"]);
    expect(region.textContent).not.toContain("secret");
    expect(region.textContent).not.toContain("Map hidden");
    click("Don't share");
    expect(screen.queryByRole("region", { name: "Share preview" })).toBeNull();
    await settled();
    expect(sent("share")).toEqual([]);
    expect(cards).toEqual([]);
  });

  it("draws the route locally without printing a point, and says when the map is hidden", async () => {
    await opened();
    const region = await previewed("Run, 5 km");
    expect(within(region).getByRole("img", { name: /^Run route shape/ }).querySelectorAll("path")).toHaveLength(2);
    expect(region.innerHTML).not.toContain("0.012345");
    click("Don't share");
    const hidden = await previewed("Short run");
    expect(within(hidden).getByText("Map hidden. This route has no shareable outline.")).toBeTruthy();
    expect(within(hidden).queryByRole("img")).toBeNull();
  });

  it("shares only on confirmation, and a retry after a lost answer is the same request", async () => {
    await opened();
    await previewed();
    // The server took it; the answer never came back.
    intercept = (call) => { if (call.body?.action !== "share") return null; serve(call); throw new TypeError("Failed to fetch"); };
    click("Share with @bob_viewer");
    await screen.findByText("We couldn't confirm that this worked");
    // Closing and opening again must not lose the request id.
    toggle();
    toggle();
    intercept = null;
    click("Share with @bob_viewer");
    await screen.findByText("Shared with @bob_viewer only.");
    const [first, second] = sent("share").map((c) => c.body);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ revision: REVISION, draft: { kind: "lift", id: LIFT, viewer: "bob_viewer" } });
    expect(cards).toHaveLength(1);
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("drops a preview the server refuses, shows what is shared now, and takes a new preview", async () => {
    await opened();
    await previewed();
    cards = [cardOf(CARD_LIFT, LIFT)];
    intercept = (call) => (call.body?.action === "share" ? status(409) : null);
    click("Share with @bob_viewer");
    await screen.findByText("Nothing new was shared");
    expect(screen.queryByRole("region", { name: "Share preview" })).toBeNull();
    await screen.findByRole("article", { name: "Lift shared with @bob_viewer" });
    intercept = null;
    click("Preview card");
    await screen.findByRole("region", { name: "Share preview" });
    expect(sent("preview")).toHaveLength(2);
  });

  it("says why a lift without catalog exercises can't be previewed", async () => {
    await opened();
    await previewed();
    click("Don't share");
    intercept = () => Response.json({ error: "no_movements" }, { status: 409 });
    click("Preview card");
    await screen.findByText("This activity can't make a card");
    expect(screen.queryByRole("region", { name: "Share preview" })).toBeNull();
  });

  it("withdraws an unavailable card by id without displaying its recipient or content", async () => {
    await opened();
    cards = [cardOf(CARD_LIFT, LIFT)];
    intercept = (call) => (call.url.endsWith("?manage=1") ? Response.json({ owned: [CARD_LIFT] }) : null);
    click("Find older or hidden shares");
    const stop = await screen.findByRole("button", { name: /^Stop sharing card/ });
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(stop);
    await screen.findByText("No other shares to stop.");
    expect(cards).toHaveLength(0);
  });

  it("lets the viewer send kudos once and copy a lift to their own routines", async () => {
    cards = [cardOf(CARD_LIFT, LIFT), cardOf(CARD_RUN, RUN)];
    await opened(VIEWER);
    expect(screen.queryByRole("button", { name: /^Stop sharing/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Copy to my routines/ })).toHaveLength(1);
    const lift = screen.getByRole("article", { name: "Lift from @alice_owner" });
    const kudos = within(lift).getByRole("button", { name: /^Send kudos/ });
    fireEvent.click(kudos);
    fireEvent.click(kudos);
    const done = await within(lift).findByRole("button", { name: /^Kudos sent/ });
    expect((done as HTMLButtonElement).disabled).toBe(true);
    expect(sent("kudos").map((c) => c.body)).toEqual([{ action: "kudos", id: CARD_LIFT }]);
    fireEvent.click(within(lift).getByRole("button", { name: /^Copy to my routines/ }));
    const copied = await within(lift).findByRole("button", { name: /^Copied to routines/ });
    expect((copied as HTMLButtonElement).disabled).toBe(true);
    expect(sent("copy")).toHaveLength(1);
    expect(screen.getByText(/Copied to your routines\./)).toBeTruthy();
  });

  it("lets the owner stop sharing, after which the viewer's fresh read clears the card", async () => {
    cards = [cardOf(CARD_LIFT, LIFT)];
    const { unmount } = await opened();
    expect(screen.queryByRole("button", { name: /kudos|Copy/i })).toBeNull();
    click(/^Stop sharing/);
    await screen.findByText(/^Sharing stopped\./);
    expect(screen.queryByRole("article")).toBeNull();
    expect(sent("revoke")[0].body).toEqual({ action: "revoke", id: CARD_LIFT });
    unmount();

    cards = [cardOf(CARD_LIFT, LIFT)];
    await opened(VIEWER);
    cards = [];
    click(/^Check again/);
    await screen.findByText("This activity isn't available");
    expect(reads().at(-1)).toMatchObject({ url: `${ENDPOINT}?id=${CARD_LIFT}`, cache: "no-store" });
    expect(screen.queryByText("Bench press")).toBeNull();
  });

  it("clears what it showed when a read fails or access ends, and reads again on request", async () => {
    cards = [cardOf(CARD_LIFT, LIFT)];
    await opened(VIEWER);
    intercept = () => status(500);
    click(/^Check again/);
    await screen.findByText("This couldn't be read");
    expect(screen.queryByText("Bench press")).toBeNull();
    intercept = null;
    click("Read it again");
    await screen.findByText("Bench press");
    intercept = () => status(503);
    click("Refresh");
    await screen.findByText("Sharing is busy right now");
    expect(screen.queryByText("Bench press")).toBeNull();
    intercept = null;
    click("Refresh");
    await screen.findByText("Bench press");
    intercept = () => status(403);
    click(/^Send kudos/);
    await screen.findByText("Sharing isn't open to this account");
    expect(screen.queryByText("Bench press")).toBeNull();
  });

  it("drops an answer that arrives after the account changed", async () => {
    cards = [cardOf(CARD_LIFT, LIFT)];
    h = bindAccount(OWNER);
    const { container, rerender } = render(<ActivityShares h={h} />);
    const release = hold((call) => call.account === OWNER);
    toggle();
    await screen.findByText("Reading shared cards…");
    let next!: AccountHandle;
    act(() => { next = bindAccount(VIEWER); });
    expect(container.innerHTML).toBe("");
    await waitFor(() => expect(calls[0].signal?.aborted).toBe(true));
    rerender(<ActivityShares h={next} />);
    await release();
    expect(screen.queryByText("Bench press")).toBeNull();
    expect(screen.queryByText(/alice_owner/)).toBeNull();
    expect(calls).toHaveLength(1);
    toggle();
    await screen.findByRole("article", { name: "Lift from @alice_owner" });
    expect(screen.getByText("Sharing as @bob_viewer.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Stop sharing/ })).toBeNull();
  });

  it("drops a preview and its confirmation when the account changes while sharing", async () => {
    const { container, rerender } = await opened();
    await previewed();
    const release = hold((call) => call.body?.action === "share");
    click("Share with @bob_viewer");
    await settled();
    let next!: AccountHandle;
    act(() => { next = bindAccount(VIEWER); });
    expect(container.innerHTML).toBe("");
    rerender(<ActivityShares h={next} />);
    await release();
    expect(screen.queryByText(/Shared with/)).toBeNull();
    expect(screen.queryByRole("region", { name: "Share preview" })).toBeNull();
  });
});
