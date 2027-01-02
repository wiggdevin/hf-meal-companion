// @vitest-environment jsdom
/** The shopping list without a signal: it opens from this phone, takes ticks, and sends them when there is a connection again. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ShoppingRoot from "@/components/ShoppingRoot";
import { bindAccount, currentAccountOrNull, markAccountReady, unbindAccount } from "@/lib/device/account";
import { shoppingChanged } from "@/lib/shopping/changed";
import { localToday } from "@/lib/shopping/labels";
import { heldTicks, holdTick, sendTicks, waitingTicks, withTicks } from "@/lib/shopping/offline/ticks";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { bindReady, chk, clickBtn, fTxt, mkLine, mkPeriod, mkPlanLine, mkStore, mkWindow, OTHER_USER, openCart, qTxt, rgn, setVisible, tap, USER } from "./_s3_ui";

vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));
const today = localToday(), NO_SIGNAL = /^No connection\. This is your list from before/;
type Shelf = { period: ShoppingPeriod; lines: ShoppingLine[]; purchaseWindows: ShoppingPurchaseWindow[] };
/** What the server holds. It refuses an old revision, as the real one does. */
const server = {
  lists: new Map<string, Shelf>(), signal: true, wrote: [] as string[], refuse: null as null | ((row: string) => number | null),
  /** The next write is saved, and its answer is lost. */ loseAnswer: false, wait: null as Promise<void> | null, partial: false,
  /** `broken`: this list cannot be read. `off`: Shopping is not on for this account. `down`: reads fail. `cut`: nothing answers once something was written. */
  broken: null as string | null, off: false, down: false, cut: false, /** No new food is saved. */ refuseNew: false, /** Foods that were added, by the list they went on. */ added: [] as string[],
  /** Answers that are ready and still on their way, by the end of their address. */ late: new Map<string, Promise<void>>(),
};
const list = (id: string, lines: ShoppingLine[], over: Partial<Shelf> = {}) => {
  server.lists.set(id, { period: mkPeriod(id, today, addDays(today, 6), "Week"), lines: lines.map((l) => ({ ...l, periodId: id })), purchaseWindows: [], ...over });
};
const item = (name: string, over: Partial<ShoppingLine> = {}) => mkLine({ id: name.toLowerCase(), name, ...over });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const [ready, late] = [await reply(input, init), [...server.late].find(([end]) => new URL(String(input), "https://app.example").pathname.endsWith(end))];
  if (late) { server.late.delete(late[0]); await late[1]; }
  return ready;
}
async function reply(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!server.signal || (server.cut && server.wrote.length)) throw new TypeError("Failed to fetch");
  if (server.off) return json({ error: "recipe_pilot_unavailable" }, 404);
  if (server.down && !init?.method) return json({ error: "x" }, 500);
  const url = new URL(String(input), "https://app.example"), [, id, kind, row] = /^\/api\/shopping\/periods\/([^/]+)(?:\/(lines|purchase-windows)(?:\/(.+))?)?$/.exec(url.pathname) ?? [];
  if (server.wait) await server.wait;
  if (url.pathname === "/api/shopping/periods") return json({ periods: [...server.lists.values()].map((s) => s.period) });
  if (url.pathname === "/api/shopping/pantry") return json({ items: [], pantry: [] });
  if (url.pathname === "/api/shopping/stores") return json({ stores: [mkStore("s1", "Corner Shop")] });
  if (url.pathname === "/api/shopping/aisles") return json({ overrides: [{ nameKey: "soap", section: "frozen" }] });
  const shelf = server.lists.get(id ?? "");
  if (!shelf) return json({ error: "not_found" }, 404);
  if (!kind && id === server.broken) return json({ error: "x" }, 500);
  if (!kind) return json({ ...shelf, readComplete: !server.partial });
  if (init?.method === "POST") {
    if (server.refuseNew) return json({ error: "x" }, 503);
    const { line } = JSON.parse(String(init.body)) as { line: ShoppingLine }, saved = { ...line, id: line.name.toLowerCase(), periodId: id!, revision: 1 };
    server.added.push(`${id} ${line.name}`); shelf.lines.push(saved); return json({ line: saved, created: true });
  }
  const rows: (ShoppingLine | ShoppingPurchaseWindow)[] = kind === "lines" ? shelf.lines : shelf.purchaseWindows, at = rows.findIndex((r) => r.id === row);
  const { expectedRevision, patch } = JSON.parse(String(init?.body)), status = server.refuse?.(row!);
  if (status) return json({ error: status === 409 ? "stale_revision" : "no" }, status);
  if (at < 0) return json({ error: "not_found" }, 404);
  if (rows[at].revision !== expectedRevision) return json({ error: "stale_revision" }, 409);
  rows[at] = { ...rows[at], ...patch, revision: expectedRevision + 1 }; server.wrote.push(`${row} ${patch.checked}`);
  if (server.loseAnswer) { server.loseAnswer = false; throw new TypeError("Failed to fetch"); }
  return json(kind === "lines" ? { line: rows[at] } : { purchaseWindow: rows[at] });
}
/** Holds the next answer from this address until the caller lets it go. */
const hold = (end: string) => { let go = () => {}; server.late.set(end, new Promise((r) => { go = r; })); return go; };
const goOffline = () => { server.signal = false; };
const goOnline = async () => { server.signal = true; await act(async () => { window.dispatchEvent(new Event("online")); }); };
const open = async () => { const v = render(<ShoppingRoot />); await screen.findByRole("heading", { name: "Your list" }); return v; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
/** Opens the list once with a signal, so that this phone keeps it, and leaves the page. */
const visit = async () => { const v = await open(); await settle(); v.unmount(); };
const waiting = () => waitingTicks(currentAccountOrNull()!).map((t) => `${t.id} ${t.checked}`);
const checkedOn = (id = "p1") => Object.fromEntries(server.lists.get(id)!.lines.map((l) => [l.id, l.checked]));

beforeEach(async () => {
  await closeAllAccountDbs(); globalThis.indexedDB = new IDBFactory(); bindReady(USER);
  Object.assign(server, { lists: new Map(), signal: true, wrote: [], refuse: null, loseAnswer: false, wait: null, partial: false, late: new Map(), off: false, down: false, cut: false, refuseNew: false, added: [] });
  list("p1", [item("Soap", { storePlaceId: "s1" }), item("Rice", { storePlaceId: "s1" })]);
  vi.stubGlobal("fetch", vi.fn(answer));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); unbindAccount(); });

