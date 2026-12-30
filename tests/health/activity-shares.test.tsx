// @vitest-environment jsdom
/** Activity sharing UI and online-only client against a contract stub of /api/training/shares. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityShares from "@/components/training/ActivityShares";
import { bindAccount, type AccountHandle } from "@/lib/device/account";
import type { ActivityCard, ShareAction, ShareDraft, SharePreview } from "@/lib/training/shares";
import {
  actOnShare, previewShare, readShare, readShares, revokeShare, viewerHandle,
} from "@/lib/training/shares-client";
import {
  ACCOUNT_A, ACCOUNT_B, createFetchStub, ID_A, ID_B, ID_C, ID_D, ID_E, jsonRes, lost,
} from "./_body_fixtures";
import {
  btnDisabled, changeLabel, clickBtn, clickIn, goneRole, goneText, holdSettled,
  seesAll, setOnline, settled, setupDomTest, switchAccountTo, teardownDomTest,
} from "./_body_harness";

const ENDPOINT = "/api/training/shares";
const HANDLES: Record<string, string> = { [ACCOUNT_A]: "alice_owner", [ACCOUNT_B]: "bob_viewer" };
const REV = "a".repeat(64);
const CHOICES = [
  { kind: "lift", id: ID_A, label: "My secret lift title" },
  { kind: "track", id: ID_B, label: "Run, 5 km" },
  { kind: "track", id: ID_C, label: "Short run" },
] as const;
const RUN_SEGS = [[{ lat: 0.012345, lon: 0 }, { lat: 0.02, lon: 0.01 }], [{ lat: 0.03, lon: 0.02 }, { lat: 0.04, lon: 0.02 }]];
const SHOWN: Record<string, Omit<SharePreview, "owner" | "viewer">> = {
  [ID_A]: { kind: "lift", segments: [], exercises: ["Row", "Bench press"], distanceM: null },
  [ID_B]: { kind: "run", segments: RUN_SEGS, exercises: [], distanceM: 5000 },
  [ID_C]: { kind: "run", segments: [], exercises: [], distanceM: 400 },
};
const cardOf = (id: string, src: string, flags: Partial<ActivityCard> = {}): ActivityCard => ({
  ...SHOWN[src], owner: "alice_owner", viewer: "bob_viewer", id, mine: false, kudos: false, copied: false, ...flags,
});
const noPreview = () => goneRole("region", "Share preview");
const noCards = () => goneRole("article");

let cards: ActivityCard[];
let h: AccountHandle;
const stub = createFetchStub<ShareAction>(ENDPOINT, ({ account, url, body }) => {
  const handle = HANDLES[account];
  const seen = () => cards.filter((c) => c.owner === handle || c.viewer === handle).map((c) => ({ ...c, mine: c.owner === handle }));
  if (body === null) {
    const id = new URL(url, "http://localhost").searchParams.get("id");
    if (id === null) return jsonRes({ choices: handle === "alice_owner" ? CHOICES : [], cards: seen(), handle });
    const card = seen().find((c) => c.id === id);
    return card ? jsonRes({ card }) : jsonRes({ error: "no" }, 404);
  }
  if (body.action === "preview") {
    return jsonRes({ preview: { ...SHOWN[body.draft.id], owner: handle, viewer: body.draft.viewer }, revision: REV });
  }
  if (body.action === "share") {
    if (!cards.some((c) => c.id === body.requestId)) cards.unshift(cardOf(body.requestId, body.draft.id, { viewer: body.draft.viewer }));
    return jsonRes({ card: seen().find((c) => c.id === body.requestId) });
  }
  if (!seen().some((c) => c.id === body.id)) return jsonRes({ error: "no" }, 404);
  if (body.action === "revoke") { cards = cards.filter((c) => c.id !== body.id); return jsonRes({ revoked: true }); }
  cards = cards.map((c) => (c.id !== body.id ? c : body.action === "kudos" ? { ...c, kudos: true } : { ...c, copied: true }));
  return jsonRes({ card: seen().find((c) => c.id === body.id) });
});

const sent = (action: ShareAction["action"]) => stub.calls.filter((c) => c.body?.action === action);
const reads = () => stub.calls.filter((c) => c.body === null);
const toggle = () => clickBtn("Activity sharing");
async function opened(account = ACCOUNT_A) {
  h = bindAccount(account);
  const view = render(<ActivityShares h={h} />);
  toggle();
  await screen.findByText(`Sharing as @${HANDLES[account]}.`);
  return view;
}
async function previewed(label = "My secret lift title") {
  changeLabel("Share with one handle", "@bob_viewer");
  fireEvent.click(screen.getByRole("combobox", { name: "Activity" }));
  fireEvent.click(screen.getByRole("option", { name: label }));
  clickBtn("Preview card");
  return screen.findByRole("region", { name: "Share preview" });
}
const openPreview = async (label?: string) => {
  const view = await opened();
  return { view, region: await previewed(label) };
};

beforeEach(() => { h = setupDomTest(ACCOUNT_A); cards = []; stub.reset(); stub.install(); });
afterEach(teardownDomTest);

describe("what was typed, after another tab of the app was opened", () => {
  it("is still there for the same sign-in, and for no other", async () => {
    const view = await opened(); changeLabel("Share with one handle", "@bob_viewer"); view.unmount();
    const again = render(<ActivityShares h={h} />); toggle(); await screen.findByText("Sharing as @alice_owner.");
    expect(screen.getByLabelText("Share with one handle")).toHaveProperty("value", "@bob_viewer"); again.unmount();
    await switchAccountTo(ACCOUNT_B); await opened(ACCOUNT_B); expect(screen.queryByDisplayValue("@bob_viewer")).toBeNull();
  });
});

describe("the keyboard when an answer comes in", () => {
  it("stays where someone who has moved on put it", async () => {
    render(<button type="button">Elsewhere</button>);
    await opened();
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    const release = holdSettled(stub, (c) => c.body !== null, { eager: true });
    changeLabel("Share with one handle", "@bob_viewer");
    fireEvent.click(screen.getByRole("combobox", { name: "Activity" }));
    fireEvent.click(screen.getByRole("option", { name: "Run, 5 km" }));
    clickBtn("Preview card"); elsewhere.focus(); await release();
    await screen.findByRole("region", { name: "Share preview" }); expect(document.activeElement).toBe(elsewhere);
  });
});

describe("shares-client", () => {
  const draft: ShareDraft = { kind: "lift", id: ID_A, viewer: "bob_viewer" };
  it("validates handles, rejects malformed/mismatched answers, and sends nothing offline", async () => {
    expect(viewerHandle(" @Bob_Viewer ")).toBe("bob_viewer");
    for (const typed of ["", "@", "ab", "one two", "one,two", "@@bob_viewer"]) expect(viewerHandle(typed)).toBeNull();
    const cases: [unknown, () => Promise<unknown>][] = [
      [{ card: cardOf(ID_E, ID_B), extra: true }, () => readShare(h, ID_E)],
      [{ card: cardOf(ID_E, ID_B) }, () => readShare(h, ID_D)],
      [{ card: cardOf(ID_E, ID_B) }, () => actOnShare(h, "kudos", ID_E)],
      [{ preview: { ...SHOWN[ID_A], owner: "alice_owner", viewer: "someone_else" }, revision: REV }, () => previewShare(h, draft)],
      [{ revoked: false }, () => revokeShare(h, ID_E)],
    ];
    for (const [payload, call] of cases) {
      stub.intercept = () => jsonRes(payload);
      expect(await call()).toEqual({ ok: false, trouble: "failed" });
    }
    stub.calls = [];
    setOnline(false);
    expect(await readShares(h)).toEqual({ ok: false, trouble: "offline" });
    expect(stub.calls).toEqual([]);
  });
});

/** A browser takes the focus off a button once it is disabled. jsdom leaves it there, and ignores blur() on it. */
const dropFocus = () => { const gone = document.body.appendChild(document.createElement("button")); act(() => { gone.focus(); gone.remove(); }); };

