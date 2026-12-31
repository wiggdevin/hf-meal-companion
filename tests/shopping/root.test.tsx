// @vitest-environment jsdom
/** ShoppingRoot: which list opens, how items are saved, what an account switch stops, and where new foods and the store come from. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, currentAccountOrNull, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingRoot from "@/components/ShoppingRoot";
import type { WeekChangesProps } from "@/components/shopping/WeekChanges";
import type { WeekFlowProps } from "@/components/shopping/flow/WeekFlow";
import { ShoppingRequestFailed, ShoppingStaleRevision } from "@/lib/shopping-client";
import { localToday } from "@/lib/shopping/labels";
import { shoppingChanged } from "@/lib/shopping/changed";
import type { CartReturn } from "@/lib/shopping/kroger/cart-result";
import { removeStore } from "@/lib/shopping/stores-client";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { trackSave } from "@/lib/shopping/week/save";
import {
  bindReady, btn, chk, clickBtn, fBtn, fill, fTxt, held, mkLine, mkPeriod, mkPlanLine, mkStore, openCart, OTHER_USER, qBtn, qTxt, rgn,
  setVisible, tap, txt, USER,
} from "./_s3_ui";

const api = vi.hoisted(() => ({
  listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(), createShoppingPeriod: vi.fn(),
  patchShoppingLine: vi.fn(), deleteShoppingLine: vi.fn(), addManualShoppingLine: vi.fn(),
}));
const shop = vi.hoisted(() => ({ stores: vi.fn(), flow: null as unknown, changes: null as unknown }));
vi.mock("@/lib/shopping-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping-client")>()), ...api }));
vi.mock("@/lib/shopping/price-book-client", () => ({ loadOverrides: async () => new Map(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()), loadStores: shop.stores, importStores: async () => null,
}));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));
vi.mock("@/components/shopping/flow/WeekFlow", () => ({
  default: (props: WeekFlowProps) => { shop.flow = props; return <div role="dialog" aria-label="Week flow" />; },
  WeekChanges: (props: WeekChangesProps) => { shop.changes = props; return null; },
}));

const today = localToday(), d = (n: number) => addDays(today, n);
const WEEK = mkPeriod("p1", today, d(6), "Week"), PAST = mkPeriod("p0", d(-9), d(-3), "Past");
const item = (name: string, over: Partial<ShoppingLine> = {}) => mkLine({ id: name.toLowerCase(), name, ...over });
const blocked = { verdict: "blocked", reason: "Tahini has sesame, which your rules exclude." } as const;
/** What the server holds: every read gives this. */
const serve = (period: ShoppingPeriod | null, lines: ShoppingLine[] = [], extra = {}) => {
  api.listShoppingPeriods.mockReset().mockResolvedValue(period ? [period] : []);
  api.getShoppingPeriod.mockReset().mockResolvedValue({ period, lines, readComplete: true, ...extra });
};
const list = () => rgn("Shopping list").textContent ?? "";
const open = async () => { const v = render(<ShoppingRoot />); await screen.findByRole("heading", { name: "Your list" }); return v; };
const add = (value: string) => { fill("Add something else", value); fireEvent.submit(screen.getByLabelText("Add something else").closest("form")!); };
const switchAccount = () => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); };

beforeEach(() => {
  bindReady(USER); for (const m of Object.values(api)) m.mockReset();
  serve(WEEK); api.listPantry.mockResolvedValue([]); api.createShoppingPeriod.mockResolvedValue(WEEK); api.deleteShoppingLine.mockResolvedValue(undefined);
  shop.stores.mockReset().mockResolvedValue([]); shop.flow = null; shop.changes = null;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); unbindAccount(); });

describe("the list that opens", () => {
  const serveLines = (lines: ShoppingLine[]) => api.getShoppingPeriod.mockReset().mockResolvedValue({ period: WEEK, lines, readComplete: true });
  it("is the one for today, else the newest, and stays open when the first page does not hold it", async () => {
    api.listShoppingPeriods.mockResolvedValue([mkPeriod("p5", d(9), d(15), "Later"), WEEK, PAST]);
    await open(); expect(api.getShoppingPeriod.mock.calls).toEqual([["p1"]]); cleanup();
    api.getShoppingPeriod.mockClear(); api.listShoppingPeriods.mockResolvedValue([mkPeriod("p3", d(-40), d(-34)), PAST]);
    await open(); expect(api.getShoppingPeriod.mock.calls).toEqual([["p0"]]); cleanup();
    const page = Array.from({ length: 52 }, (_, i) => mkPeriod(`f${i}`, d(400 + i * 7), d(406 + i * 7)));
    api.listShoppingPeriods.mockImplementation(async (from?: string) => (from ? [WEEK] : page)); serveLines([item("Oats")]);
    await open(); expect(list()).toContain("Oats");
    await act(async () => { setVisible(); }); await waitFor(() => expect(api.getShoppingPeriod).toHaveBeenCalledTimes(2));
    expect([api.getShoppingPeriod.mock.calls, list().includes("Oats")]).toEqual([[["p1"], ["p1"]], true]);
  });
  it("says when it could not load, and when only a part of it did, and tries again", async () => {
    api.listShoppingPeriods.mockRejectedValueOnce(new Error("Shopping could not load."));
    render(<ShoppingRoot />); await fTxt("Shopping could not load."); clickBtn("Retry"); await screen.findByRole("heading", { name: "Your list" }); cleanup();
    serve(WEEK, [item("Oats")], { readComplete: false }); await open(); await fTxt("Part of this list didn't load. Ticks still save.");
    serve(WEEK, [item("Oats"), item("Rice")]); clickBtn("Retry"); await waitFor(() => expect(list()).toContain("Rice"));
    expect(qTxt(/Part of this list/)).toBeNull();
  });
  it.each([["America/Los_Angeles", "2026-11-14"], ["Asia/Tokyo", "2026-11-15"]])("starts on the phone's own day (%s)", async (timeZone, startDate) => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-15T00:30:00Z"));
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...Intl.DateTimeFormat().resolvedOptions(), timeZone });
    serve(null); api.addManualShoppingLine.mockResolvedValue(item("Soap")); await open(); add("Soap");
    await waitFor(() => expect(api.createShoppingPeriod).toHaveBeenCalledWith(
      expect.objectContaining({ startDate, endDate: addDays(startDate, 6), timezone: timeZone, people: 1 }), expect.any(String)));
  });
});

