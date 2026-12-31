// @vitest-environment jsdom
/** Saved lists: open, start, rename and delete one, with Undo, late answers, a lost connection and an account switch. */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingRoot, { type ShopSheet } from "@/components/ShoppingRoot";
import SavedListsSheet from "@/components/shopping/SavedListsSheet";
import { ShoppingStaleRevision } from "@/lib/shopping-client";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { bindReady, btn, chk, clickBtn, dlg, fBtn, fill, fTxt, held, mkLine, mkPeriod, OTHER_USER, qBtn, qTxt, rgn, tap, txt, USER } from "./_s3_ui";

const api = vi.hoisted(() => ({
  listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(async () => []), createShoppingPeriod: vi.fn(),
  patchShoppingLine: vi.fn(), addManualShoppingLine: vi.fn(),
}));
const lists = vi.hoisted(() => ({ deleteShoppingPeriod: vi.fn(), renameShoppingPeriod: vi.fn() }));
vi.mock("@/lib/shopping-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping-client")>()), ...api }));
vi.mock("@/lib/shopping/list-client", () => lists);
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));

const today = localToday(), d = (n: number) => addDays(today, n);
const A = mkPeriod("pa", today, d(6), "Weekly shop", { revision: 3 }), B = mkPeriod("pb", d(-40), d(-34), "Party", { revision: 3 });
const soap = mkLine({ id: "s1", periodId: "pa", name: "Soap" });
let rows: ShoppingPeriod[];
const pending = (u = USER) => (JSON.parse(window.localStorage.getItem(`shopping-pending-deletes:${u}`) ?? "[]") as { id: string }[]).map((r) => r.id);
const keepPending = (revision: number, requestId: string, age: number) => window.localStorage.setItem(`shopping-pending-deletes:${USER}`,
  JSON.stringify([{ id: B.id, revision, requestId, at: Date.now() - age }]));
function Shop() {
  const [sheet, setSheet] = useState<ShopSheet | null>(null);
  return <><button onClick={() => setSheet("lists")}>More lists</button><ShoppingRoot sheet={sheet} onSheet={setSheet} /></>;
}
const title = () => rgn("Shopping list").querySelector("h2 + p")!.textContent;
const open = async () => { const v = render(<Shop />); await screen.findByRole("heading", { name: "Your list" }); return v; };
const openSheet = async () => { clickBtn("More lists"); return within(await screen.findByRole("dialog", { name: "Your lists" })); };
const openList = async (name: string) => tap((await openSheet()).getByRole("button", { name: new RegExp(`^${name}`) }));
const deleteList = async (name: string) => { await openSheet(); clickBtn(`Delete ${name}`); clickBtn("Delete list"); };
/** The past list answers late; the open one at once. */
const slowParty = () => {
  const party = held<{ period: ShoppingPeriod; lines: [] }>();
  api.getShoppingPeriod.mockImplementation((id: string) => id === B.id ? party.promise : Promise.resolve({ period: A, lines: [soap] }));
  return { answer: () => act(async () => { party.resolve({ period: B, lines: [] }); }), fail: () => act(async () => { party.reject(new Error("Late failed request")); }) };
};
const asked = (id: string) => waitFor(() => expect(api.getShoppingPeriod).toHaveBeenCalledWith(id));