describe("ActivityShares", () => {
  it("reads nothing until opened, keeps nothing, and reads again on every open", async () => {
    render(<ActivityShares h={h} />);
    await settled();
    expect(stub.calls).toEqual([]);
    toggle();
    await screen.findByText("No shared cards");
    seesAll(["Private 1-to-1 sharing"]);
    expect(stub.calls).toEqual([expect.objectContaining({ method: "GET", url: ENDPOINT, account: ACCOUNT_A, cache: "no-store" })]);
    toggle(); cards = [cardOf(ID_D, ID_A)]; toggle();
    await screen.findByRole("article", { name: "Lift shared with @bob_viewer" });
    expect([reads().length, localStorage.length]).toEqual([2, 0]);
  });
  it("validates selection, previews recipient card without leaking private details, and declines cleanly", async () => {
    await opened();
    clickBtn("Preview card");
    seesAll(["Choose an activity.", /Enter one handle/]);
    changeLabel("Share with one handle", "@alice_owner");
    seesAll(["That is your own handle."]);
    expect(sent("preview")).toEqual([]);
    const region = await previewed();
    expect(sent("preview")[0].body).toEqual({ action: "preview", draft: { kind: "lift", id: ID_A, viewer: "bob_viewer" } });
    expect(document.activeElement).toBe(within(region).getByRole("heading", { name: "What @bob_viewer will see" }));
    expect(within(region).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Row", "Bench press"]);
    goneText(["secret", "Map hidden"], region);
    clickBtn("Don't share");
    noPreview();
    await settled();
    expect([sent("share"), cards]).toEqual([[], []]);
  });
  it("takes the focus when the preview opens, and not again when Train is drawn again after a sync", async () => {
    const { view: { rerender }, region } = await openPreview();
    const share = within(region).getByRole("button", { name: "Share with @bob_viewer" }); share.focus(); expect(document.activeElement).toBe(share);
    rerender(<ActivityShares h={h} />); expect(document.activeElement).toBe(share);
    clickBtn("Don't share"); expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Share one activity" })); await settled();
  });
  it("draws the route locally without printing a point, and says when the map is hidden", async () => {
    const { region } = await openPreview("Run, 5 km");
    expect(within(region).getByRole("img", { name: /^Run route shape/ }).querySelectorAll("path")).toHaveLength(2);
    expect(region.innerHTML).not.toContain("0.012345");
    clickBtn("Don't share");
    const hidden = await previewed("Short run");
    seesAll(["Map hidden. This route has no shareable outline."], hidden);
    goneRole("img", undefined, hidden);
  });

  it("shares only on confirmation, and a retry after a lost answer is the same request", async () => {
    await openPreview();
    stub.intercept = (call, runServe) => { if (call.body?.action !== "share") return null; runServe(); return lost(); };
    clickBtn("Share with @bob_viewer");
    await screen.findByText("We couldn't confirm that this worked");
    toggle();
    toggle();
    stub.intercept = null;
    clickBtn("Share with @bob_viewer");
    await screen.findByText("Shared with @bob_viewer only.");
    const [first, second] = sent("share").map((c) => c.body);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ revision: REV, draft: { kind: "lift", id: ID_A, viewer: "bob_viewer" } });
    expect([cards.length, screen.getAllByRole("article").length]).toEqual([1, 1]);
  });

  it("handles refused share (409) and unpreviewable lift (no_movements)", async () => {
    await openPreview();
    cards = [cardOf(ID_D, ID_A)];
    stub.intercept = (call) => (call.body?.action === "share" ? jsonRes({ error: "no" }, 409) : null);
    clickBtn("Share with @bob_viewer");
    await screen.findByText("Nothing new was shared");
    noPreview();
    await screen.findByRole("article", { name: "Lift shared with @bob_viewer" });
    stub.intercept = () => jsonRes({ error: "no_movements" }, 409);
    clickBtn("Preview card");
    await screen.findByText("This activity can't make a card");
    noPreview();
    stub.intercept = null;
    clickBtn("Preview card");
    await screen.findByRole("region", { name: "Share preview" });
    expect(sent("preview")).toHaveLength(3);
  });

  it("withdraws an unavailable card by id without displaying its recipient or content", async () => {
    await opened();
    cards = [cardOf(ID_D, ID_A)];
    stub.intercept = (call) => (call.url.endsWith("?manage=1") ? jsonRes({ owned: [ID_D] }) : null);
    clickBtn("Find older or hidden shares");
    fireEvent.click(await screen.findByRole("button", { name: /^Stop sharing card/ }));
    noCards();
    await screen.findByText("No other shares to stop.");
    expect(cards).toHaveLength(0);
  });

  it("lets viewer send kudos once and copy a lift, and owner revoke then viewer clears", async () => {
    cards = [cardOf(ID_D, ID_A), cardOf(ID_E, ID_B)];
    const viewerView = await opened(ACCOUNT_B);
    goneRole("button", /^Stop sharing/);
    expect(screen.getAllByRole("button", { name: /^Copy to my routines/ })).toHaveLength(1);
    const lift = screen.getByRole("article", { name: "Lift from @alice_owner" });
    const kudos = within(lift).getByRole("button", { name: /^Send kudos/ });
    fireEvent.click(kudos);
    fireEvent.click(kudos);
    expect(btnDisabled(await within(lift).findByRole("button", { name: /^Kudos sent/ }))).toBe(true);
    expect(sent("kudos").map((c) => c.body)).toEqual([{ action: "kudos", id: ID_D }]);
    clickIn(lift, /^Copy to my routines/);
    expect(btnDisabled(await within(lift).findByRole("button", { name: /^Copied to routines/ }))).toBe(true);
    expect(sent("copy")).toHaveLength(1);
    seesAll([/Copied to your routines\./]);
    viewerView.unmount();

    cards = [cardOf(ID_D, ID_A)];
    const ownerView = await opened();
    goneRole("button", /kudos|Copy/i);
    clickBtn(/^Stop sharing/);
    await screen.findByText(/^Sharing stopped\./);
    noCards();
    expect(sent("revoke")[0].body).toEqual({ action: "revoke", id: ID_D });
    ownerView.unmount();

    cards = [cardOf(ID_D, ID_A)];
    await opened(ACCOUNT_B);
    cards = [];
    clickBtn(/^Check again/);
    await screen.findByText("This activity isn't available");
    expect(reads().at(-1)).toMatchObject({ url: `${ENDPOINT}?id=${ID_D}`, cache: "no-store" });
    goneText(["Bench press"]);
  });

  it("clears what it showed when a read fails or access ends, and reads again on request", async () => {
    cards = [cardOf(ID_D, ID_A)];
    await opened(ACCOUNT_B);
    for (const [code, trigger, msg, recover] of [
      [500, /^Check again/, "This couldn't be read", "Read it again"],
      [503, "Refresh", "Sharing is busy right now", "Refresh"],
      [403, /^Send kudos/, "Sharing isn't open to this account"],
    ] as const) {
      stub.intercept = () => jsonRes({ error: "no" }, code);
      clickBtn(trigger);
      await screen.findByText(msg);
      goneText(["Bench press"]);
      if (recover) { stub.intercept = null; clickBtn(recover); await screen.findByText("Bench press"); }
    }
  });

  it("gives the keyboard back to the button that waited, or to the place it was in", async () => {
    const on = () => document.activeElement; const button = (name: string | RegExp) => screen.findByRole("button", { name });
    const press = async (name: string | RegExp, code?: number, body: object = { error: "no" }) => {
      const release = holdSettled(stub, () => true, code ? { answer: () => jsonRes(body, code) } : {}); const pressed = await button(name); pressed.focus(); fireEvent.click(pressed);
      if (pressed.matches(":disabled")) dropFocus();
      await release(); return pressed;
    };
    const cardsTitle = () => screen.getByRole("heading", { name: "Shared cards" });
    cards = [cardOf(ID_D, ID_A)]; const viewerView = await opened(ACCOUNT_B);
    for (const name of [/^Check again/, "Refresh"]) { await press(name); expect(on()).toBe(await button(name)); }
    await press(/^Send kudos/); expect(on()).toBe(screen.getByRole("article", { name: "Lift from @alice_owner" }));
    await press(/^Check again/, 500); expect(on()).toBe(cardsTitle());
    await press("Read it again"); await screen.findByText("Bench press"); expect(on()).toBe(cardsTitle());
    await press(/^Copy to my routines/, 403); expect(on()).toBe(cardsTitle());
    viewerView.unmount(); cards = []; await opened(); cards = [cardOf(ID_D, ID_A), cardOf(ID_E, ID_B)];
    const find = await press("Find older or hidden shares", 200, { owned: [ID_D, ID_E] }); expect(on()).toBe(find);
    for (const left of [1, 0]) {
      await press(new RegExp(`^Stop sharing card ${(left ? ID_D : ID_E).slice(0, 8)}`)); expect(cards).toHaveLength(left);
      expect(on()).toBe(screen.getByRole("group", { name: "Older or hidden shares" }));
    }
    changeLabel("Share with one handle", "@bob_viewer"); fireEvent.click(screen.getByRole("combobox", { name: "Activity" }));
    fireEvent.click(screen.getByRole("option", { name: "Run, 5 km" }));
    const preview = await press("Preview card", 429); expect(on()).toBe(preview);
    await press("Preview card"); expect(on()).toBe(screen.getByRole("heading", { name: "What @bob_viewer will see" }));
  });
  it("leaves the page and someone who went on where they are when an answer comes in", async () => {
    cards = [cardOf(ID_D, ID_A)]; const read = holdSettled(stub, () => true); render(<ActivityShares h={h} />);
    const title = screen.getByRole("button", { name: "Activity sharing" }); title.focus(); fireEvent.click(title);
    const scrolled = title.scrollIntoView = vi.fn(); title.matches = ((q: string) => q === ":focus-visible" || HTMLElement.prototype.matches.call(title, q)) as typeof title.matches; // As for a key press in a browser.
    await read(); expect(await screen.findByText("Bench press")).toBeTruthy(); expect(scrolled).not.toHaveBeenCalled(); expect(document.activeElement).toBe(title);
    const stopped = holdSettled(stub, () => true); const stop = screen.getByRole("button", { name: /^Stop sharing/ }); stop.focus(); fireEvent.click(stop);
    title.focus(); await stopped(); expect(cards).toHaveLength(0); expect(document.activeElement).toBe(title);
  });

  it("drops in-flight reads and share confirmations when the account changes", async () => {
    cards = [cardOf(ID_D, ID_A)];
    const first = render(<ActivityShares h={h} />);
    const releaseRead = holdSettled(stub, (call) => call.account === ACCOUNT_A);
    toggle();
    await screen.findByText("Reading shared cards…");
    const next = await switchAccountTo(ACCOUNT_B);
    expect(first.container.innerHTML).toBe("");
    await waitFor(() => expect(stub.calls[0].signal?.aborted).toBe(true));
    first.rerender(<ActivityShares h={next} />);
    await releaseRead();
    goneText(["Bench press", /alice_owner/]);
    expect(stub.calls).toHaveLength(1);
    toggle();
    await screen.findByRole("article", { name: "Lift from @alice_owner" });
    seesAll(["Sharing as @bob_viewer."]);
    goneRole("button", /^Stop sharing/);
    first.unmount();

    stub.reset();
    const { view } = await openPreview();
    const releaseShare = holdSettled(stub, (call) => call.body?.action === "share");
    clickBtn("Share with @bob_viewer");
    await settled();
    let switched!: AccountHandle;
    act(() => { switched = bindAccount(ACCOUNT_B); });
    expect(view.container.innerHTML).toBe("");
    view.rerender(<ActivityShares h={switched} />);
    await releaseShare();
    goneText([/Shared with/]);
    noPreview();
  });
});