describe("adding", () => {
  beforeEach(() => { api.addManualShoppingLine.mockImplementation(async (periodId: string, name: string) => item(name, { periodId })); });
  it("starts one list for the first foods, and a second try makes neither a second list nor a second item", async () => {
    serve(null); api.createShoppingPeriod.mockRejectedValueOnce(new Error("Shopping is unavailable")); await open();
    add("Soap, Rice"); await fTxt("Shopping is unavailable"); expect(api.addManualShoppingLine).not.toHaveBeenCalled();
    api.addManualShoppingLine.mockRejectedValueOnce(new TypeError("Failed to fetch")); serve(WEEK);
    add("Soap, Rice"); await fTxt("1 of 2 items did not save. Try again."); add("Soap, Rice, Foil");
    await fTxt("3 items added.");
    const lists = api.createShoppingPeriod.mock.calls.map((c) => c[1]), sent = api.addManualShoppingLine.mock.calls;
    expect([lists.length, new Set(lists).size, sent.every((c) => c[0] === "p1")]).toEqual([2, 1, true]);
    const ids = (name: string) => sent.filter((c) => c[1] === name).map((c) => c[2]);
    expect([ids("Soap").length, new Set(ids("Soap")).size, new Set(sent.map((c) => c[2])).size]).toEqual([2, 1, sent.length - 1]);
  });
  it("gives a food a new id once its first try turned out to be saved and it was removed since", async () => {
    api.addManualShoppingLine.mockRejectedValueOnce(new TypeError("Failed to fetch")); await open(); serve(WEEK, [item("Oat milk")]);
    add("Oat milk"); await waitFor(() => expect(chk("Oat milk, to buy")).toBeTruthy());
    serve(WEEK); await act(async () => { setVisible(); }); await waitFor(() => expect(list()).not.toContain("Oat milk"));
    add("Oat milk"); await waitFor(() => expect(api.addManualShoppingLine).toHaveBeenCalledTimes(2));
    expect(new Set(api.addManualShoppingLine.mock.calls.map((c) => c[2])).size).toBe(2);
  });
  it("says that the items are saved when only the reload failed", async () => {
    await open(); api.listShoppingPeriods.mockRejectedValueOnce(new Error("offline")); add("Soap");
    const notice = (await fTxt("Items added. The latest shopping list could not refresh yet.")).closest("[role=alert]") as HTMLElement;
    expect(chk("Soap, to buy")).toBeTruthy(); serve(WEEK, [item("Soap"), item("Foil")]);
    tap(within(notice).getByRole("button", { name: "Retry" })); await waitFor(() => expect(list()).toContain("Foil"));
    expect(qTxt(/could not refresh yet/)).toBeNull();
  });
  it("stops at an account switch: no item, no list and no message reaches the other account", async () => {
    const save = held<ShoppingPeriod>(); serve(null); api.createShoppingPeriod.mockReturnValueOnce(save.promise);
    await open(); add("Soap"); await waitFor(() => expect(api.createShoppingPeriod).toHaveBeenCalled());
    act(switchAccount); await screen.findByRole("heading", { name: "Your list" }); await act(async () => { save.resolve(WEEK); });
    expect([api.addManualShoppingLine.mock.calls, api.getShoppingPeriod.mock.calls, qTxt(/Soap/), qTxt("Week"), screen.queryByRole("alert")]).toEqual([[], [], null, null, null]);
  });
});