beforeEach(() => {
  bindReady(USER); for (const m of [...Object.values(api), ...Object.values(lists)]) if (m !== api.listPantry) m.mockReset();
  rows = [A, B]; api.listShoppingPeriods.mockImplementation(async () => rows); lists.deleteShoppingPeriod.mockResolvedValue(undefined);
  api.getShoppingPeriod.mockImplementation(async (id: string) => ({ period: rows.find((r) => r.id === id) ?? null, lines: id === A.id ? [soap] : [] }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); unbindAccount(); });

describe("the sheet", () => {
  it("names the open list, opens another, starts a named one, renames, and asks before it deletes", async () => {
    const [onCreate, onRename, onDelete, onOpen, onClose] = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(), vi.fn(), vi.fn()];
    const saved = [mkPeriod("a", "2026-10-20", "2026-10-26", "Weekly shop"), mkPeriod("b", "2026-10-13", "2026-10-19")];
    render(<SavedListsSheet periods={saved} currentId="a" today="2026-10-19" onClose={onClose} onOpen={onOpen}
      onCreate={onCreate} onRename={onRename} onDelete={onDelete} />);
    expect(screen.getAllByRole("button", { current: true }).map((b) => b.textContent)).toEqual(["Weekly shop20–26 Oct"]);
    clickBtn(/^List for 13–19 Oct/); expect([onOpen.mock.calls, onClose.mock.calls.length]).toEqual([[["b"]], 1]);
    clickBtn("New list"); fill("Name (optional)", "  Party  "); clickBtn("Next week"); clickBtn("Start list");
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith("Party", { startDate: "2026-10-26", endDate: "2026-11-01" }));
    clickBtn("Rename Weekly shop"); fill("List name", "  "); clickBtn("Save");
    await waitFor(() => expect(onRename).toHaveBeenCalledWith("a", null));
    clickBtn("Delete List for 13–19 Oct");
    expect([txt("Meals you already planned stay on Today."), onDelete.mock.calls.length]).toEqual([expect.anything(), 0]);
    clickBtn("Delete list"); expect(onDelete).toHaveBeenCalledWith("b");
  });
});

describe("opening", () => {
  it("keeps the last list chosen when an older answer comes late", async () => {
    const party = slowParty(); await open(); await openList("Party"); await asked(B.id); await openList("Weekly shop");
    await party.fail(); expect([title(), qTxt("Late failed request")]).toEqual(["Weekly shop", null]);
  });
  it.each([["the switch", () => openList("Party")], ["the delete", () => deleteList("Weekly shop")]] as const)(
    "goes to the next list when a tick on the old one finishes during %s", async (_during, leave) => {
      const tick = held<ShoppingLine>(), party = slowParty(); api.patchShoppingLine.mockReturnValue(tick.promise);
      await open(); tap(chk("Soap, to buy")); await waitFor(() => expect(api.patchShoppingLine).toHaveBeenCalled());
      await leave(); await asked(B.id);
      await act(async () => { tick.resolve({ ...soap, checked: true, revision: 2 }); }); await party.answer();
      await waitFor(() => expect(title()).toBe("Party"));
    });
  it.each([true, false])("stays on the open list when the one being opened is deleted (tick in between: %s)", async (ticks) => {
    const tick = held<ShoppingLine>(), party = slowParty(); api.patchShoppingLine.mockReturnValue(tick.promise); await open();
    if (ticks) { tap(chk("Soap, to buy")); await waitFor(() => expect(api.patchShoppingLine).toHaveBeenCalled()); }
    await openList("Party"); await asked(B.id); await deleteList("Party");
    if (ticks) await act(async () => { tick.resolve({ ...soap, checked: true, revision: 2 }); });
    await party.answer(); await fTxt("Party deleted.");
    expect([title(), qTxt(/could not refresh|no longer available/)]).toEqual(["Weekly shop", null]);
  });
  it("does not go back to a list when an item typed there saves late", async () => {
    const save = held<ShoppingLine>(); api.addManualShoppingLine.mockReturnValue(save.promise); await open();
    fill("Add something else", "oat milk"); clickBtn("Add"); await waitFor(() => expect(api.addManualShoppingLine).toHaveBeenCalled());
    await openList("Party"); await waitFor(() => expect(title()).toBe("Party")); api.getShoppingPeriod.mockClear();
    await act(async () => { save.resolve(mkLine({ id: "m1", name: "oat milk", periodId: "pa" })); await new Promise((r) => setTimeout(r, 20)); });
    expect([title(), api.getShoppingPeriod.mock.calls, screen.queryAllByRole("checkbox")]).toEqual(["Party", [], []]);
  });
});

