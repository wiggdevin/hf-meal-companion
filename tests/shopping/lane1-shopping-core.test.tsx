// @vitest-environment jsdom
/**
 * Lane 1 stage 1: the Shopping root's list state (monthly count, fresh-list remount, one create,
 * stale refresh, sheet close on delete) and the view's budget states and basket reset.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingRoot from "@/components/ShoppingRoot";
import ShoppingView, { type ShoppingExtras } from "@/components/ShoppingView";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { identity } from "./fixture";

const mocks = vi.hoisted(() => ({
  Stale: class ShoppingStaleRevision extends Error {},
  Failed: class ShoppingRequestFailed extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
  listPeriods: vi.fn(), getPeriod: vi.fn(), listPantry: vi.fn(), createPeriod: vi.fn(),
  deletePeriod: vi.fn(), deleteLine: vi.fn(), addManual: vi.fn(), loadPriceBook: vi.fn(),
}));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: () => Promise.reject(new Error("offline")) }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: async () => ({ status: "unavailable" }) }));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: async () => [] }));
vi.mock("@/components/MyFoods.favorites", () => ({
  useFoodFavorites: () => ({ isStarred: () => false, toggle: async () => {}, error: null }) }));
vi.mock("@/components/shopping/BuildListSlot", () => ({ default: () => null }));
vi.mock("@/lib/shopping/price-book-client", () => ({
  loadPriceBook: mocks.loadPriceBook, loadOverrides: vi.fn(async () => new Map()),
  writeOverride: vi.fn(), saveQuote: vi.fn(), deleteQuote: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (original) => ({
  ...(await original<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: vi.fn(async () => []), importStores: vi.fn(async () => null) }));
vi.mock("@/lib/shopping/list-client", () => ({
  deleteShoppingPeriod: mocks.deletePeriod, renameShoppingPeriod: vi.fn(), setShoppingPeriodCurrency: vi.fn() }));
vi.mock("@/lib/shopping-client", () => ({
  listShoppingPeriods: mocks.listPeriods, getShoppingPeriod: mocks.getPeriod,
  createShoppingPeriod: mocks.createPeriod, listPantry: mocks.listPantry,
  previewShopping: vi.fn(), acceptShopping: vi.fn(), patchShoppingLine: vi.fn(), confirmPantryForLine: vi.fn(),
  addManualShoppingLine: mocks.addManual, deleteShoppingLine: mocks.deleteLine, patchShoppingPurchaseWindow: vi.fn(),
  removePantryItem: vi.fn(), reconfirmPantryItem: vi.fn(),
  ShoppingStaleRevision: mocks.Stale, ShoppingRequestFailed: mocks.Failed,
}));

const USER = "11111111-1111-4111-8111-111111111111";
const today = localToday();
const mk = (id: string, startDate: string, endDate: string, title: string | null): ShoppingPeriod => ({
  ...defaultShoppingDraft(startDate, "UTC"), endDate, id, userId: USER, revision: 2, planRevision: 1, title,
  updatedAt: `${startDate}T09:00:00Z` } as ShoppingPeriod);
const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p1", origin: "plan", name: "Eggs", identity: eggs, category: "core",
  needGrams: 400, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  unbindAccount();
  markAccountReady(bindAccount(USER));
  mocks.listPantry.mockResolvedValue([]);
  mocks.loadPriceBook.mockResolvedValue({ status: "ready", quotes: [] });
  mocks.deletePeriod.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

const switcherText = () => screen.getByRole("navigation", { name: "Saved lists" }).textContent ?? "";

it("counts a windowed month's plan item by its current purchase week in the switcher (h)", async () => {
  const month = mk("p1", addDays(today, -3), addDays(today, 27), "Month");
  const windows: ShoppingPurchaseWindow[] = [{ id: "w1", periodId: "p1", lineId: "l1",
    windowStartDate: addDays(today, -3), windowEndDate: addDays(today, 3), needGrams: 200,
    confirmedStockGrams: null, buyGrams: null, checked: true, note: null, revision: 1 }];
  mocks.listPeriods.mockResolvedValue([month]);
  mocks.getPeriod.mockResolvedValue({ period: month, lines: [line({ checked: false })], purchaseWindows: windows });
  render(<ShoppingRoot />);
  await waitFor(() => expect(switcherText()).toContain("1 item"));
  expect(switcherText()).toContain("1 in cart");
});

it("remounts the view when the only list, started in this view, is deleted (b)", async () => {
  mocks.listPeriods.mockResolvedValue([]);
  mocks.getPeriod.mockImplementation(async () => ({ period: null, lines: [] }));
  const fresh = mk("p9", today, addDays(today, 6), "Fresh");
  mocks.createPeriod.mockResolvedValue(fresh);
  mocks.getPeriod.mockImplementation(async (id: string) => ({ period: id === fresh.id ? fresh : null, lines: [] }));
  render(<ShoppingRoot />);
  fireEvent.click(await screen.findByRole("button", { name: "Start an empty list" }));
  await waitFor(() => expect(switcherText()).toContain("Fresh"));
  // A planner edit made in this view survives only until the view is remounted.
  fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
  fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-02" } });
  expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("2026-01-02");
  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
  fireEvent.click(screen.getByRole("button", { name: /Open your saved lists/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete Fresh" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete list" }));
  await waitFor(() => expect(switcherText()).toContain("New list"));
  fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
  fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
  expect((screen.getByLabelText("From") as HTMLInputElement).value).not.toBe("2026-01-02");
});

it("two quick adds with no list create one period (c)", async () => {
  mocks.listPeriods.mockResolvedValue([]);
  mocks.getPeriod.mockResolvedValue({ period: null, lines: [] });
  let release: (value: ShoppingPeriod) => void = () => undefined;
  const fresh = mk("p9", today, addDays(today, 6), "Fresh");
  mocks.createPeriod.mockImplementation(() => new Promise<ShoppingPeriod>((resolve) => { release = resolve; }));
  mocks.addManual.mockImplementation(async (_period: string, name: string) => line({ id: `m-${name}`, name,
    origin: "manual", identity: null, periodId: "p9" }));
  const { container } = render(<ShoppingRoot />);
  const input = await screen.findByLabelText("Add something else");
  const form = input.closest("form") as HTMLFormElement;
  fireEvent.change(input, { target: { value: "oat milk" } });
  fireEvent.submit(form);
  await waitFor(() => expect(mocks.createPeriod).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Start an empty list" }));
  await act(async () => { release(fresh); });
  await waitFor(() => expect(mocks.addManual).toHaveBeenCalled());
  expect(mocks.createPeriod).toHaveBeenCalledTimes(1);
  expect(container).toBeTruthy();
});

it("reuses an item's request id when its add is retried (c)", async () => {
  const list = mk("p1", today, addDays(today, 6), "Week");
  mocks.listPeriods.mockResolvedValue([list]);
  mocks.getPeriod.mockResolvedValue({ period: list, lines: [] });
  mocks.addManual.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockImplementation(async (_p: string, name: string) => line({ id: "m1", name, origin: "manual", identity: null }));
  render(<ShoppingRoot />);
  const input = await screen.findByLabelText("Add something else");
  fireEvent.change(input, { target: { value: "oat milk" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(1));
  await screen.findByText(/did not save/);
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(2));
  expect(mocks.addManual.mock.calls[1][2]).toBe(mocks.addManual.mock.calls[0][2]);
});

it("spends a failed add's id once a read shows it saved, so a later re-add is a new row (c)", async () => {
  const list = mk("p1", today, addDays(today, 6), "Week");
  mocks.listPeriods.mockResolvedValue([list]);
  const milk = line({ id: "m1", name: "oat milk", origin: "manual", identity: null });
  // The answer is lost on the way back, but the server saved the row: the refresh shows it.
  mocks.getPeriod.mockResolvedValueOnce({ period: list, lines: [] })
    .mockResolvedValue({ period: list, lines: [milk] });
  mocks.addManual.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(milk);
  render(<ShoppingRoot />);
  const input = await screen.findByLabelText("Add something else");
  fireEvent.change(input, { target: { value: "oat milk" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getAllByText("oat milk").length).toBeGreaterThan(0));
  // The row is deleted elsewhere; the next read no longer has it.
  mocks.getPeriod.mockResolvedValue({ period: list, lines: [] });
  await act(async () => { window.dispatchEvent(new CustomEvent("shopping-list-saved", { detail: { periodId: "p1" } })); });
  await waitFor(() => expect(screen.queryAllByText("oat milk")).toHaveLength(0));
  fireEvent.change(input, { target: { value: "oat milk" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(mocks.addManual).toHaveBeenCalledTimes(2));
  expect(mocks.addManual.mock.calls[1][2]).not.toBe(mocks.addManual.mock.calls[0][2]);
});

it("ignores the refresh after an add when another list was opened meanwhile (d)", async () => {
  const a = mk("pa", today, addDays(today, 6), "Alpha");
  const b = mk("pb", addDays(today, -40), addDays(today, -34), "Beta");
  mocks.listPeriods.mockResolvedValue([a, b]);
  let releaseAdd: () => void = () => undefined;
  mocks.addManual.mockImplementation((_p: string, name: string) => new Promise((resolve) => {
    releaseAdd = () => resolve(line({ id: "m1", name, origin: "manual", identity: null, periodId: "pa" })); }));
  mocks.getPeriod.mockImplementation(async (id: string) => ({ period: id === "pa" ? a : b, lines: [] }));
  render(<ShoppingRoot />);
  await waitFor(() => expect(switcherText()).toContain("Alpha"));
  const input = await screen.findByLabelText("Add something else");
  fireEvent.change(input, { target: { value: "oat milk" } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
  await waitFor(() => expect(mocks.addManual).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "Older list" }));
  await waitFor(() => expect(switcherText()).toContain("Beta"));
  mocks.getPeriod.mockClear();
  await act(async () => { releaseAdd(); });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocks.getPeriod).not.toHaveBeenCalledWith("pa");
  expect(switcherText()).toContain("Beta");
});

it("closes the lists sheet when a delete is confirmed so the Undo toast is reachable (l)", async () => {
  const a = mk("pa", today, addDays(today, 6), "Alpha");
  const b = mk("pb", addDays(today, -40), addDays(today, -34), "Beta");
  mocks.listPeriods.mockResolvedValue([a, b]);
  mocks.getPeriod.mockImplementation(async (id: string) => ({ period: id === "pa" ? a : b, lines: [] }));
  render(<ShoppingRoot />);
  await waitFor(() => expect(switcherText()).toContain("Alpha"));
  fireEvent.click(screen.getByRole("button", { name: /Open your saved lists/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete Beta" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete list" }));
  expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
  expect(screen.queryByText("Your lists")).toBeNull();
});

it("opens the list covering today when it is past the first page of lists (e)", async () => {
  const many = Array.from({ length: 52 }, (_, i) =>
    mk(`old-${i}`, addDays(today, -400 - i * 7), addDays(today, -394 - i * 7), `Old ${i}`));
  const covering = mk("now", addDays(today, -1), addDays(today, 5), "Covering");
  mocks.listPeriods.mockImplementation(async (start?: string) => start ? [covering] : many);
  mocks.getPeriod.mockImplementation(async (id: string) => ({ period: [covering, ...many].find((row) => row.id === id) ?? null, lines: [] }));
  render(<ShoppingRoot />);
  await waitFor(() => expect(switcherText()).toContain("Covering"));
});

it("keeps an open list outside the newest 52 across refreshes instead of blanking it", async () => {
  const many = Array.from({ length: 52 }, (_, i) =>
    mk(`old-${i}`, addDays(today, -400 - i * 7), addDays(today, -394 - i * 7), `Old ${i}`));
  const covering = mk("now", addDays(today, -1), addDays(today, 5), "Covering");
  const item = line({ id: "l-now", periodId: "now", name: "Oats" });
  mocks.listPeriods.mockImplementation(async (start?: string) => start ? [covering] : many);
  mocks.getPeriod.mockImplementation(async (id: string) => ({
    period: [covering, ...many].find((row) => row.id === id) ?? null,
    lines: id === "now" ? [item] : [],
  }));
  render(<ShoppingRoot />);
  await waitFor(() => expect(switcherText()).toContain("Covering"));
  expect(screen.getAllByText("Oats").length).toBeGreaterThan(0);

  // A subsequent refresh only gets the newest 52 from listShoppingPeriods(); selectedId must be
  // fetched directly via getShoppingPeriod and merged into periods rather than blanking the view.
  mocks.getPeriod.mockClear();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await waitFor(() => expect(mocks.getPeriod).toHaveBeenCalledWith("now"));
  expect(switcherText()).toContain("Covering");
  expect(screen.getAllByText("Oats").length).toBeGreaterThan(0);
});

// ShoppingView: budget states, basket reset, title sync.
const view = (period: ShoppingPeriod | null, extras: Partial<ShoppingExtras>, lines: ShoppingLine[] = []) => ({
  period, lines, initialDraft: defaultShoppingDraft(today, "UTC"),
  actions: { preview: vi.fn(), patchLine: vi.fn(), confirmPantry: vi.fn(), addItems: vi.fn(), removeLine: vi.fn(), refresh: vi.fn() },
  extras: { prices: { status: "ready", quotes: [] }, overrides: new Map(), readComplete: true, moveSection: vi.fn(),
    recordQuote: vi.fn(), removeQuote: vi.fn(), setCurrency: vi.fn(), stores: [], editStore: vi.fn(), ...extras } as ShoppingExtras,
});

it("says prices are loading, offers Retry when they failed, and says no list yet (j)", () => {
  const retry = vi.fn();
  const { rerender } = render(<ShoppingView {...view(null, { prices: { status: "loading", quotes: [] } })} />);
  expect(screen.getByText("Loading store prices…")).toBeTruthy();
  rerender(<ShoppingView {...view(null, { prices: { status: "failed", quotes: [] }, retryPrices: retry })} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledTimes(1);
  rerender(<ShoppingView {...view(null, {})} />);
  expect(screen.getByText(/No list yet/)).toBeTruthy();
});

it("retryPrices reads the price book again (j)", async () => {
  const { useShoppingExtras } = await import("@/components/shopping/useShoppingExtras");
  mocks.loadPriceBook.mockRejectedValueOnce(new Error("down"));
  const owner = { userId: USER, epoch: 1 };
  const { result } = renderHook(() => useShoppingExtras(owner));
  await waitFor(() => expect(result.current.prices.status).toBe("failed"));
  act(() => result.current.retryPrices());
  await waitFor(() => expect(result.current.prices.status).toBe("ready"));
});

it("keeps the basket when a rename moves the list revision but not its plan (g)", () => {
  const p = mk("p1", today, addDays(today, 6), "Week");
  const props = view(p, {}, [line()]);
  const { rerender } = render(<ShoppingView {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Details for Eggs" }));
  const use = () => screen.getByLabelText("Use in next plan") as HTMLInputElement;
  expect(use().checked).toBe(true);
  fireEvent.click(use());
  expect(use().checked).toBe(false);
  rerender(<ShoppingView {...props} period={{ ...p, revision: 3, title: "Renamed" }}
    initialDraft={{ ...props.initialDraft, title: "Renamed" }} />);
  expect(use().checked).toBe(false);
  rerender(<ShoppingView {...props} period={{ ...p, revision: 4, planRevision: 2, title: "Renamed" }}
    initialDraft={{ ...props.initialDraft, title: "Renamed" }} />);
  expect(use().checked).toBe(true);
});

it("clears bought items with N deletes and exactly one refresh (real removeLines)", async () => {
  const p = mk("p1", addDays(today, -1), addDays(today, 6), "Week");
  const lines = [line({ id: "l1", name: "Beans", origin: "manual", checked: true }), line({ id: "l2", name: "Rice", origin: "manual", checked: true })];
  mocks.listPeriods.mockResolvedValue([p]);
  mocks.getPeriod.mockResolvedValue({ period: p, lines, purchaseWindows: [] });
  mocks.deleteLine.mockResolvedValue(undefined);
  render(<ShoppingRoot />);
  fireEvent.click(await screen.findByRole("button", { name: /In cart/ }));
  const clear = await screen.findByRole("button", { name: /Clear 2 bought items/ });
  const before = mocks.getPeriod.mock.calls.length;
  fireEvent.click(clear);
  await waitFor(() => expect(mocks.deleteLine).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(mocks.getPeriod.mock.calls.length).toBe(before + 1));
});