describe("changing", () => {
  const soap = item("Soap"), saved = { ...soap, checked: true, revision: 2 };
  it("reads the newer item after a conflict, and sends the tick again with its revision", async () => {
    serve(WEEK, [soap]); await open(); serve(WEEK, [{ ...soap, revision: 2 }]);
    api.patchShoppingLine.mockRejectedValueOnce(new ShoppingStaleRevision()).mockResolvedValue({ ...saved, revision: 3 });
    tap(chk("Soap, to buy")); await waitFor(() => expect(api.patchShoppingLine).toHaveBeenCalledTimes(2));
    expect(api.patchShoppingLine.mock.calls.map(([l, patch]) => [l.revision, patch])).toEqual([[1, { checked: true }], [2, { checked: true }]]);
    expect(qTxt(/retry the edit/)).toBeNull();
  });
  it("loads the newer item after a conflict of any other edit, and the next one goes with its revision", async () => {
    serve(WEEK, [soap]); await open(); serve(WEEK, [{ ...soap, revision: 2 }]);
    api.patchShoppingLine.mockRejectedValueOnce(new ShoppingStaleRevision()).mockResolvedValue({ ...soap, note: "2 bars", revision: 3 });
    clickBtn("Details for Soap"); fill("Note", "2 bars"); clickBtn("Save note"); await fTxt(/latest list loaded; retry the edit/); clickBtn("Save note");
    await waitFor(() => expect(api.patchShoppingLine).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2 }), { note: "2 bars" }));
  });
  it("sends a quick second tap with the revision that the first one got", async () => {
    const first = held<ShoppingLine>(); serve(WEEK, [soap]); api.patchShoppingLine.mockReturnValueOnce(first.promise).mockResolvedValue({ ...soap, revision: 3 });
    await open(); tap(chk("Soap, to buy")); openCart(); tap(chk("Soap, in cart")); serve(WEEK, [saved]);
    await act(async () => { first.resolve(saved); }); await waitFor(() => expect(api.patchShoppingLine).toHaveBeenCalledTimes(2));
    expect(api.patchShoppingLine.mock.calls.map(([l, patch]) => [l.revision, patch.checked])).toEqual([[1, true], [2, false]]);
  });
  it("clears what was just ticked with the revision that the tick got", async () => {
    const first = held<ShoppingLine>(); serve(WEEK, [soap]); api.patchShoppingLine.mockReturnValueOnce(first.promise);
    await open(); tap(chk("Soap, to buy")); openCart(); clickBtn("Clear 1 bought item"); serve(WEEK, [saved]);
    await act(async () => { first.resolve(saved); }); await waitFor(() => expect(api.deleteShoppingLine).toHaveBeenCalledTimes(1));
    expect(api.deleteShoppingLine.mock.calls[0][0].revision).toBe(2);
  });
  it("counts an item that is already gone as removed, and reloads when one is ticked", async () => {
    let onServer = ["Soap", "Foil", "Bags"].map((name) => item(name));
    api.getShoppingPeriod.mockImplementation(async () => ({ period: WEEK, lines: onServer, readComplete: true }));
    await open(); for (const name of ["Soap", "Foil", "Bags"]) clickBtn(`Details for ${name}`);
    // The first delete reaches the server and its answer is lost, so the second one finds nothing.
    api.deleteShoppingLine.mockImplementationOnce(async () => { onServer = onServer.slice(1); throw new Error("offline"); })
      .mockRejectedValue(new ShoppingRequestFailed("Not found.", 404));
    clickBtn("Remove Soap"); await fTxt("Soap was not removed. Try again."); clickBtn("Details for Soap"); clickBtn("Remove Soap");
    await waitFor(() => expect([qTxt("Soap"), qTxt(/was not removed/)]).toEqual([null, null])); expect(btn("Remove Foil")).toBeTruthy();
    onServer = onServer.slice(1); api.patchShoppingLine.mockRejectedValue(new ShoppingRequestFailed("Not found.", 404)); tap(chk("Foil, to buy"));
    await waitFor(() => expect(qBtn("Details for Foil")).toBeNull());
    // An account without Shopping also answers 404: nothing was removed.
    api.deleteShoppingLine.mockRejectedValue(new ShoppingRequestFailed(SHOPPING_COMING_SOON, 404));
    clickBtn("Remove Bags"); await fTxt("Bags was not removed. Try again."); expect(btn("Details for Bags")).toBeTruthy();
  });
  it("clears all bought items with one reload", async () => {
    serve(WEEK, [item("Beans", { checked: true }), item("Rice", { checked: true })]); await open(); openCart();
    const before = api.getShoppingPeriod.mock.calls.length; clickBtn("Clear 2 bought items");
    await waitFor(() => expect(api.getShoppingPeriod.mock.calls.length).toBe(before + 1)); expect(api.deleteShoppingLine).toHaveBeenCalledTimes(2);
  });
  it("shows a food rule that a save or a reload brings", async () => {
    const tahini = item("Tahini"); serve(WEEK, [tahini]); await open(); expect(qTxt("Off your rules")).toBeNull();
    api.patchShoppingLine.mockResolvedValue({ ...tahini, checked: true, revision: 2, ruleMark: blocked }); api.listShoppingPeriods.mockRejectedValue(new Error("offline"));
    tap(chk("Tahini, to buy")); await fTxt("Off your rules"); cleanup();
    serve(WEEK, [tahini]); await open(); serve(WEEK, [{ ...tahini, ruleMark: blocked }]);
    await act(async () => { setVisible(); }); await waitFor(() => expect(chk(/^Tahini, to buy\. Off your rules/)).toBeTruthy());
  });
});

