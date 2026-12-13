// @vitest-environment jsdom
/**
 * Two late answers on Shopping (JADOS replay A3-H4, 2026-12-13). A list read that began before a
 * currency or a name was saved never puts the old one back, and a line ticked in Shop mode while the
 * saved prices are still loading gets its price row when they arrive.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingRoot from "@/components/ShoppingRoot";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";

const mocks = vi.hoisted(() => ({
  Stale: class ShoppingStaleRevision extends Error {},
  Failed: class ShoppingRequestFailed extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
  listPeriods: vi.fn(), getPeriod: vi.fn(), patchLine: vi.fn(), loadPriceBook: vi.fn(),
  setCurrency: vi.fn(), rename: vi.fn(),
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
  deleteShoppingPeriod: vi.fn(), renameShoppingPeriod: mocks.rename, setShoppingPeriodCurrency: mocks.setCurrency }));
vi.mock("@/lib/shopping-client", () => ({
  listShoppingPeriods: mocks.listPeriods, getShoppingPeriod: mocks.getPeriod,
  createShoppingPeriod: vi.fn(), listPantry: vi.fn(async () => []),
  previewShopping: vi.fn(), acceptShopping: vi.fn(), patchShoppingLine: mocks.patchLine, confirmPantryForLine: vi.fn(),
  addManualShoppingLine: vi.fn(), deleteShoppingLine: vi.fn(), patchShoppingPurchaseWindow: vi.fn(),
  removePantryItem: vi.fn(), reconfirmPantryItem: vi.fn(),
  ShoppingStaleRevision: mocks.Stale, ShoppingRequestFailed: mocks.Failed,
}));

const USER = "11111111-1111-4111-8111-111111111111";
const today = new Date().toISOString().slice(0, 10);
const period = { ...defaultShoppingDraft(today, "UTC"), id: "p1", userId: USER, revision: 3, planRevision: 1,
  title: "Weekly shop", currency: null, updatedAt: `${today}T09:00:00Z` } as ShoppingPeriod;
const eggs: ShoppingLine = { id: "l1", periodId: "p1", origin: "manual", name: "Eggs", identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1 };
const ticked = { ...eggs, checked: true, revision: 2 };

function held<T>() {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, release: (value: T) => release(value) };
}

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  unbindAccount();
  markAccountReady(bindAccount(USER));
  mocks.listPeriods.mockResolvedValue([period]);
  mocks.getPeriod.mockResolvedValue({ period, lines: [eggs] });
  mocks.patchLine.mockResolvedValue(ticked);
  mocks.loadPriceBook.mockResolvedValue({ status: "ready", quotes: [] });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function openShopMode() {
  render(<ShoppingRoot />);
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  return screen.findByRole("dialog", { name: "Shop mode" });
}
const trip = () => within(screen.getByRole("dialog", { name: "Shop mode" }));
const tickEggs = () => fireEvent.click(trip().getByRole("checkbox", { name: "Eggs, to buy" }));

it("keeps the currency just saved when the read a tick started answers late", async () => {
  await openShopMode();
  const late = held<{ period: ShoppingPeriod; lines: ShoppingLine[] }>();
  const reads = mocks.getPeriod.mock.calls.length;
  mocks.getPeriod.mockReturnValue(late.promise);
  tickEggs();
  await waitFor(() => expect(mocks.getPeriod.mock.calls.length).toBe(reads + 1));
  mocks.setCurrency.mockResolvedValue({ ...period, currency: "USD", revision: 4 });
  fireEvent.change(screen.getByLabelText("Currency for this list"), { target: { value: "USD" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save currency" })); });
  expect(screen.getByLabelText("Price (USD)")).toBeTruthy();
  await act(async () => { late.release({ period, lines: [ticked] }); });
  expect(screen.getByLabelText("Price (USD)")).toBeTruthy();
  expect(screen.queryByLabelText("Currency for this list")).toBeNull();
});

it("takes a currency changed elsewhere after the one saved here", async () => {
  await openShopMode();
  tickEggs();
  mocks.setCurrency.mockResolvedValue({ ...period, currency: "USD", revision: 4 });
  fireEvent.change(screen.getByLabelText("Currency for this list"), { target: { value: "USD" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save currency" })); });
  const newer = { ...period, currency: "CAD", revision: 5 };
  mocks.listPeriods.mockResolvedValue([newer]);
  mocks.getPeriod.mockResolvedValue({ period: newer, lines: [ticked] });
  await act(async () => { fireEvent(window, new Event("focus")); fireEvent(document, new Event("visibilitychange")); });
  await waitFor(() => expect(screen.getByLabelText("Price (CAD)")).toBeTruthy());
});

it("opens the price row of a line ticked while the saved prices were still loading", async () => {
  const prices = held<{ status: "ready"; quotes: [] }>();
  mocks.loadPriceBook.mockReturnValue(prices.promise);
  mocks.getPeriod.mockResolvedValue({ period: { ...period, currency: "USD" }, lines: [eggs] });
  await openShopMode();
  mocks.getPeriod.mockResolvedValue({ period: { ...period, currency: "USD" }, lines: [ticked] });
  await act(async () => { tickEggs(); });
  expect(screen.queryByRole("group", { name: "Price for Eggs" })).toBeNull();
  await act(async () => { prices.release({ status: "ready", quotes: [] }); });
  expect(screen.getByRole("group", { name: "Price for Eggs" })).toBeTruthy();
});

it("opens no price row for a line unticked again before the prices arrived", async () => {
  const prices = held<{ status: "ready"; quotes: [] }>();
  mocks.loadPriceBook.mockReturnValue(prices.promise);
  await openShopMode();
  mocks.getPeriod.mockResolvedValue({ period, lines: [ticked] });
  await act(async () => { tickEggs(); });
  mocks.patchLine.mockResolvedValue({ ...eggs, revision: 3 });
  mocks.getPeriod.mockResolvedValue({ period, lines: [{ ...eggs, revision: 3 }] });
  fireEvent.click(trip().getByRole("button", { name: /· done/ }));
  await act(async () => { fireEvent.click(trip().getByRole("checkbox", { name: "Eggs, in cart" })); });
  await act(async () => { prices.release({ status: "ready", quotes: [] }); });
  expect(screen.queryByRole("group", { name: "Price for Eggs" })).toBeNull();
});