describe("without a signal", () => {
  it("opens the last list with its store and sections, says so, and sends the ticks when the signal is back", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL);
    expect([rgn("This week's groceries").textContent?.includes("2 left at Corner Shop"), rgn("Frozen").textContent?.includes("Soap")]).toEqual([true, true]);
    tap(chk("Soap, to buy")); openCart(); await waitFor(() => expect(chk("Soap, in cart")).toBeTruthy());
    expect([waiting(), server.wrote, qTxt(/did not save/)]).toEqual([["soap true"], [], null]);
    await goOnline(); await waitFor(() => expect(qTxt(NO_SIGNAL)).toBeNull());
    await waitFor(() => expect([server.wrote, waiting(), chk("Soap, in cart") !== null]).toEqual([["soap true"], [], true]));
    // The row on screen is the one that the tick saved: the next tap is not refused.
    await settle(); tap(chk("Soap, in cart")); await waitFor(() => expect(server.wrote).toEqual(["soap true", "soap false"]));
    await settle(); expect([qTxt(/did not save/), waiting()]).toEqual([null, []]);
  });
  it("keeps a tick when the app closes, and sends it with the newest row, once", async () => {
    await visit(); goOffline(); const v = await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); tap(chk("Rice, to buy"));
    await waitFor(() => expect(waiting()).toEqual(["soap true", "rice true"])); v.unmount();
    const again = await open(); await fTxt("Everything is in the cart."); openCart(); expect([chk("Soap, in cart"), chk("Rice, in cart")].length).toBe(2); again.unmount();
    // Meanwhile another phone wrote a note on one, and ticked the other.
    const { lines } = server.lists.get("p1")!; lines[0] = { ...lines[0], note: "big", revision: 5 }; lines[1] = { ...lines[1], checked: true, revision: 2 };
    server.signal = true; await open(); await waitFor(() => expect(waiting()).toEqual([]));
    expect([server.wrote, checkedOn(), server.lists.get("p1")!.lines[0].note]).toEqual([["soap true"], { soap: true, rice: true }, "big"]);
  });
  it("sends only what was wanted last, and nothing when that is what the list says", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); openCart(); await waitFor(() => expect(waiting()).toEqual(["soap true"]));
    await settle(); tap(chk("Soap, in cart")); await waitFor(() => expect(waiting()).toEqual(["soap false"])); await waitFor(() => expect(chk("Soap, to buy")).toBeTruthy());
    await goOnline(); await waitFor(() => expect(waiting()).toEqual([])); expect(server.wrote).toEqual([]);
  });
  it("does not tick another food, a food that is gone, or a food on a list that is gone", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); tap(chk("Rice, to buy"));
    await waitFor(() => expect(waiting()).toHaveLength(2));
    list("p1", [item("Bread", { id: "soap", revision: 2 })]); await goOnline(); await waitFor(() => expect(waiting()).toEqual([]));
    expect([server.wrote, checkedOn()]).toEqual([[], { soap: false }]); await waitFor(() => expect(chk("Bread, to buy")).toBeTruthy());
    await settle(); goOffline(); tap(chk("Bread, to buy")); await waitFor(() => expect(waiting()).toEqual(["soap true"])); server.lists.delete("p1");
    server.signal = true; await act(async () => { await sendTicks(currentAccountOrNull()!); }); expect([waiting(), server.wrote]).toEqual([[], []]);
  });
  it("leaves a tick alone while its list comes in only in part", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1));
    const all = server.lists.get("p1")!.lines; server.partial = true; server.lists.get("p1")!.lines = all.slice(1); server.signal = true;
    await act(async () => { await sendTicks(currentAccountOrNull()!); }); expect(waiting()).toEqual(["soap true"]);
    server.partial = false; server.lists.get("p1")!.lines = all; await act(async () => { await sendTicks(currentAccountOrNull()!); });
    expect([waiting(), server.wrote]).toEqual([[], ["soap true"]]);
  });
  it("ticks this week of a list for a month", async () => {
    list("p1", [mkPlanLine({ id: "oats", name: "Oats" })], { period: mkPeriod("p1", today, addDays(today, 27), "Month"),
      purchaseWindows: [mkWindow("w1", today, addDays(today, 6), { lineId: "oats" }), mkWindow("w2", addDays(today, 7), addDays(today, 13), { lineId: "oats" })] });
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL);
    tap(chk("Oats, to buy")); openCart(); await waitFor(() => expect(chk("Oats, in cart")).toBeTruthy()); expect(waiting()).toEqual(["w1 true"]);
    await goOnline(); await waitFor(() => expect([server.wrote, waiting()]).toEqual([["w1 true"], []]));
    expect(server.lists.get("p1")!.purchaseWindows.map((w) => w.checked)).toEqual([true, false]);
  });
  it("keeps the last whole list, and shows none that the person has deleted", async () => {
    await visit(); server.partial = true; server.lists.get("p1")!.lines.pop(); await visit(); goOffline(); const v = await open(); await fTxt(NO_SIGNAL); expect(chk("Rice, to buy")).toBeTruthy(); v.unmount();
    window.localStorage.setItem(`shopping-pending-deletes:${USER}`, JSON.stringify([{ id: "p1", revision: 1, requestId: "r", at: Date.now() }]));
    render(<ShoppingRoot />); await fTxt("No connection. Try again when you’re online."); expect(qTxt("Rice")).toBeNull();
  });
  it("says what to do when this phone has no list yet", async () => {
    goOffline(); render(<ShoppingRoot />); await fTxt("No connection. Try again when you’re online.");
    server.signal = true; clickBtn("Retry"); await waitFor(() => expect(chk("Soap, to buy")).toBeTruthy());
  });
  it("shows nobody the list or the ticks of somebody else", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1));
    act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); }); await fTxt("No connection. Try again when you’re online.");
    expect([qTxt("Soap"), qTxt(NO_SIGNAL), waiting()]).toEqual([null, null, []]);
    await goOnline(); clickBtn("Retry"); await waitFor(() => expect(chk("Soap, to buy")).toBeTruthy()); await settle(); expect(server.wrote).toEqual([]);
  });
});