describe("where new foods go, and the store of the list", () => {
  const flow = () => shop.flow as WeekFlowProps, opened = () => screen.findByRole("dialog", { name: "Week flow" });
  it.each([
    ["an empty list for today", WEEK, [], "Get my groceries", "p1"],
    ["a list for today with open items", WEEK, [item("Soap"), item("Foil", { checked: true })], "Add this week's foods", "p1"],
    ["a list for today that is all bought", WEEK, [item("Soap", { checked: true })], "Get my groceries", null],
    ["a list from the past with open items", PAST, [item("Soap")], "Add this week's foods", null],
    ["a list that starts later", mkPeriod("p5", d(9), d(15)), [], "Get my groceries", null],
    ["no list", null, [], "Get my groceries", null],
  ] as const)("%s: %#", async (_what, period, lines, button, periodId) => {
    serve(period, [...lines]); await open(); clickBtn(button); await opened();
    expect([flow().start, flow().periodId, flow().lines.map((l) => l.name), flow().draft.startDate])
      .toEqual(["foods", periodId, periodId ? lines.map((l) => l.name) : [], today]);
  });
  it("puts this week's foods on this week's list, also when a later list is on screen", async () => {
    const later = mkPeriod("p5", d(9), d(15), "Later"); api.listShoppingPeriods.mockReset().mockResolvedValue([later, PAST]);
    api.getShoppingPeriod.mockReset().mockImplementation(async (id: string) => ({ period: id === "p1" ? WEEK : later,
      lines: [item(id === "p1" ? "Oats" : "Rice")], readComplete: true }));
    await open(); expect(list()).toContain("Rice");
    api.listShoppingPeriods.mockResolvedValue([later, WEEK, PAST]); await act(async () => { setVisible(); }); expect(list()).toContain("Rice");
    clickBtn("Add this week's foods"); await opened();
    expect([flow().periodId, flow().lines.map((l) => l.name), list().includes("Oats")]).toEqual(["p1", ["Oats"], true]);
  });
  it("knows no receipts while they are off: no button, no sheet and no request", async () => {
    const calls = vi.fn(async () => Response.json({ receipts: [] })); vi.stubGlobal("fetch", calls); onTestFinished(() => { vi.unstubAllGlobals(); });
    const asked = () => calls.mock.calls.map((call: unknown[]) => String(call[0])).filter((url) => url.includes("receipts"));
    serve(WEEK, [item("Oats", { checked: true })]);
    render(<ShoppingRoot receipts="own" sheet="receipts" />); await screen.findByRole("dialog", { name: "Your receipts" }); await waitFor(() => expect(asked()).toEqual(["/api/shopping/receipts"])); cleanup();
    calls.mockClear(); const v = await open(); expect(qBtn("Add your receipt")).toBeNull();
    v.rerender(<ShoppingRoot sheet="receipts" />); await act(async () => {}); expect([screen.queryByRole("dialog"), asked()]).toEqual([null, []]);
    v.rerender(<ShoppingRoot sheet="week" />); await opened(); expect(flow().onReceipts).toBeUndefined();
  });
  it("reads this week's list first from /shop#week too, and opens nothing when that did not work or another sheet opened", async () => {
    const later = mkPeriod("p5", d(9), d(15), "Later"), onSheet = vi.fn(), page = (sheet: "week" | "kitchen" | null) => <ShoppingRoot sheet={sheet} onSheet={onSheet} />;
    const behind = async () => {
      api.listShoppingPeriods.mockReset().mockResolvedValue([later, PAST]); api.getShoppingPeriod.mockReset().mockResolvedValue({ period: later, lines: [item("Rice")], readComplete: true });
      const v = render(page(null)); await screen.findByRole("heading", { name: "Your list" });
      api.listShoppingPeriods.mockResolvedValue([later, WEEK, PAST]); await act(async () => { setVisible(); }); return v;
    };
    let v = await behind(); api.getShoppingPeriod.mockResolvedValue({ period: WEEK, lines: [item("Oats")], readComplete: true }); v.rerender(page("week")); await opened();
    expect([flow().start, flow().periodId, flow().loaded, flow().lines.map((l) => l.name)]).toEqual(["foods", "p1", true, ["Oats"]]); expect(onSheet).not.toHaveBeenCalled(); cleanup();
    v = await behind(); api.getShoppingPeriod.mockRejectedValue(new Error("Could not open this list.")); v.rerender(page("week")); await fTxt("Could not open this list.");
    expect([screen.queryByRole("dialog", { name: "Week flow" }), onSheet.mock.calls]).toEqual([null, [[null]]]); cleanup();
    v = await behind(); const slow = held<unknown>(); api.getShoppingPeriod.mockReturnValue(slow.promise); v.rerender(page("week")); await act(async () => {}); v.rerender(page("kitchen"));
    await act(async () => { slow.resolve({ period: WEEK, lines: [], readComplete: true }); }); expect(screen.queryByRole("dialog", { name: "Week flow" })).toBeNull();
  });
  it("reads a list again that came only in part before it offers foods, and does not call it checked or loaded while a part is missing", async () => {
    serve(WEEK, [item("Oats")], { readComplete: false }); await open(); clickBtn("Add this week's foods"); await opened(); expect(api.getShoppingPeriod).toHaveBeenCalledTimes(2);
    let ok: boolean | null = null; await act(async () => { ok = await flow().onRecheck(); }); expect([flow().loaded, ok]).toEqual([false, false]);
    serve(WEEK, [item("Oats"), item("Rice")]); await act(async () => { ok = await flow().onRecheck(); }); expect([flow().loaded, ok, flow().lines.map((l) => l.name)]).toEqual([true, true, ["Oats", "Rice"]]); cleanup();
    serve(WEEK, [item("Oats")], { readComplete: false }); await open(); serve(WEEK, [item("Oats"), item("Rice")]); clickBtn("Add this week's foods"); await opened();
    expect([flow().loaded, flow().lines.map((l) => l.name)]).toEqual([true, ["Oats", "Rice"]]);
  });
  it("reads the list that foods went on before it offers foods again", async () => {
    serve(null); await open(); clickBtn("Get my groceries"); await opened(); const first = flow();
    api.listShoppingPeriods.mockRejectedValue(new Error("Could not open this list.")); await act(async () => { first.onSaved("p1"); first.onClose(); }); await fTxt("Could not open this list.");
    await act(async () => { clickBtn("Get my groceries"); }); expect(screen.queryByRole("dialog", { name: "Week flow" })).toBeNull();
    serve(WEEK, [item("Kale")]); clickBtn("Get my groceries"); await opened();
    expect([flow().periodId, flow().loaded, flow().lines.map((l) => l.name), list().includes("Kale")]).toEqual(["p1", true, ["Kale"], true]);
  });
  describe("when the list that foods went on did not load", () => {
    const NEW = mkPeriod("p2", d(0), d(6), "New"), MONTH = mkPeriod("m1", d(-5), d(24), "Month"), foods: Record<string, string> = { p1: "Soap", p2: "Kale", m1: "Rice" };
    const cut = async () => {
      serve(WEEK, [item("Soap", { checked: true })]); api.listShoppingPeriods.mockResolvedValue([WEEK, MONTH]); const v = render(<Shop />); await screen.findByRole("heading", { name: "Your list" });
      clickBtn("Get my groceries"); await opened(); const first = flow();
      api.listShoppingPeriods.mockRejectedValue(new Error("Could not open this list.")); await act(async () => { first.onSaved("p2"); first.onClose(); }); await fTxt("Could not open this list.");
      api.listShoppingPeriods.mockResolvedValue([WEEK, NEW, MONTH]);
      api.getShoppingPeriod.mockImplementation(async (id: string) => ({ period: [WEEK, NEW, MONTH].find((p) => p.id === id) ?? null, lines: [item(foods[id], { checked: id === "p1", periodId: id })], readComplete: true }));
      return v;
    };
    const Shop = ({ sheet = null }: { sheet?: "lists" | null }) => <ShoppingRoot sheet={sheet} onSheet={() => {}} />;
    const back = () => act(async () => { setVisible(); });
    it("shows it after Retry, not the bought one from before", async () => {
      await cut(); await act(async () => { clickBtn("Retry"); }); await waitFor(() => expect(list()).toContain("Kale")); expect(list()).not.toContain("Soap");
    });
    it("shows it after a return to the app, also when an item went on the bought one meanwhile", async () => {
      await cut(); api.addManualShoppingLine.mockResolvedValue(item("Foil")); await act(async () => { add("Foil"); }); await waitFor(() => expect(api.addManualShoppingLine).toHaveBeenCalled());
      await back(); await waitFor(() => expect(list()).toContain("Kale"));
    });
    it("shows it when the bought one is deleted", async () => {
      const v = await cut(); v.rerender(<Shop sheet="lists" />); fireEvent.click(await fBtn("Delete Week")); fireEvent.click(await fBtn("Delete list"));
      await waitFor(() => expect(list()).toContain("Kale"));
    });
    it("stays on another list that the person opens, and puts the foods there", async () => {
      const v = await cut(); v.rerender(<Shop sheet="lists" />); fireEvent.click(await fBtn(/^Month/)); await waitFor(() => expect(list()).toContain("Rice")); v.rerender(<Shop />);
      await back(); expect(list()).toContain("Rice"); clickBtn("Add this week's foods"); await opened(); expect(flow().periodId).toBe("m1");
    });
  });
  it("puts a typed item on the list that foods went on, also when that list did not load yet", async () => {
    serve(null); await open(); clickBtn("Get my groceries"); await opened(); const first = flow();
    api.listShoppingPeriods.mockRejectedValue(new Error("Could not open this list.")); await act(async () => { first.onSaved("p1"); first.onClose(); }); await fTxt("Could not open this list.");
    await act(async () => { add("Soap"); }); expect([api.createShoppingPeriod.mock.calls.length, api.addManualShoppingLine.mock.calls.length]).toEqual([0, 0]);
    serve(WEEK, [item("Kale")]); api.addManualShoppingLine.mockResolvedValue(item("Soap")); await act(async () => { add("Soap"); });
    await waitFor(() => expect(api.addManualShoppingLine.mock.calls.map((c) => c.slice(0, 2))).toEqual([["p1", "Soap"]]));
    expect(api.createShoppingPeriod).not.toHaveBeenCalled();
  });
  it("hands the sheet the foods that only a later week needs, so they go to the same store", async () => {
    const month = mkPeriod("m1", d(-2), d(28), "Month"), win = (lineId: string, from: number) => ({ id: `w-${lineId}`, periodId: "m1", lineId, windowStartDate: d(from), windowEndDate: d(from + 6),
      needGrams: 100, confirmedStockGrams: 0, buyGrams: 100, checked: false, revision: 1 });
    serve(month, [mkPlanLine({ name: "Oats", id: "oats", periodId: "m1" }), mkPlanLine({ name: "Beans", id: "beans", periodId: "m1" })], { purchaseWindows: [win("oats", -2), win("beans", 5)] });
    await open(); clickBtn("Find a store near me"); await opened();
    expect([flow().lines.map((l) => l.name), flow().later?.map((l) => l.name)]).toEqual([["Oats"], ["Beans"]]);
  });
  it("also hands it the foods that are ticked for this week and that a later week needs", async () => {
    const month = mkPeriod("m1", d(-2), d(28), "Month"), win = (lineId: string, from: number, checked: boolean) => ({ id: `w-${lineId}${from}`, periodId: "m1", lineId, windowStartDate: d(from), windowEndDate: d(from + 6),
      needGrams: 100, confirmedStockGrams: 0, buyGrams: 100, checked, revision: 1 });
    serve(month, ["Oats", "Milk", "Eggs"].map((name) => mkPlanLine({ name, id: name, periodId: "m1" })), { purchaseWindows: [win("Oats", -2, false), win("Milk", -2, true), win("Milk", 5, false), win("Eggs", -2, true), win("Eggs", 5, true)] });
    await open(); clickBtn("Find a store near me"); await opened();
    expect([flow().lines.map((l) => [l.name, l.checked]), flow().later?.map((l) => [l.name, l.checked])]).toEqual([[["Oats", false], ["Milk", true], ["Eggs", true]], [["Milk", false]]]);
  });
  it("takes a removed store off the foods at once, and reads the list again", async () => {
    const at = (name: string, storePlaceId: string | null) => item(name, { storePlaceId }), stores = () => [flow().stores.map((s) => s.placeId), flow().lines.map((l) => l.storePlaceId)];
    shop.stores.mockResolvedValue([mkStore("a", "Alder Market"), mkStore("b", "Birch Grocer")]); serve(WEEK, [at("Oats", "a"), at("Rice", "b")]); await open(); tap(await fBtn("Find a store near me")); await opened();
    await waitFor(() => expect(stores()).toEqual([["a", "b"], ["a", "b"]])); const slow = held<ShoppingPeriod[]>(); api.listShoppingPeriods.mockReturnValueOnce(slow.promise);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))); onTestFinished(() => { vi.unstubAllGlobals(); }); await act(async () => { await removeStore(currentAccountOrNull()!, "b"); });
    expect(stores()).toEqual([["a"], ["a", null]]); serve(WEEK, [at("Oats", "a"), at("Rice", null), at("Tea", "a")]); await act(async () => { slow.resolve([WEEK]); });
    await waitFor(() => expect(stores()).toEqual([["a"], ["a", null, "a"]]));
  });
  it("keeps the keyboard on the page when saving the foods draws a new list", async () => {
    serve(null); await open(); const first = btn("Get my groceries"); first.focus(); clickBtn("Get my groceries"); await opened();
    serve(WEEK, [item("Oats")]); await act(async () => { flow().onSaved("p1"); });
    await waitFor(() => expect(list()).toContain("Oats"));
    expect([first.isConnected, document.activeElement?.closest("[data-primary-card=week]") !== null && document.activeElement !== document.body]).toEqual([false, true]);
  });
  it("asks about changed meals in the place of the week's card, on the list that was read, and never under a sheet", async () => {
    const asks = () => shop.changes as WeekChangesProps;
    serve(WEEK, [item("Oats")]); await open(); const first = await waitFor(() => { expect(asks()).not.toBeNull(); return document.querySelector<HTMLElement>("[data-primary-card=week] button")!; });
    expect([asks().period.id, asks().lines.map((l) => l.name), first.isConnected]).toEqual(["p1", ["Oats"], true]);
    await act(async () => { asks().onShown(true); }); expect(document.querySelectorAll("[data-primary-card=week]").length).toBe(0);
    await act(async () => { asks().onShown(false); asks().onDone("Your list fits your meals again."); });
    expect([document.querySelectorAll("[data-primary-card=week]").length, qTxt("Your list fits your meals again.") !== null]).toEqual([1, true]);
    cleanup(); shop.changes = null; serve(null); await open(); expect(shop.changes).toBeNull();
    cleanup(); serve(WEEK, [item("Oats")], { readComplete: false }); await open(); await waitFor(() => expect(list()).toContain("Oats")); expect(shop.changes).toBeNull();
  });
  describe("while the list for the foods is read first", () => {
    const later = mkPeriod("p5", d(9), d(15), "Later"), week = { period: WEEK, lines: [item("Oats")], readComplete: true }, next = { period: later, lines: [item("Rice")], readComplete: true };
    const Shop = ({ sheet = null, onSheet = () => {} }: { sheet?: "lists" | "kitchen" | "week" | null; onSheet?: () => void }) => <ShoppingRoot sheet={sheet} onSheet={onSheet} />, noSheet = () => expect(screen.queryByRole("dialog", { name: "Week flow" })).toBeNull();
    /** Next week's list is on screen, this week's is there too, and its first read is on its way. */
    const reading = async (onSheet = () => {}) => {
      api.listShoppingPeriods.mockReset().mockResolvedValue([later, PAST]); api.getShoppingPeriod.mockReset().mockResolvedValue(next); const v = render(<Shop onSheet={onSheet} />); await screen.findByRole("heading", { name: "Your list" });
      api.listShoppingPeriods.mockResolvedValue([later, WEEK, PAST]); await act(async () => { setVisible(); });
      const slow = held<unknown>(); api.getShoppingPeriod.mockImplementation(async (id: string) => (id === "p1" ? week : next)).mockReturnValueOnce(slow.promise);
      clickBtn("Add this week's foods"); await act(async () => {}); expect(btn("Opening…").getAttribute("aria-busy")).toBe("true"); return { v, slow, answer: () => act(async () => { slow.resolve(week); }) };
    };
    it("the button says so, and no other one opens a sheet on the wrong list", async () => {
      const { answer } = await reading(); clickBtn("Find a store near me"); await act(async () => {}); noSheet();
      await answer(); await opened(); expect([flow().start, flow().periodId, flow().lines.map((l) => l.name), qBtn("Opening…")]).toEqual(["foods", "p1", ["Oats"], null]);
    });
    it("another sheet that is opened stays", async () => { const { v, answer } = await reading(); v.rerender(<Shop sheet="kitchen" />); await answer(); noSheet(); });
    it("another list that is opened stays, and nothing opens on it", async () => {
      const { v, answer } = await reading(); v.rerender(<Shop sheet="lists" />); fireEvent.click(await fBtn(/^Later/)); v.rerender(<Shop />); await answer(); noSheet();
      expect([list().includes("Rice"), qBtn("Opening…")]).toEqual([true, null]);
    });
    it("goes on when more than one newer read takes over", async () => {
      const { answer } = await reading(), slow = [held<unknown>(), held<unknown>(), held<unknown>()], wait = (n: number) => api.getShoppingPeriod.mockReturnValueOnce(slow[n].promise);
      wait(0); await act(async () => { setVisible(); }); wait(1); await answer(); wait(2); await act(async () => { setVisible(); }); noSheet();
      await act(async () => { slow[1].resolve(week); }); await opened(); expect([flow().periodId, flow().loaded]).toEqual(["p1", true]);
    });
    it("opens the sheet of the link when it comes while a button's list is read", async () => {
      const onSheet = vi.fn(), { v, answer } = await reading(onSheet), link = held<unknown>(); api.getShoppingPeriod.mockReturnValueOnce(link.promise); v.rerender(<Shop sheet="week" onSheet={onSheet} />); await act(async () => {});
      await answer(); await act(async () => { link.resolve(week); }); await opened(); expect([flow().periodId, onSheet.mock.calls]).toEqual(["p1", []]);
    });
    it("reads it once more when a newer read took over, and opens nothing when that one fails", async () => {
      let { answer } = await reading(); await act(async () => { setVisible(); }); await answer(); await opened(); expect([flow().periodId, flow().loaded]).toEqual(["p1", true]); cleanup();
      ({ answer } = await reading()); api.listShoppingPeriods.mockRejectedValue(new Error("offline")); await act(async () => { setVisible(); }); await answer(); noSheet(); await fTxt("offline"); expect(qBtn("Opening…")).toBeNull();
    });
  });
  it("starts a new list when the one that foods went on is gone", async () => {
    serve(null); await open(); clickBtn("Get my groceries"); await opened(); const first = flow();
    api.getShoppingPeriod.mockRejectedValue(new ShoppingRequestFailed("gone", 404)); await act(async () => { first.onSaved("p1"); first.onClose(); }); await fTxt(/no longer available/);
    clickBtn("Get my groceries"); await opened(); expect([flow().periodId, flow().loaded]).toEqual([null, true]);
  });
  it("waits for a save of the page that was left before it reads the list", async () => {
    const save = held<void>(); void trackSave(USER, save.promise); serve(WEEK, [item("Kale")]); render(<ShoppingRoot />);
    await act(async () => {}); expect([api.listShoppingPeriods.mock.calls.length, txt("Loading shopping…")]).toEqual([0, expect.anything()]);
    await act(async () => { setVisible(); }); expect(api.listShoppingPeriods).not.toHaveBeenCalled();
    await act(async () => { save.resolve(); }); await waitFor(() => expect(list()).toContain("Kale"));
  });
  describe("when the coach makes the list", () => {
    it("shows that list on a page that had none, and one that is finished makes room for it", async () => {
      serve(null); await open(); serve(WEEK, [item("Kale")]); act(() => { shoppingChanged("p1"); }); await waitFor(() => expect(list()).toContain("Kale")); cleanup();
      serve(null); await open(); serve(WEEK, [item("Kale")]); act(() => { shoppingChanged(); }); await waitFor(() => expect(list()).toContain("Kale")); cleanup();
      const old = mkPeriod("p4", d(-3), d(3), "Old"), both = async (id: string) => (id === "p1" ? { period: WEEK, lines: [item("Kale")], readComplete: true } : { period: old, lines: [item("Oats", { checked: true })], readComplete: true });
      serve(old); api.getShoppingPeriod.mockImplementation(both); await open(); expect(list()).toContain("Oats"); api.listShoppingPeriods.mockResolvedValue([WEEK, old]);
      act(() => { shoppingChanged("p1"); }); await waitFor(() => expect(list()).toContain("Kale")); expect(list()).not.toContain("Oats");
    });
    it("waits for the foods that are still going on it, and then opens the sheet on that list", async () => {
      serve(null); await open(); const save = held<void>(); void trackSave(USER, save.promise); clickBtn("Get my groceries"); await act(async () => {});
      expect([qBtn("Opening…") !== null, screen.queryByRole("dialog", { name: "Week flow" })]).toEqual([true, null]);
      serve(WEEK, [item("Kale")]); act(() => { shoppingChanged("p1"); }); await act(async () => {}); expect(api.getShoppingPeriod).not.toHaveBeenCalled();
      await act(async () => { save.resolve(); }); await opened(); expect([flow().periodId, flow().loaded, flow().lines.map((l) => l.name)]).toEqual(["p1", true, ["Kale"]]);
    });
    it("puts a typed food on that list too, and makes no second one", async () => {
      api.addManualShoppingLine.mockImplementation(async (periodId: string, name: string) => item(name, { periodId }));
      serve(null); await open(); const save = held<void>(); void trackSave(USER, save.promise); add("Soap, Kale"); await act(async () => {});
      expect([api.createShoppingPeriod.mock.calls, api.addManualShoppingLine.mock.calls]).toEqual([[], []]);
      serve(WEEK, [item("Kale")]); act(() => { shoppingChanged("p1"); }); await act(async () => { save.resolve(); });
      await waitFor(() => expect(api.addManualShoppingLine.mock.calls.map((c) => [c[0], c[1]])).toEqual([["p1", "Soap"]])); expect(api.createShoppingPeriod).not.toHaveBeenCalled();
    });
    it("makes a list for a typed food when the coach made none", async () => {
      api.addManualShoppingLine.mockImplementation(async (periodId: string, name: string) => item(name, { periodId }));
      serve(null); await open(); const save = held<void>(); void trackSave(USER, save.promise); add("Soap"); await act(async () => {}); expect(api.createShoppingPeriod).not.toHaveBeenCalled();
      await act(async () => { save.resolve(); }); await waitFor(() => expect(api.addManualShoppingLine).toHaveBeenCalledTimes(1)); expect(api.createShoppingPeriod).toHaveBeenCalledTimes(1);
    });
  });
  it("does not open the sheet when this week's list could not be shown", async () => {
    const later = mkPeriod("p5", d(9), d(15), "Later"); api.listShoppingPeriods.mockReset().mockResolvedValue([later, PAST]);
    api.getShoppingPeriod.mockResolvedValue({ period: later, lines: [], readComplete: true }); await open();
    api.listShoppingPeriods.mockResolvedValue([later, WEEK, PAST]); await act(async () => { setVisible(); });
    api.getShoppingPeriod.mockRejectedValue(new Error("Could not open this list.")); clickBtn("Get my groceries"); await fTxt("Could not open this list.");
    expect(screen.queryByRole("dialog", { name: "Week flow" })).toBeNull();
  });
  it("opens the list that the sheet saved, and the sheet goes on with that list", async () => {
    serve(null); await open(); clickBtn("Get my groceries"); await opened(); serve(WEEK, [item("Oats")]);
    const answer = held<ShoppingPeriod[]>(); api.listShoppingPeriods.mockReturnValue(answer.promise);
    await act(async () => { flow().onSaved("p1"); }); expect([flow().periodId, flow().loaded]).toEqual(["p1", false]);
    await act(async () => { answer.resolve([WEEK]); }); await waitFor(() => expect(list()).toContain("Oats"));
    expect([flow().periodId, flow().loaded, flow().lines.map((l) => l.name)]).toEqual(["p1", true, ["Oats"]]);
    act(() => { flow().onClose(); }); expect(screen.queryByRole("dialog", { name: "Week flow" })).toBeNull();
  });
  it("is the one saved store that the open items are for, and nobody's guess when they are for two", async () => {
    const at = (name: string, storePlaceId: string | null, checked = false) => item(name, { storePlaceId, checked });
    shop.stores.mockResolvedValue([mkStore("a", "Alder Market"), mkStore("b", "Birch Grocer")]);
    serve(WEEK, [at("Rice", "b"), at("Milk", "b"), at("Eggs", null), at("Foil", "a", true)]);
    await open(); await waitFor(() => expect(rgn("This week's groceries").querySelector("h2")!.textContent).toBe("3 left at Birch Grocer"));
    clickBtn("Go or get it delivered"); await opened(); expect([flow().start, flow().periodId, flow().store?.placeId]).toEqual(["ready", "p1", "b"]);
    for (const lines of [[at("Oats", null)], [at("Oats", "gone")], [at("Oats", "a"), at("Rice", "b"), at("Milk", "b")]]) {
      cleanup(); serve(WEEK, lines); await open(); expect(txt(`${lines.length} left`)).toBeTruthy();
      tap(await fBtn("Find a store near me")); await opened(); expect([flow().start, flow().store]).toEqual(["store", null]);
    }
  });
  it("reads the list again for the sheet, with the marks of this moment, and says when that did not work", async () => {
    shop.stores.mockResolvedValue([mkStore("b", "Birch Grocer")]); serve(WEEK, [item("Tahini", { storePlaceId: "b" })]);
    await open(); tap(await fBtn("Go or get it delivered")); await opened(); expect(flow().lines[0].ruleMark ?? null).toBeNull();
    serve(WEEK, [item("Tahini", { storePlaceId: "b", ruleMark: blocked })]); let ok: boolean | null = null;
    await act(async () => { ok = await flow().onRecheck(); }); expect([ok, flow().lines[0].ruleMark]).toEqual([true, blocked]);
    // A newer read takes over: the answer still waits for a read that is on the page.
    const slow = held<ShoppingPeriod[]>(); api.listShoppingPeriods.mockReturnValueOnce(slow.promise);
    await act(async () => { const asked = flow().onRecheck(); setVisible(); slow.resolve([WEEK]); ok = await asked; }); expect(ok).toBe(true);
    api.listShoppingPeriods.mockRejectedValue(new Error("offline")); await act(async () => { ok = await flow().onRecheck(); }); expect(ok).toBe(false);
  });
  it("moves the open items to a store and names the ones that did not move", async () => {
    const [oats, rice] = [mkPlanLine({ id: "o", name: "Oats" }), item("Rice")]; serve(WEEK, [oats, rice]); await open(); clickBtn("Find a store near me"); await opened();
    api.patchShoppingLine.mockImplementation(async (l: ShoppingLine) => { if (l.id === "rice") throw new Error("offline"); return { ...l, storePlaceId: "a", revision: 2 }; });
    let missed: readonly ShoppingLine[] = []; await act(async () => { missed = await flow().onStoreForLines([oats, rice], "a"); });
    const person = expect.objectContaining({ userId: USER });
    expect([api.patchShoppingLine.mock.calls, missed]).toEqual([[[oats, { storePlaceId: "a" }, person], [rice, { storePlaceId: "a" }, person]], [rice]]);
  });
});

