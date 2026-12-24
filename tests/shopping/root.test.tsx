// @vitest-environment jsdom
/** ShoppingRoot integration tests: list lifecycle, Undo, preview/accept races, rule marks, F6/F7, budget & basket. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingRoot from "@/components/ShoppingRoot";
import ShoppingView, { type ShoppingExtras } from "@/components/ShoppingView";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { rebaseDraft } from "@/components/shopping/root-helpers";
import { localToday, shoppingDate } from "@/lib/shopping/labels";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { identity } from "./fixture";
import {
  bindReady, btn, chk, clickBtn, clickTab, dlg, fBtn, fill, fTxt, held, lbl, mkExtras, mkLine, mkPeriod,
  mkWindow, openPlan, OTHER_USER, qBtn, qLbl, qTxt, setVisible, tap, txt, USER, viewActions,
} from "./_s3_ui";

const mocks = vi.hoisted(() => ({
  Stale: class ShoppingStaleRevision extends Error {},
  Failed: class ShoppingRequestFailed extends Error { constructor(m: string, readonly status = 500) { super(m); } },
  listPeriods: vi.fn(), getPeriod: vi.fn(), listPantry: vi.fn(), preview: vi.fn(), accept: vi.fn(),
  createPeriod: vi.fn(), patchLine: vi.fn(), deletePeriod: vi.fn(), rename: vi.fn(), setCurrency: vi.fn(), setPriceMode: vi.fn(), setBudget: vi.fn(),
  deleteLine: vi.fn(), addManual: vi.fn(), reconfirm: vi.fn(), loadPriceBook: vi.fn(),
}));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: () => Promise.reject(new Error("offline")) }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: async () => ({ status: "unavailable" }) }));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: async () => [] }));
vi.mock("@/components/MyFoods.favorites", () => ({ useFoodFavorites: () => ({ isStarred: () => false, toggle: async () => {},
  error: null }) }));
vi.mock("@/components/shopping/BuildListSlot", () => ({ default: () => null }));
vi.mock("@/lib/shopping/price-book-client", () => ({
  loadPriceBook: mocks.loadPriceBook, loadOverrides: vi.fn(async () => new Map()),
  writeOverride: vi.fn(), saveQuote: vi.fn(), deleteQuote: vi.fn(),
}));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: vi.fn(async () => []), importStores: vi.fn(async () => null),
}));
vi.mock("@/lib/shopping/list-client", () => ({
  deleteShoppingPeriod: mocks.deletePeriod, renameShoppingPeriod: mocks.rename, setShoppingPeriodCurrency: mocks.setCurrency,
  setShoppingPeriodPriceMode: mocks.setPriceMode, setShoppingPeriodBudget: mocks.setBudget,
}));
vi.mock("@/lib/shopping-client", () => ({
  listShoppingPeriods: mocks.listPeriods, getShoppingPeriod: mocks.getPeriod, createShoppingPeriod: mocks.createPeriod,
  listPantry: mocks.listPantry, previewShopping: mocks.preview, acceptShopping: mocks.accept, patchShoppingLine: mocks.patchLine,
  confirmPantryForLine: vi.fn(), addManualShoppingLine: mocks.addManual, deleteShoppingLine: mocks.deleteLine,
  patchShoppingPurchaseWindow: vi.fn(), removePantryItem: vi.fn(), reconfirmPantryItem: mocks.reconfirm,
  ShoppingStaleRevision: mocks.Stale, ShoppingRequestFailed: mocks.Failed,
}));

const today = localToday();
const d = (n: number) => addDays(today, n);
const SEP = mkPeriod("22222222-2222-4222-8222-222222222222", "2026-09-27", "2026-10-03");
const OLD = mkPeriod("33333333-3333-4333-8333-333333333333", "2026-07-01", "2026-07-07");
const eggsId = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const blocked = { verdict: "blocked", reason: "Tahini has sesame, which your rules exclude." } as const;
const pKey = (u = USER) => `shopping-pending-deletes:${u}`;
const pending = (u = USER) => JSON.parse(window.localStorage.getItem(pKey(u)) ?? "[]");
const nav = () => screen.getByRole("navigation", { name: "Saved lists" }).textContent ?? "";
const openRoot = async () => { render(<ShoppingRoot />); return screen.findByRole("heading", { name: "Shopping" }); };
const closeSheet = () => tap(screen.getAllByRole("button", { name: "Close" })[0]);
const delSheet = async (name: string) => { clickBtn(/Open your saved lists/); tap(await fBtn(`Delete ${name}`)); clickBtn("Delete list");
};
const pvAccept = async () => { openPlan(); clickBtn("Preview changes"); tap(await fBtn("Accept plan and list")); };
const openShop = async () => { render(<ShoppingRoot />); tap(await fBtn("Shop"));
await screen.findByRole("dialog", { name: "Shop mode" }); };
const fromIs = (v: string) => waitFor(() => expect(lbl("From").value).toBe(v));
const setP = (p: ShoppingPeriod, lines: ShoppingLine[] = [], extra: Record<string, unknown> = {}) => {
  mocks.listPeriods.mockReset().mockResolvedValue([p]);
  mocks.getPeriod.mockReset().mockResolvedValue({ period: p, lines, ...extra });
};
const addQ = async (value: string) => {
  const input = await screen.findByLabelText("Add something else");
  fireEvent.change(input, { target: { value } }); fireEvent.submit(input.closest("form") as HTMLFormElement); return input;
};
const vp = (period: ShoppingPeriod | null, extras: Partial<ShoppingExtras>, lines: ShoppingLine[] = []) => ({
  period, lines, initialDraft: defaultShoppingDraft(today, "UTC"), actions: viewActions(), extras: mkExtras(extras),
});
beforeEach(() => {
  bindReady(USER);
  for (const m of Object.values(mocks)) if (typeof m === "function" && "mockReset" in m) (m as ReturnType<typeof vi.fn>).mockReset();
  mocks.listPeriods.mockResolvedValue([SEP]); mocks.getPeriod.mockResolvedValue({ period: SEP, lines: [] });
  mocks.listPantry.mockResolvedValue([]); mocks.createPeriod.mockResolvedValue(SEP);
  mocks.preview.mockResolvedValue({ previewId: "proof", period: SEP, choices: [], lines: [],
    informationalIssues: [], blockingIssues: [], unmetPins: [] });
  mocks.deletePeriod.mockResolvedValue(undefined); mocks.deleteLine.mockResolvedValue(undefined);
  mocks.loadPriceBook.mockResolvedValue({ status: "ready", quotes: [] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); unbindAccount(); });

describe("period lifecycle, preview/accept, stale lines, budget, and basket reset", () => {
  it("lists older periods, keeps latest selection on late error, saves blank lists, and stores device notes", async () => {
    mocks.listPeriods.mockResolvedValue([SEP, OLD]);
    mocks.getPeriod.mockImplementation(async (id: string) => ({ period: id === OLD.id ? OLD : SEP, lines: [] }));
    await openRoot(); expect(mocks.listPeriods).toHaveBeenCalledWith();
    clickBtn("Older list"); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith(OLD.id));
    openPlan(); await fromIs("2026-07-01"); expect(mocks.preview).not.toHaveBeenCalled(); cleanup();
    const late = held<{ period: ShoppingPeriod; lines: ShoppingLine[] }>();
    mocks.getPeriod.mockImplementation((id: string) => id === OLD.id ? late.promise : Promise.resolve({ period: SEP, lines: [] }));
    await openRoot(); clickBtn("Older list"); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith(OLD.id));
    clickBtn(/Open your saved lists/); tap(await fBtn(/^List for 27 Sept? – 3 Oct27/)); openPlan(); await fromIs("2026-09-27");
    await act(async () => { late.reject(new Error("Late failed request")); });
    expect([qTxt("Late failed request"), lbl("From").value]).toEqual([null, "2026-09-27"]); cleanup();
    mocks.listPeriods.mockResolvedValueOnce([]).mockResolvedValue([SEP]);
    await openRoot(); expect(txt(/No saved lists yet/)).toBeTruthy(); clickBtn("Start an empty list");
    await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith(SEP.id));
    expect([qTxt(/No saved lists yet/), await fTxt("Shopping list started.")]).toEqual([null, expect.anything()]); cleanup();
    mocks.listPeriods.mockResolvedValue([]); mocks.getPeriod.mockClear();
    mocks.createPeriod.mockRejectedValueOnce(new Error("Shopping is unavailable"));
    await openRoot(); clickBtn("Start an empty list");
    expect([await fTxt("Shopping is unavailable"), txt(/No saved lists yet/), mocks.getPeriod.mock.calls.length])
      .toEqual([expect.anything(), expect.anything(), 0]); cleanup();
    const save = held<ShoppingPeriod>(); mocks.createPeriod.mockReturnValueOnce(save.promise);
    await openRoot(); clickBtn("Start an empty list"); await waitFor(() => expect(mocks.createPeriod).toHaveBeenCalled());
    expect(btn("Starting list…").disabled).toBe(true); unbindAccount(); markAccountReady(bindAccount(OTHER_USER));
    expect((await fBtn("Start an empty list") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { save.resolve(SEP); }); expect(qTxt(/List saved/)).toBeNull(); cleanup();
    bindReady(USER); await openRoot(); openPlan();
    fill("Shopping area (optional)", "80202"); fill("Preferred stores (optional notes)", "My usual grocer");
    expect([window.localStorage.getItem(`shopping-location:${USER}`), window.localStorage.getItem(`shopping-stores:${USER}`),
      window.localStorage.getItem(`shopping-stores:${SEP.id}`)]).toEqual(["80202", "My usual grocer", null]);
  });
  it("starts list via quick add, handles accept refresh failures/account switch, and reloads stale lines", async () => {
    mocks.listPeriods.mockResolvedValueOnce([]).mockResolvedValue([SEP]);
    mocks.addManual.mockImplementation(async (periodId: string, name: string) => mkLine({ id: `manual-${name}`, periodId, name }));
    await openRoot(); fill("Add something else", "Soap, Rice"); clickBtn("Add");
    await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(2));
    expect([mocks.addManual.mock.calls.map((c) => [c[0], c[1]]), new Set(mocks.addManual.mock.calls.map((c) => c[2])).size])
      .toEqual([[[SEP.id, "Soap"], [SEP.id, "Rice"]], 2]);
    expect([await fTxt("2 items added."), qTxt(/No saved lists yet/)]).toEqual([expect.anything(), null]); cleanup();
    mocks.listPeriods.mockReset().mockResolvedValueOnce([SEP]).mockRejectedValueOnce(new Error("offline"));
    mocks.getPeriod.mockClear(); mocks.listPantry.mockClear(); mocks.accept.mockResolvedValue({ period: SEP, lines: [] });
    const updated = vi.fn(); window.addEventListener("recipe-plan-accepted", updated);
    await openRoot(); expect([mocks.listPeriods.mock.calls.length, mocks.getPeriod.mock.calls.length, mocks.listPantry.mock.calls.length])
      .toEqual([1, 1, 1]);
    await pvAccept(); await waitFor(() => expect(mocks.preview).toHaveBeenCalledOnce());
    expect(mocks.preview.mock.calls[0][0]).toMatchObject({ draft: expect.objectContaining({ effort: "standard",
      mealCoverage: ["dinner"] }), basket: [] });
    expect([await fTxt(/Plan accepted\. The latest shopping list could not refresh yet/), updated.mock.calls.length,
      qBtn("Accept plan and list")])
      .toEqual([expect.anything(), 1, null]);
    window.removeEventListener("recipe-plan-accepted", updated); cleanup();
    mocks.listPeriods.mockReset().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline")).mockResolvedValue([SEP]);
    mocks.getPeriod.mockClear(); await openRoot(); await pvAccept();
    const notice = await fTxt(/Plan accepted\. The latest shopping list could not refresh yet/);
    tap(within(notice.closest("[role=alert]") as HTMLElement).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith(SEP.id));
    expect(nav()).toContain(shoppingDate("2026-09-27")); cleanup();
    mocks.listPeriods.mockReset().mockResolvedValue([SEP]); mocks.getPeriod.mockClear();
    await openRoot(); openPlan(); clickBtn("Preview changes"); await fTxt("Review the list change");
    setVisible(); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledTimes(2));
    expect(txt("Review the list change")).toBeTruthy(); cleanup();
    const finish = held<{ period: ShoppingPeriod; lines: [] }>(); mocks.accept.mockReset().mockReturnValue(finish.promise);
    await openRoot(); await pvAccept(); await waitFor(() => expect(mocks.accept).toHaveBeenCalledOnce());
    unbindAccount(); mocks.listPeriods.mockResolvedValue([]); markAccountReady(bindAccount(OTHER_USER));
    expect(await fBtn("Start an empty list")).toBeTruthy(); await act(async () => { finish.resolve({ period: SEP, lines: [] }); });
    expect([qTxt(/List for/), qTxt(/Plan accepted/)]).toEqual([null, null]); cleanup();
    bindReady(USER); const stale = mkLine({ id: "line-1", periodId: SEP.id, name: "Soap" }); const latest = { ...stale, revision: 2 };
    mocks.listPeriods.mockReset().mockResolvedValue([SEP]);
    mocks.getPeriod.mockReset().mockResolvedValueOnce({ period: SEP, lines: [stale] })
      .mockResolvedValue({ period: SEP, lines: [latest] });
    mocks.patchLine.mockRejectedValueOnce(new mocks.Stale("stale")).mockResolvedValue(latest);
    render(<ShoppingRoot />); tap(await screen.findByRole("checkbox", { name: "Soap, to buy" }));
    expect([await fTxt(/latest list loaded; retry the edit/), mocks.getPeriod.mock.calls.length]).toEqual([expect.anything(), 2]);
    tap(chk("Soap, to buy"));
    await waitFor(() => expect(mocks.patchLine).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2 }), { checked: true }));
  });
  it("handles monthly count, last-list remount, create dedupe, request ids, stale refresh, and sheet close", async () => {
    const month = mkPeriod("p1", d(-3), d(27), "Month", { revision: 2 });
    const egg = mkLine({ periodId: "p1", origin: "plan", name: "Eggs", identity: eggsId, category: "core", needGrams: 400,
      purchaseConversionStatus: "known" });
    setP(month, [egg], { purchaseWindows: [mkWindow("w1", d(-3), d(3), { needGrams: 200, checked: true })] });
    render(<ShoppingRoot />); await waitFor(() => expect(nav()).toContain("1 item")); expect(nav()).toContain("1 in cart"); cleanup();
    const fresh = mkPeriod("p9", today, d(6), "Fresh", { revision: 2 });
    mocks.listPeriods.mockResolvedValue([]); mocks.createPeriod.mockResolvedValue(fresh);
    mocks.getPeriod.mockImplementation(async (id: string) => ({ period: id === fresh.id ? fresh : null, lines: [] }));
    render(<ShoppingRoot />); tap(await fBtn("Start an empty list")); await waitFor(() => expect(nav()).toContain("Fresh"));
    openPlan(); fill("From", "2026-01-02"); expect(lbl("From").value).toBe("2026-01-02");
    closeSheet(); await delSheet("Fresh"); await waitFor(() => expect(nav()).toContain("New list"));
    openPlan(); expect(lbl("From").value).not.toBe("2026-01-02"); cleanup();
    const def = held<ShoppingPeriod>(); mocks.listPeriods.mockReset().mockResolvedValue([]);
    mocks.getPeriod.mockReset().mockResolvedValue({ period: null, lines: [] });
    mocks.createPeriod.mockReset().mockReturnValue(def.promise);
    mocks.addManual.mockImplementation(async (_p: string, name: string) => mkLine({ id: `m-${name}`, name, periodId: "p9" }));
    render(<ShoppingRoot />); await addQ("oat milk"); await waitFor(() => expect(mocks.createPeriod).toHaveBeenCalledTimes(1));
    clickBtn("Start an empty list"); await act(async () => { def.resolve(fresh); });
    await waitFor(() => expect(mocks.addManual).toHaveBeenCalled()); expect(mocks.createPeriod).toHaveBeenCalledTimes(1); cleanup();
    const week = mkPeriod("p1", today, d(6), "Week", { revision: 2 }); const milk = mkLine({ id: "m1", name: "oat milk" });
    setP(week); mocks.addManual.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(milk);
    render(<ShoppingRoot />); const i1 = await addQ("oat milk"); await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(1));
    await fTxt(/did not save/); fireEvent.submit(i1.closest("form") as HTMLFormElement);
    await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(2));
    expect(mocks.addManual.mock.calls[1][2]).toBe(mocks.addManual.mock.calls[0][2]); cleanup();
    mocks.addManual.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(milk);
    mocks.getPeriod.mockReset().mockResolvedValueOnce({ period: week, lines: [] }).mockResolvedValue({ period: week, lines: [milk] });
    render(<ShoppingRoot />); const i2 = await addQ("oat milk"); await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getAllByText("oat milk").length).toBeGreaterThan(0));
    mocks.getPeriod.mockResolvedValue({ period: week, lines: [] });
    await act(async () => { window.dispatchEvent(new CustomEvent("shopping-list-saved", { detail: { periodId: "p1" } })); });
    await waitFor(() => expect(screen.queryAllByText("oat milk")).toHaveLength(0));
    fireEvent.change(i2, { target: { value: "oat milk" } }); fireEvent.submit(i2.closest("form") as HTMLFormElement);
    await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(2));
    expect(mocks.addManual.mock.calls[1][2]).not.toBe(mocks.addManual.mock.calls[0][2]); cleanup();
    const a = mkPeriod("pa", today, d(6), "Alpha", { revision: 2 }); const b = mkPeriod("pb", d(-40), d(-34), "Beta", { revision: 2 });
    const addWait = held<ShoppingLine>(); mocks.listPeriods.mockResolvedValue([a, b]);
    mocks.addManual.mockReset().mockReturnValue(addWait.promise);
    mocks.getPeriod.mockReset().mockImplementation(async (id: string) => ({ period: id === "pa" ? a : b, lines: [] }));
    render(<ShoppingRoot />); await waitFor(() => expect(nav()).toContain("Alpha")); await addQ("oat milk");
    await waitFor(() => expect(mocks.addManual).toHaveBeenCalled()); clickBtn("Older list");
    await waitFor(() => expect(nav()).toContain("Beta")); mocks.getPeriod.mockClear();
    await act(async () => { addWait.resolve(mkLine({ id: "m1", name: "oat milk", periodId: "pa" })); });
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.getPeriod).not.toHaveBeenCalledWith("pa"); expect(nav()).toContain("Beta");
    await delSheet("Beta"); expect([await fBtn("Undo"), qTxt("Your lists")]).toEqual([expect.anything(), null]);
  });
  it.each([["the switch", async () => clickBtn("Older list")], ["the delete", () => delSheet("Alpha")]] as const)(
    "opens the next list when a tick on the old one finishes during %s", async (_during, leave) => {
      const a = mkPeriod("pa", today, d(6), "Alpha", { revision: 2 }); const b = mkPeriod("pb", d(-40), d(-34), "Beta", { revision: 2 });
      const soap = mkLine({ id: "s1", periodId: "pa", name: "Soap" });
      const tick = held<ShoppingLine>(), beta = held<{ period: ShoppingPeriod; lines: [] }>();
      mocks.listPeriods.mockResolvedValue([a, b]); mocks.patchLine.mockReturnValue(tick.promise);
      mocks.getPeriod.mockImplementation((id: string) => id === "pb" ? beta.promise : Promise.resolve({ period: a, lines: [soap] }));
      render(<ShoppingRoot />); tap(await screen.findByRole("checkbox", { name: "Soap, to buy" }));
      await waitFor(() => expect(mocks.patchLine).toHaveBeenCalled());
      await leave(); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith("pb"));
      await act(async () => { tick.resolve({ ...soap, checked: true, revision: 2 }); });
      await act(async () => { beta.resolve({ period: b, lines: [] }); });
      await waitFor(() => expect(nav()).toContain("Beta"));
    });
  it.each([true, false])("stays on the open list when the list being opened is deleted (tick in between: %s)", async (ticks) => {
    const a = mkPeriod("pa", today, d(6), "Alpha", { revision: 2 }); const b = mkPeriod("pb", d(-40), d(-34), "Beta", { revision: 2 });
    const soap = mkLine({ id: "s1", periodId: "pa", name: "Soap" });
    const tick = held<ShoppingLine>(), beta = held<{ period: ShoppingPeriod; lines: [] }>();
    mocks.listPeriods.mockResolvedValue([a, b]); mocks.patchLine.mockReturnValue(tick.promise);
    mocks.getPeriod.mockImplementation((id: string) => id === "pb" ? beta.promise : Promise.resolve({ period: a, lines: [soap] }));
    render(<ShoppingRoot />); const box = await screen.findByRole("checkbox", { name: "Soap, to buy" });
    if (ticks) { tap(box); await waitFor(() => expect(mocks.patchLine).toHaveBeenCalled()); }
    clickBtn("Older list"); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith("pb"));
    await delSheet("Beta");
    await act(async () => { if (ticks) tick.resolve({ ...soap, checked: true, revision: 2 }); beta.resolve({ period: b, lines: [] }); });
    await fTxt("Beta deleted."); expect([nav().includes("Alpha"), nav().includes("Beta")]).toEqual([true, false]);
    expect(qTxt(/could not refresh|no longer available/)).toBeNull();
  });
  it("retains list beyond 52, checks budget states/retryPrices/basket reset, and batch-clears bought", async () => {
    const many = Array.from({ length: 52 }, (_, i) => mkPeriod(`old-${i}`, d(-400 - i * 7), d(-394 - i * 7), `Old ${i}`,
      { revision: 2 }));
    const cov = mkPeriod("now", d(-1), d(5), "Covering", { revision: 2 });
    const oats = mkLine({ id: "l-now", periodId: "now", name: "Oats", origin: "plan", identity: eggsId, category: "core",
      needGrams: 400 });
    mocks.listPeriods.mockImplementation(async (s?: string) => s ? [cov] : many);
    mocks.getPeriod.mockImplementation(async (id: string) => ({ period: [cov, ...many].find((r) => r.id === id) ?? null,
      lines: id === "now" ? [oats] : [] }));
    render(<ShoppingRoot />); await waitFor(() => expect(nav()).toContain("Covering"));
    expect(screen.getAllByText("Oats").length).toBeGreaterThan(0); mocks.getPeriod.mockClear();
    await act(async () => { setVisible(); }); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith("now"));
    expect([nav().includes("Covering"), screen.getAllByText("Oats").length > 0]).toEqual([true, true]); cleanup();
    const retry = vi.fn(); const vs = render(<ShoppingView {...vp(null, { prices: { status: "loading", quotes: [] } })} />);
    expect(txt("Loading store prices…")).toBeTruthy();
    vs.rerender(<ShoppingView {...vp(null, { prices: { status: "failed", quotes: [] }, retryPrices: retry })} />);
    clickBtn("Retry"); expect(retry).toHaveBeenCalledTimes(1);
    vs.rerender(<ShoppingView {...vp(null, {})} />); expect(txt(/No list yet/)).toBeTruthy(); vs.unmount();
    const { useShoppingExtras } = await import("@/components/shopping/useShoppingExtras");
    mocks.loadPriceBook.mockRejectedValueOnce(new Error("down"));
    const hk = renderHook(() => useShoppingExtras({ userId: USER, epoch: 1 }));
    await waitFor(() => expect(hookSt(hk)).toBe("failed"));
    act(() => hk.result.current.retryPrices()); await waitFor(() => expect(hookSt(hk)).toBe("ready")); hk.unmount();
    const base = vp(cov, {}, [mkLine({ periodId: "p1", origin: "plan", name: "Eggs", identity: eggsId, category: "core",
      needGrams: 400 })]);
    const bv = render(<ShoppingView {...base} />); clickBtn("Details for Eggs"); expect(lbl("Use in next plan").checked).toBe(true);
    tap(lbl("Use in next plan")); expect(lbl("Use in next plan").checked).toBe(false);
    bv.rerender(<ShoppingView {...base} period={{ ...cov, revision: 3, title: "Renamed" }} initialDraft={{ ...base.initialDraft,
      title: "Renamed" }} />);
    expect(lbl("Use in next plan").checked).toBe(false);
    bv.rerender(<ShoppingView {...base} period={{ ...cov, revision: 4, planRevision: 2,
      title: "Renamed" }} initialDraft={{ ...base.initialDraft, title: "Renamed" }} />);
    expect(lbl("Use in next plan").checked).toBe(true); bv.unmount();
    setP(cov, [mkLine({ id: "l1", periodId: "now", name: "Beans", checked: true }), mkLine({ id: "l2", periodId: "now", name: "Rice",
      checked: true })], { purchaseWindows: [] });
    render(<ShoppingRoot />); tap(await fBtn(/In cart/)); const clear = await fBtn(/Clear 2 bought items/);
    const before = mocks.getPeriod.mock.calls.length; tap(clear);
    await waitFor(() => expect(mocks.deleteLine).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.getPeriod.mock.calls.length).toBe(before + 1));
  });
});

it("previews with the price mode just saved on the list, not the one the list opened with", async () => {
  const listed = mkPeriod(SEP.id, d(0), d(6), null, { priceMode: "balanced", currency: "USD" });
  setP(listed, [mkLine({ periodId: SEP.id, name: "Rice" })]);
  mocks.setPriceMode.mockResolvedValue({ ...listed, priceMode: "save_money", revision: 2 });
  await openRoot(); clickTab("Stores");
  tap(await fBtn("Save money"));
  await waitFor(() => expect(mocks.setPriceMode).toHaveBeenCalledWith(SEP.id, "save_money", 1, expect.any(String)));
  openPlan(); clickBtn("Preview changes");
  await waitFor(() => expect(mocks.preview).toHaveBeenCalledOnce());
  const [input, period] = mocks.preview.mock.calls[0];
  expect([input.draft.priceMode, period.priceMode, period.revision]).toEqual(["save_money", "save_money", 2]);
});
const hookSt = (hk: { result: { current: { prices: { status: string } } } }) => hk.result.current.prices.status;

describe("saved list delete durability, Undo, timezone draft, create retry, late answers, F6/F7, and rule marks", () => {
  const A = mkPeriod("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", today, d(6), "Weekly shop", { revision: 3 });
  const B = mkPeriod("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "2026-07-01", "2026-07-07", "Party", { revision: 3 });
  const pend = (rev: number, req: string, age: number) =>
    window.localStorage.setItem(pKey(), JSON.stringify([{ id: B.id, revision: rev, requestId: req, at: Date.now() - age }]));
  let rows: ShoppingPeriod[];
  beforeEach(() => {
    rows = [A, B]; mocks.listPeriods.mockImplementation(async () => rows);
    mocks.getPeriod.mockImplementation(async (id: string) => ({ period: rows.find((r) => r.id === id) ?? null, lines: [] }));
  });
  it("flushes old delete, spares Undo window, retains failed, drops stale, restores on Undo, isolates switch, retries create",
    async () => {
    pend(3, "req-1", 60_000); mocks.deletePeriod.mockImplementation(async (id: string) => { rows = rows.filter((r) => r.id !== id); });
    render(<ShoppingRoot />); await waitFor(() => expect(mocks.deletePeriod).toHaveBeenCalledWith(B.id, 3, "req-1", expect.anything()));
    await waitFor(() => expect(pending()).toEqual([])); clickBtn(/Open your saved lists/); expect(qBtn("Delete Party")).toBeNull();
    cleanup();
    rows = [A, B]; mocks.deletePeriod.mockClear(); pend(3, "req-1", 1_000);
    render(<ShoppingRoot />); await screen.findByRole("navigation", { name: "Saved lists" });
    expect([mocks.deletePeriod.mock.calls.length, pending().map((r: { id: string }) => r.id)]).toEqual([0, [B.id]]); cleanup();
    window.localStorage.clear(); mocks.deletePeriod.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const v = render(<ShoppingRoot />); await screen.findByRole("navigation", { name: "Saved lists" });
    await delSheet("Party"); expect(pending().map((r: { id: string }) => r.id)).toEqual([B.id]); v.unmount();
    await waitFor(() => expect(mocks.deletePeriod).toHaveBeenCalledTimes(1));
    expect(pending().map((r: { id: string }) => r.id)).toEqual([B.id]);
    mocks.deletePeriod.mockRejectedValueOnce(new mocks.Stale("changed")); pend(2, "req-2", 60_000);
    render(<ShoppingRoot />);
    expect([await fTxt("A list was not deleted. It is back in your lists."), pending()]).toEqual([expect.anything(), []]); cleanup();
    mocks.deletePeriod.mockReset().mockResolvedValue(undefined); mocks.getPeriod.mockClear();
    render(<ShoppingRoot />); await waitFor(() => expect(nav()).toContain("Weekly shop"));
    await delSheet("Party"); tap(await fBtn("Undo")); await waitFor(() => expect(pending()).toEqual([]));
    expect([nav().includes("Weekly shop"), mocks.deletePeriod.mock.calls.length]).toEqual([true, 0]);
    expect(mocks.getPeriod).not.toHaveBeenCalledWith(B.id); cleanup();
    vi.useFakeTimers({ shouldAdvanceTime: true }); render(<ShoppingRoot />);
    await screen.findByRole("navigation", { name: "Saved lists" });
    await delSheet("Party"); act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); });
    await act(async () => { vi.advanceTimersByTime(7_000); });
    expect([mocks.deletePeriod.mock.calls.length, pending(USER).map((r: { id: string }) => r.id)]).toEqual([0, [B.id]]);
    cleanup(); vi.useRealTimers(); bindReady(USER);
    mocks.createPeriod.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(A);
    render(<ShoppingRoot />); await screen.findByRole("navigation", { name: "Saved lists" });
    clickBtn(/Open your saved lists/); tap(await fBtn("New list")); fill("Name (optional)", "Camping");
    clickBtn("Start list"); await fTxt("Failed to fetch"); clickBtn("Start list");
    await waitFor(() => expect(mocks.createPeriod).toHaveBeenCalledTimes(2));
    const [f1, f2] = mocks.createPeriod.mock.calls;
    expect([f2[1] === f1[1], f1[0].title, f1[0].people >= 1, f1[0].mealCoverage.length > 0]).toEqual([true, "Camping", true, true]);
  });
  it("counts an item that is already gone as removed, and reloads when one is ticked", async () => {
    const mk = (id: string, name: string) => mkLine({ id, periodId: SEP.id, name });
    let onServer = [mk("s1", "Soap"), mk("s2", "Foil"), mk("s3", "Bags")];
    mocks.getPeriod.mockImplementation(async () => ({ period: SEP, lines: onServer }));
    render(<ShoppingRoot />); await fBtn("Remove Soap");
    // The first delete reaches the server and its answer is lost, so the second one finds nothing.
    mocks.deleteLine.mockImplementationOnce(async () => { onServer = onServer.slice(1); throw new Error("offline"); })
      .mockRejectedValue(new mocks.Failed("Not found.", 404));
    clickBtn("Remove Soap"); await fTxt("Soap was not removed. Try again."); clickBtn("Remove Soap");
    await waitFor(() => expect([qBtn("Remove Soap"), qTxt(/was not removed/)]).toEqual([null, null])); expect(btn("Remove Foil")).toBeTruthy();
    onServer = onServer.slice(1); mocks.patchLine.mockRejectedValue(new mocks.Failed("Not found.", 404)); tap(chk("Foil, to buy"));
    await waitFor(() => expect(qBtn("Remove Foil")).toBeNull());
    // An account without Shopping also answers 404: nothing was removed.
    mocks.deleteLine.mockRejectedValue(new mocks.Failed(SHOPPING_COMING_SOON, 404));
    clickBtn("Remove Bags"); await fTxt("Bags was not removed. Try again."); expect(btn("Remove Bags")).toBeTruthy();
  });
  it.each([{ timezone: "America/Los_Angeles", startDate: "2026-11-14" }, { timezone: "Asia/Tokyo", startDate: "2026-11-15" }])(
    "deleting only list starts fresh draft on local date ($timezone)", async ({ timezone, startDate }) => {
      vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-15T00:30:00Z"));
      vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
        .mockReturnValue({ ...Intl.DateTimeFormat().resolvedOptions(), timeZone: timezone });
      rows = [B]; render(<ShoppingRoot />); await screen.findByRole("navigation", { name: "Saved lists" });
      openPlan(); await fromIs("2026-07-01"); closeSheet(); rows = []; await delSheet("Party");
      await waitFor(() => expect(nav()).toContain("New list")); openPlan(); await fromIs(startDate);
    },
  );
  it("plans with settings changed on another device, and keeps the ones typed here", async () => {
    const elsewhere = { ...SEP, revision: SEP.revision + 1, startDate: "2026-09-28", people: 4, budgetAmount: 150, currency: "USD", priceMode: "save_money" as const };
    const plan = async (type: () => void) => {
      setP(SEP); mocks.preview.mockClear(); await openRoot(); await waitFor(() => expect(nav()).toMatch(/27 Sep/)); openPlan(); type();
      setP(elsewhere); await act(async () => { setVisible(); }); await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalled());
      clickBtn("Preview changes"); await waitFor(() => expect(mocks.preview).toHaveBeenCalled()); cleanup();
      const [{ draft }, period] = mocks.preview.mock.calls[0];
      return [draft.people, draft.budgetAmount, draft.currency, draft.priceMode, draft.startDate, draft.endDate, period.revision];
    };
    expect(await plan(() => {})).toEqual([4, 150, "USD", "save_money", "2026-09-28", "2026-10-03", elsewhere.revision]);
    // Both dates stay together when one of them was changed here.
    expect(await plan(() => { fill("People", "3"); clickBtn("Month"); })).toEqual([3, 150, "USD", "save_money", "2026-09-27", "2026-10-26", elsewhere.revision]);
  });
  it("keeps a typed budget when another setting is saved, and reads diners in any order", async () => {
    setP(SEP); mocks.rename.mockResolvedValue({ ...SEP, title: "Autumn", revision: SEP.revision + 1 });
    await openRoot(); await waitFor(() => expect(nav()).toMatch(/27 Sep/)); openPlan(); fill("Budget (optional)", "80");
    clickBtn(/Open your saved lists/); tap(await fBtn(/^Rename /)); fill("List name", "Autumn"); clickBtn("Save");
    await waitFor(() => expect(mocks.rename).toHaveBeenCalled()); closeSheet(); openPlan();
    clickBtn("Preview changes"); await waitFor(() => expect(mocks.preview).toHaveBeenCalled());
    expect(mocks.preview.mock.calls[0][0].draft).toMatchObject({ budgetAmount: 80, title: "Autumn" });
    // A budget saved for the list replaces the typed one, also when the list already had that value.
    cleanup(); const hundred = { ...SEP, budgetAmount: 100, currency: "USD" }; setP(hundred);
    mocks.setBudget.mockResolvedValue({ ...hundred, revision: SEP.revision + 1 }); mocks.preview.mockClear();
    await openRoot(); await waitFor(() => expect(nav()).toMatch(/27 Sep/)); openPlan(); fill("Budget (optional)", "80");
    clickTab("List"); tap(await fBtn("Budget details")); tap(await fBtn("Save"));
    await waitFor(() => expect(mocks.setBudget).toHaveBeenCalled()); closeSheet(); openPlan();
    clickBtn("Preview changes"); await waitFor(() => expect(mocks.preview).toHaveBeenCalled());
    expect([mocks.setBudget.mock.calls[0][1], mocks.preview.mock.calls[0][0].draft.budgetAmount]).toEqual([100, 100]);
    const draft = (mealPeople: Record<string, number>) => ({ ...defaultShoppingDraft(today, "UTC"), mealPeople });
    const next = draft({ lunch: 5, breakfast: 5 });
    expect(rebaseDraft(draft({ breakfast: 2, lunch: 2 }), draft({ lunch: 2, breakfast: 2 }), next)).toEqual(next);
  });
  it("handles late currency/prices, F6/F7 pantry reconfirm, and rule marks on edit/refresh", async () => {
    const trip = () => within(dlg("Shop mode")); const tickEggs = () => tap(trip().getByRole("checkbox", { name: "Eggs, to buy" }));
    const p = mkPeriod("p1", today, d(6), "Weekly shop", { revision: 3, currency: null });
    const eggs = mkLine({ periodId: "p1", name: "Eggs" }); const ticked = { ...eggs, checked: true, revision: 2 };
    setP(p, [eggs]); mocks.patchLine.mockResolvedValue(ticked); await openShop();
    const late = held<{ period: ShoppingPeriod; lines: ShoppingLine[] }>(); const reads = mocks.getPeriod.mock.calls.length;
    mocks.getPeriod.mockReturnValue(late.promise); tickEggs();
    await waitFor(() => expect(mocks.getPeriod.mock.calls.length).toBe(reads + 1));
    mocks.setCurrency.mockResolvedValue({ ...p, currency: "USD", revision: 4 });
    fill("Currency for this list", "USD"); await act(async () => { clickBtn("Save currency"); });
    expect(lbl("Price (USD)")).toBeTruthy(); await act(async () => { late.resolve({ period: p, lines: [ticked] }); });
    expect([Boolean(lbl("Price (USD)")), qLbl("Currency for this list")]).toEqual([true, null]);
    const newer = { ...p, currency: "CAD", revision: 5 }; setP(newer, [ticked]);
    await act(async () => { fireEvent(window, new Event("focus")); setVisible(); });
    await waitFor(() => expect(lbl("Price (CAD)")).toBeTruthy()); cleanup();
    const p1 = held<{ status: "ready"; quotes: [] }>(); mocks.loadPriceBook.mockReturnValueOnce(p1.promise);
    setP({ ...p, currency: "USD" }, [eggs]); await openShop();
    mocks.getPeriod.mockResolvedValue({ period: { ...p, currency: "USD" }, lines: [ticked] });
    await act(async () => { tickEggs(); }); expect(screen.queryByRole("group", { name: "Price for Eggs" })).toBeNull();
    await act(async () => { p1.resolve({ status: "ready", quotes: [] }); });
    expect(screen.getByRole("group", { name: "Price for Eggs" })).toBeTruthy(); cleanup();
    const p2 = held<{ status: "ready"; quotes: [] }>(); mocks.loadPriceBook.mockReturnValueOnce(p2.promise); setP(p, [eggs]);
    await openShop();
    mocks.getPeriod.mockResolvedValue({ period: p, lines: [ticked] }); await act(async () => { tickEggs(); });
    mocks.patchLine.mockResolvedValue({ ...eggs, revision: 3 });
    mocks.getPeriod.mockResolvedValue({ period: p, lines: [{ ...eggs, revision: 3 }] });
    tap(trip().getByRole("button", { name: /· done/ }));
    await act(async () => { tap(trip().getByRole("checkbox", { name: "Eggs, in cart" })); });
    await act(async () => { p2.resolve({ status: "ready", quotes: [] }); });
    expect(screen.queryByRole("group", { name: "Price for Eggs" })).toBeNull(); cleanup();
    const stock = (over = {}) => ({ id: "pantry-1", userId: USER, name: "Rice", identity: identity("rice"), confirmedGrams: 500,
      confirmedAt: new Date(Date.now() - 12 * 86_400_000).toISOString(), revision: 1, source: "manual" as const, ...over });
    const fresh = stock({ revision: 2, confirmedAt: new Date().toISOString() });
    mocks.listPeriods.mockImplementation(async () => rows);
    mocks.getPeriod.mockImplementation(async (id: string) => ({ period: rows.find((r) => r.id === id) ?? null, lines: [] }));
    mocks.listPantry.mockResolvedValueOnce([stock()]).mockResolvedValue([fresh]); mocks.reconfirm.mockResolvedValue(fresh);
    await openRoot(); openPlan(); clickBtn("Preview changes"); await fBtn("Accept plan and list");
    closeSheet(); clickTab("Pantry"); clickBtn("Yes, I still have Rice");
    await waitFor(() => expect(mocks.reconfirm).toHaveBeenCalledOnce());
    await waitFor(() => expect(qBtn("Yes, I still have Rice")).toBeNull());
    openPlan(); expect(qBtn("Accept plan and list")).toBeNull(); cleanup();
    const lateP = held<ReturnType<typeof stock>[]>(); let pReads = 0;
    mocks.listPantry.mockReset()
      .mockImplementation(() => (pReads += 1) === 1 ? Promise.resolve([stock()]) : pReads === 2 ? lateP.promise : Promise.resolve([fresh]));
    await openRoot(); setVisible(); await waitFor(() => expect(pReads).toBe(2)); clickTab("Pantry"); clickBtn("Yes, I still have Rice");
    await waitFor(() => expect(mocks.reconfirm).toHaveBeenCalledTimes(2));
    await act(async () => { lateP.resolve([stock()]); await new Promise((r) => setTimeout(r, 20)); });
    expect(qBtn("Yes, I still have Rice")).toBeNull(); cleanup();
    let f7 = 0; mocks.listPantry.mockReset().mockImplementation(async () => (f7 += 1) === 1 ? [stock()] : [fresh]);
    mocks.reconfirm.mockRejectedValueOnce(new mocks.Stale("stale"));
    await openRoot(); clickTab("Pantry"); clickBtn("Yes, I still have Rice");
    expect(await fTxt(/Shopping changed elsewhere/)).toBeTruthy(); cleanup();
    const plain = mkLine({ periodId: SEP.id, name: "Tahini", ruleMark: null }); mocks.listPantry.mockReset().mockResolvedValue([]);
    mocks.listPeriods.mockResolvedValue([SEP]);
    mocks.getPeriod.mockResolvedValueOnce({ period: SEP, lines: [plain] }).mockRejectedValue(new Error("Shopping could not refresh."));
    mocks.patchLine.mockResolvedValueOnce({ ...plain, checked: true, revision: 2, ruleMark: blocked });
    render(<ShoppingRoot />); const row = await screen.findByRole("checkbox", { name: "Tahini, to buy" });
    expect(within(row).queryByText("Off your rules")).toBeNull(); tap(row);
    await waitFor(() => expect(txt("Off your rules")).toBeTruthy()); expect(txt("Tahini")).toBeTruthy(); cleanup();
    mocks.getPeriod.mockReset().mockResolvedValueOnce({ period: SEP, lines: [plain] })
      .mockResolvedValue({ period: SEP, lines: [{ ...plain, ruleMark: blocked }] });
    render(<ShoppingRoot />); await screen.findByRole("checkbox", { name: "Tahini, to buy" });
    openPlan(); clickBtn("Preview changes"); await fTxt("Review the list change"); setVisible();
    await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(qTxt("Review the list change")).toBeNull());
    closeSheet(); clickTab("List"); expect(chk(/^Tahini, to buy\. Off your rules/)).toBeTruthy();
  });
});