describe("with a weak signal", () => {
  it("shows the list of this phone while the read takes long, and then the new one", async () => {
    await visit(); let go = () => {}; server.wait = new Promise((r) => { go = r; }); list("p1", [item("Milk"), item("Soap", { revision: 7 })]);
    render(<ShoppingRoot />); expect(qTxt("Loading shopping…")).toBeTruthy(); await waitFor(() => expect(chk("Rice, to buy")).toBeTruthy(), { timeout: 3_000 });
    // This copy may be old, so its ticks go out after the read, with the newest row.
    tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toEqual(["soap true"])); expect(qTxt(NO_SIGNAL)).toBeNull();
    server.wait = null; await act(async () => { go(); }); await waitFor(() => expect(chk("Milk, to buy")).toBeTruthy());
    await waitFor(() => expect([server.wrote, waiting(), qTxt("Rice"), qTxt(/did not save/)]).toEqual([["soap true"], [], null, null]));
  });
  it("does not write a tick twice when only its answer was lost", async () => {
    await open(); server.loseAnswer = true; tap(chk("Soap, to buy")); await waitFor(() => expect(server.wrote).toEqual(["soap true"]));
    await waitFor(() => expect(waiting()).toEqual([])); openCart(); expect([server.wrote, chk("Soap, in cart") !== null, qTxt(/did not save/)]).toEqual([["soap true"], true, null]);
  });
  it("gives up a tick that the server refuses, and says so", async () => {
    await open(); server.refuse = () => 400; tap(chk("Soap, to buy")); await fTxt(/^Soap did not save/); expect([waiting(), chk("Soap, to buy") !== null]).toEqual([[], true]);
  });
  it("asks again by itself for the ticks that the server could not take yet", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); tap(chk("Rice, to buy")); await waitFor(() => expect(waiting()).toHaveLength(2));
    vi.useFakeTimers({ shouldAdvanceTime: true }); server.refuse = (row) => (row === "rice" ? 429 : null); await goOnline();
    await waitFor(() => expect([server.wrote, waiting()]).toEqual([["soap true"], ["rice true"]])); openCart(); expect(chk("Rice, in cart")).toBeTruthy();
    server.refuse = null; await act(async () => { await vi.advanceTimersByTimeAsync(31_000); }); await waitFor(() => expect([server.wrote, waiting()]).toEqual([["soap true", "rice true"], []]));
  });
  it("keeps the list when a later read gets no answer, and asks again when the person comes back", async () => {
    await open(); goOffline(); await act(async () => { setVisible(); }); await fTxt(NO_SIGNAL); expect([chk("Soap, to buy") !== null, screen.queryByRole("alert")]).toEqual([true, null]);
    server.signal = true; await act(async () => { setVisible(); }); await waitFor(() => expect(qTxt(NO_SIGNAL)).toBeNull());
  });
  it("sends a tick once, also when the list is read again while it is on its way", async () => {
    await open(); const go = hold("/lines/soap"); tap(chk("Soap, to buy")); await waitFor(() => expect(server.wrote).toEqual(["soap true"])); server.lists.get("p1")!.lines[0].checked = false;
    expect(waiting()).toEqual([]); await act(async () => { await sendTicks(currentAccountOrNull()!); go(); }); await settle(); expect([server.wrote, waiting()]).toEqual([["soap true"], []]);
  });
  it("shows a tick that went out while an older read was on its way", async () => {
    await visit(); goOffline(); const v = await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1)); v.unmount();
    server.signal = true; const go = hold("/periods/p1"); render(<ShoppingRoot />); await waitFor(() => expect(server.late.size).toBe(0));
    await act(async () => { await sendTicks(currentAccountOrNull()!); }); expect([server.wrote, waiting()]).toEqual([["soap true"], []]);
    const next = hold("/api/shopping/periods"); await act(async () => { go(); }); await waitFor(() => expect(qTxt("Loading shopping…")).toBeNull()); openCart(); expect(chk("Soap, in cart")).toBeTruthy();
    // Then it is read once more, for the row that the tick saved.
    await waitFor(() => expect(server.late.size).toBe(0)); await act(async () => { next(); }); await settle(); tap(chk("Soap, in cart")); await waitFor(() => expect(server.wrote).toEqual(["soap true", "soap false"]));
  });
  it("takes back a tick that is just going out", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); openCart(); await waitFor(() => expect(waiting()).toHaveLength(1)); await settle();
    const go = hold("/lines/soap"); await goOnline(); await waitFor(() => expect(server.wrote).toEqual(["soap true"])); await settle();
    tap(chk("Soap, in cart")); await waitFor(() => expect(waiting()).toContain("soap false")); await act(async () => { go(); });
    await waitFor(() => expect([server.wrote, waiting()]).toEqual([["soap true", "soap false"], []])); await settle(); expect([qTxt(/did not save/), chk("Soap, to buy") !== null]).toEqual([null, true]);
  });
  it("puts no tick on a line that is another food by now", () => {
    const list = { period: null, lines: [item("Bread", { id: "soap" })], purchaseWindows: [mkWindow("w1", today, today, { lineId: "soap" })] }, t = { lineId: "soap", periodId: "p1", name: "Soap", checked: true };
    expect(withTicks(list, [{ ...t, id: "soap" }, { ...t, id: "w1" }])).toEqual(list);
  });
  it("takes a tick along that is made while the others go out", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1));
    server.signal = true; let go = () => {}; server.wait = new Promise((r) => { go = r; }); const sent = sendTicks(currentAccountOrNull()!);
    tap(chk("Rice, to buy")); await waitFor(() => expect(waiting()).toHaveLength(2)); server.wait = null; await act(async () => { go(); await sent; });
    await waitFor(() => expect([server.wrote, waiting()]).toEqual([["soap true", "rice true"], []]));
  });
});