describe("starting and renaming", () => {
  it("starts one list however often it is tried, and opens it", async () => {
    const camp = mkPeriod("pc", today, d(6), "Camping"); await open(); await openSheet(); tap(await fBtn("New list")); fill("Name (optional)", "Camping");
    api.createShoppingPeriod.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementation(async () => { rows = [camp, ...rows]; return camp; });
    clickBtn("Start list"); await fTxt("That didn't save. Try again."); clickBtn("Start list"); await waitFor(() => expect(title()).toBe("Camping"));
    const [one, two, ...more] = api.createShoppingPeriod.mock.calls;
    expect([two[1] === one[1], more, one[0].title, one[0].startDate, one[0].people >= 1, one[0].mealCoverage.length > 0]).toEqual([true, [], "Camping", today, true, true]);
    expect(screen.queryByRole("dialog", { name: "Your lists" })).toBeNull();
  });
  it("renames with the newest revision, and loads the list again when another device changed it", async () => {
    await open(); lists.renameShoppingPeriod.mockResolvedValueOnce({ ...A, title: "Autumn", revision: 4 }).mockRejectedValueOnce(new ShoppingStaleRevision());
    await openSheet(); clickBtn("Rename Weekly shop"); fill("List name", "Autumn"); clickBtn("Save"); await waitFor(() => expect(title()).toBe("Autumn"));
    rows = [{ ...A, title: "Winter", revision: 5 }, B]; clickBtn("Rename Autumn"); fill("List name", "Spring"); clickBtn("Save");
    await within(dlg("Your lists")).findByText(/latest list loaded; retry the edit/); expect(title()).toBe("Winter");
    expect(lists.renameShoppingPeriod.mock.calls.map((c) => c.slice(0, 3))).toEqual([["pa", "Autumn", 3], ["pa", "Spring", 4]]);
  });
});

describe("deleting", () => {
  it("takes the list away at once, brings it back with Undo, and sends nothing then", async () => {
    await open(); await deleteList("Party"); expect(pending()).toEqual([B.id]); tap(await fBtn("Undo")); await waitFor(() => expect(pending()).toEqual([]));
    await openSheet(); await fBtn("Delete Party"); expect([title(), lists.deleteShoppingPeriod.mock.calls]).toEqual(["Weekly shop", []]);
  });
  it("sends the delete once the time for Undo is over, and once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open(); await deleteList("Weekly shop"); await waitFor(() => expect(title()).toBe("Party"));
    expect(lists.deleteShoppingPeriod).not.toHaveBeenCalled(); await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect([lists.deleteShoppingPeriod.mock.calls.map((c) => c.slice(0, 2)), pending()]).toEqual([[["pa", 3]], []]);
  });
  it("sends it when the page closes, and tries again later with the same request when that failed", async () => {
    lists.deleteShoppingPeriod.mockRejectedValueOnce(new TypeError("Failed to fetch")); const v = await open(); await deleteList("Party"); v.unmount();
    await waitFor(() => expect(lists.deleteShoppingPeriod).toHaveBeenCalledTimes(1)); expect(pending()).toEqual([B.id]);
    // A fresh page leaves a delete alone that another tab may still undo.
    keepPending(3, "req-1", 1_000); (await open()).unmount(); expect(lists.deleteShoppingPeriod).toHaveBeenCalledTimes(1);
    keepPending(3, "req-1", 60_000); lists.deleteShoppingPeriod.mockImplementation(async (id: string) => { rows = rows.filter((r) => r.id !== id); });
    await open(); await waitFor(() => expect(lists.deleteShoppingPeriod).toHaveBeenLastCalledWith(B.id, 3, "req-1", expect.anything()));
    await waitFor(() => expect(pending()).toEqual([])); await openSheet(); expect(qBtn("Delete Party")).toBeNull();
  });
  it("brings back a list that changed elsewhere, and says so", async () => {
    keepPending(2, "req-2", 60_000); lists.deleteShoppingPeriod.mockRejectedValueOnce(new ShoppingStaleRevision()); await open();
    await fTxt("A list was not deleted. It is back in your lists."); expect(pending()).toEqual([]); await openSheet(); expect(btn("Delete Party")).toBeTruthy();
  });
  it("never sends one account's delete from another account", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open(); await deleteList("Party");
    act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); }); await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect([lists.deleteShoppingPeriod.mock.calls, pending(USER), pending(OTHER_USER)]).toEqual([[], [B.id], []]);
  });
  it("starts empty when the only list is deleted", async () => {
    rows = [A]; await open(); await deleteList("Weekly shop"); await waitFor(() => expect(title()).toBe("This week"));
    expect([txt("Nothing here yet."), qTxt("Soap")]).toEqual([expect.anything(), null]);
  });
});