describe("back from Kroger's sign-in", () => {
  const KING = "King Soopers", show = async (back: CartReturn, storeName: string | null = KING) => {
    shop.stores.mockResolvedValue(storeName ? [{ placeId: "n/1", name: storeName, lat: 39.7, lon: -105, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 }] : []);
    serve(WEEK, [item("Oats", { storePlaceId: storeName ? "n/1" : null })]); const onBackSeen = vi.fn(), go = vi.spyOn(window, "open").mockReturnValue(null);
    render(<ShoppingRoot kroger back={back} onBackSeen={onBackSeen} />); await screen.findByRole("heading", { name: "Your list" }); return { onBackSeen, go };
  };
  it("says what is in the cart, never that it is ordered, and opens the cart of that store", async () => {
    const { go, onBackSeen } = await show({ result: "added", count: 12 }); await fTxt("12 foods are in your King Soopers cart.");
    expect([txt("Choose pickup or delivery and pay there."), qTxt(/ordered/)]).toEqual([expect.anything(), null]);
    clickBtn("Open my cart"); expect(go.mock.calls[0][0]).toBe("https://www.kingsoopers.com/cart"); clickBtn("Dismiss"); expect(onBackSeen).toHaveBeenCalledOnce(); cleanup();
    await show({ result: "added", count: 0 }, null); await fTxt("Your foods are in your Kroger cart.");
  });
  it("sends the person to look first when Kroger did not say, and says when nothing was added", async () => {
    const { go } = await show({ result: "failed", count: 0 }); await fTxt("Kroger did not say if your foods were added."); clickBtn("Open my cart"); expect(go).toHaveBeenCalledOnce(); cleanup();
    // The browser's Back button can bring back a sign-in whose foods are already in the cart.
    await show({ result: "expired", count: 0 }); await fTxt("That sign-in at Kroger has ended."); expect([txt("Look in your cart before you try again."), qTxt(/Nothing was added/), qBtn("Try again")]).toEqual([expect.anything(), null, null]); cleanup();
    const { onBackSeen } = await show({ result: "denied", count: 0 }); await fTxt("Nothing was added. You did not finish signing in at Kroger."); clickBtn("Try again"); await screen.findByRole("dialog", { name: "Week flow" });
    expect([(shop.flow as WeekFlowProps).start, (shop.flow as WeekFlowProps).kroger, onBackSeen.mock.calls.length]).toEqual(["ready", true, 1]);
  });
});