describe("a tick that the server has, and this phone's list does not show yet", () => {
  const soapIn = async () => { goOffline(); server.cut = false; await open(); await fTxt(NO_SIGNAL); expect(screen.queryByRole("checkbox", { name: "Soap, to buy" })).toBeNull(); };
  it("is still there when the read after it got no answer and the app opens without a signal", async () => {
    const v = await open(); await settle(); server.cut = true; tap(chk("Soap, to buy")); await waitFor(() => expect(server.wrote).toEqual(["soap true"])); await settle(); v.unmount();
    await soapIn(); expect(waiting()).toEqual([]);
  });
  it("is still there when it went out from another page, until a read shows it", async () => {
    await visit(); goOffline(); const v = await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1)); v.unmount();
    server.signal = true; await sendTicks(currentAccountOrNull()!); expect([server.wrote, waiting()]).toEqual([["soap true"], []]); await soapIn(); cleanup();
    // Another phone took it out again since: the read is right, and the tick from before is forgotten.
    server.lists.get("p1")!.lines[0] = { ...server.lists.get("p1")!.lines[0], checked: false, revision: 9 }; server.signal = true;
    await open(); await waitFor(() => expect([chk("Soap, to buy") !== null, heldTicks(currentAccountOrNull()!)]).toEqual([true, []]));
  });
  it("is shown while it is on its way, also on a page that opens meanwhile", async () => {
    const v = await open(); await settle(); const go = hold("/lines/soap"), before = server.lists.get("p1")!.lines.map((l) => ({ ...l }));
    tap(chk("Soap, to buy")); await waitFor(() => expect(server.late.size).toBe(0)); const saved = server.lists.get("p1")!.lines; server.lists.get("p1")!.lines = before; v.unmount();
    const read = hold("/periods/p1"); render(<ShoppingRoot />); await waitFor(() => expect(server.late.size).toBe(0)); server.lists.get("p1")!.lines = saved;
    await act(async () => { go(); }); await settle(); await act(async () => { read(); }); await settle(); await settle();
    expect(screen.queryByRole("checkbox", { name: "Soap, to buy" })).toBeNull();
  });
  it("is taken back when the server refuses it after another read came in", async () => {
    await open(); await settle(); server.refuse = () => 400; const go = hold("/lines/soap"); tap(chk("Soap, to buy")); await waitFor(() => expect(server.late.size).toBe(0));
    await act(async () => { setVisible(); }); await settle(); await act(async () => { go(); });
    await fTxt(/^Soap did not save/); expect(chk("Soap, to buy")).toBeTruthy();
  });
});

describe("what goes wrong on the way", () => {
  it("keeps the last wish of a row whose tick still hangs when the app closes", async () => {
    const v = await open(); await settle(); const go = hold("/lines/soap"); tap(chk("Soap, to buy")); openCart(); await settle(); tap(chk("Soap, in cart")); await settle(); v.unmount();
    expect([heldTicks(currentAccountOrNull()!).map((t) => `${t.id} ${t.checked}`), waiting()]).toEqual([["soap false"], []]);
    await act(async () => { go(); }); await waitFor(() => expect(server.wrote).toEqual(["soap true", "soap false"]));
  });
  it("sends nothing more for on, off and on again", async () => {
    await open(); await settle(); const go = hold("/lines/soap"); tap(chk("Soap, to buy")); openCart(); await settle(); tap(chk("Soap, in cart")); await settle(); tap(chk("Soap, to buy")); await settle();
    await act(async () => { go(); }); await settle(); await settle(); openCart(); expect([server.wrote, heldTicks(currentAccountOrNull()!), chk("Soap, in cart") !== null]).toEqual([["soap true"], [], true]);
  });
  it("saves the last tap when the answer to the one before it got lost", async () => {
    await open(); await settle(); const real = globalThis.fetch; let lose: (() => void) | null = null;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const got = await real(input, init);
      if (init?.method !== "PATCH" || lose) return got;
      await new Promise<void>((r) => { lose = r; }); throw new TypeError("Failed to fetch");
    });
    tap(chk("Soap, to buy")); openCart(); await waitFor(() => expect(lose).toBeTruthy()); tap(chk("Soap, in cart")); await settle();
    await act(async () => { lose!(); }); await waitFor(() => expect([server.wrote, waiting()]).toEqual([["soap true", "soap false"], []])); await settle();
    expect([chk("Soap, to buy") !== null, qTxt(/did not save/)]).toEqual([true, null]);
  });
  it("saves a tap on a row that is a newer one by now, and leaves another food alone", async () => {
    await open(); await settle(); const rows = server.lists.get("p1")!.lines; rows[0] = { ...rows[0], note: "2 bars", revision: 7 };
    tap(chk("Soap, to buy")); await waitFor(() => expect([server.wrote, waiting()]).toEqual([["soap true"], []])); await settle();
    rows[1] = { ...rows[1], name: "Bread", revision: 7 }; tap(chk("Rice, to buy")); await waitFor(() => expect(chk("Bread, to buy")).toBeTruthy()); await settle();
    expect([server.wrote, heldTicks(currentAccountOrNull()!)]).toEqual([["soap true"], []]);
  });
  it("deletes no tick because Shopping is off for a while", async () => {
    await visit(); goOffline(); const v = await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1)); v.unmount();
    server.signal = true; server.off = true; await expect(sendTicks(currentAccountOrNull()!)).rejects.toThrow(); expect(waiting()).toEqual(["soap true"]);
    server.off = false; await sendTicks(currentAccountOrNull()!); expect(server.wrote).toEqual(["soap true"]);
  });
  it("does not say that there is no connection when the server said no", async () => {
    await open(); goOffline(); await act(async () => { setVisible(); }); await fTxt(NO_SIGNAL); server.down = true; await goOnline();
    await screen.findByRole("alert"); expect(qTxt(NO_SIGNAL)).toBeNull();
    server.down = false; await act(async () => { setVisible(); }); await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
  it("shows the copy when the first read was taken over by one that failed too", async () => {
    await visit(); goOffline(); render(<ShoppingRoot />); act(() => { setVisible(); }); await fTxt(NO_SIGNAL); expect(chk("Soap, to buy")).toBeTruthy();
  });
  it("does not refuse the next tap when the read after the ticks got no answer", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); openCart(); await waitFor(() => expect(waiting()).toHaveLength(1)); await settle();
    server.cut = true; await goOnline(); await waitFor(() => expect(server.wrote).toEqual(["soap true"])); await fTxt(NO_SIGNAL);
    server.cut = false; tap(chk("Soap, in cart")); await waitFor(() => expect(server.wrote).toEqual(["soap true", "soap false"])); expect(qTxt(/did not save/)).toBeNull();
  });
  it("says that ticks still wait when the server cannot take them", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); tap(chk("Soap, to buy")); await waitFor(() => expect(waiting()).toHaveLength(1)); vi.useFakeTimers({ shouldAdvanceTime: true });
    server.refuse = () => 409; await goOnline(); await fTxt("Some ticks are not saved yet. We keep trying."); expect(qTxt(NO_SIGNAL)).toBeNull();
    server.refuse = null; await act(async () => { await vi.advanceTimersByTimeAsync(31_000); }); await waitFor(() => expect([server.wrote, qTxt(/not saved yet/)]).toEqual([["soap true"], null]));
  });
});

describe("while only the copy is there", () => {
  /** The copy is last week's list, and this week's was made on another phone since. */
  const lastWeek = async () => {
    server.lists.clear(); list("p0", [item("Tea")], { period: mkPeriod("p0", addDays(today, -8), addDays(today, -2), "Last week") }); await visit();
    list("p1", [item("Rice")]); let go = () => {}; server.wait = new Promise((r) => { go = r; });
    render(<ShoppingRoot />); await waitFor(() => expect(chk("Tea, to buy")).toBeTruthy(), { timeout: 3_000 });
    return async () => { server.wait = null; await act(async () => { go(); }); };
  };
  const box = () => screen.getByLabelText<HTMLInputElement>("Add something else");
  const add = (name: string) => { fireEvent.change(box(), { target: { value: name } }); clickBtn("Add"); };
  it("says that a newer list is on its way, until it is there or the line is put away", async () => {
    const go = await lastWeek(); await fTxt("Getting your newest list…"); clickBtn("Dismiss notification"); expect(qTxt("Getting your newest list…")).toBeNull();
    await go(); await waitFor(() => expect(chk("Rice, to buy")).toBeTruthy()); expect(qTxt("Getting your newest list…")).toBeNull();
  });
  it("puts a new food on this week's list, not on the old one", async () => {
    const go = await lastWeek(); add("Milk"); await settle(); expect(server.added).toEqual([]);
    await go(); await waitFor(() => expect(chk("Milk, to buy")).toBeTruthy()); expect([server.added, chk("Rice, to buy") !== null, qTxt("Tea")]).toEqual([["p1 Milk"], true, null]);
  });
  it("adds no food twice that this week's list has already", async () => {
    const go = await lastWeek(); add("rice, Milk"); await go(); await waitFor(() => expect(chk("Milk, to buy")).toBeTruthy()); expect(server.added).toEqual(["p1 Milk"]);
  });
  it("names the food that did not save after this week's list took the place of the copy", async () => {
    const go = await lastWeek(); add("Milk"); await settle(); server.refuseNew = true; await go(); await fTxt("Not saved: Milk. Try again."); expect(chk("Rice, to buy")).toBeTruthy();
  });
  it("puts a food of one account never on the list of the next", async () => {
    const go = await lastWeek(); add("Milk"); await settle(); server.lists.clear(); list("b1", [item("Bread")]);
    act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); }); await go(); await waitFor(() => expect(chk("Bread, to buy")).toBeTruthy()); await settle(); expect(server.added).toEqual([]);
  });
  it("does not go on saying that a newer list comes when the server said no", async () => {
    await visit(); server.down = true; render(<ShoppingRoot />); await screen.findByRole("alert"); expect([chk("Soap, to buy") !== null, qTxt("Getting your newest list…")]).toEqual([true, null]);
  });
  it("adds no food without a signal, and says why", async () => {
    await visit(); goOffline(); await open(); await fTxt(NO_SIGNAL); add("Milk"); await fTxt("No connection. Try again when you’re online."); expect(box().value).toBe("Milk");
  });
  it("starts the groceries on the list that was read, and not at all without a signal", async () => {
    await visit(); goOffline(); const v = await open(); await fTxt(NO_SIGNAL); clickBtn("Add this week's foods"); await fTxt("No connection. Try again when you’re online."); expect(screen.queryByRole("dialog")).toBeNull(); v.unmount();
    server.signal = true; const go = await lastWeek(); clickBtn("Add this week's foods"); await settle(); expect(screen.queryByRole("dialog")).toBeNull();
    await go(); expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

it("reads the list again when something else in the app changed it", async () => {
  await open(); await settle(); server.lists.get("p1")!.lines.push(item("Milk", { periodId: "p1" })); expect(qTxt("Milk")).toBeNull();
  act(() => { shoppingChanged(); }); await waitFor(() => expect(chk("Milk, to buy")).toBeTruthy());
});
it("shows the first list that is made while the page has none", async () => {
  server.lists.clear(); await open(); await settle(); list("p1", [item("Kale")]); act(() => { shoppingChanged(); }); await waitFor(() => expect(chk("Kale, to buy")).toBeTruthy());
});
it("a list that the server cannot give does not hold up the ticks of another one", async () => {
  const h = currentAccountOrNull()!; list("p2", [item("Foil")]); holdTick(h, { id: "foil", lineId: "foil", periodId: "p2", name: "Foil", checked: true }); holdTick(h, { id: "soap", lineId: "soap", periodId: "p1", name: "Soap", checked: true });
  server.broken = "p2"; await expect(sendTicks(h)).rejects.toThrow(); expect([server.wrote, waiting()]).toEqual([["soap true"], ["foil true"]]);
  server.broken = null; await sendTicks(h); expect([server.wrote, waiting()]).toEqual([["soap true", "foil true"], []]);
});
