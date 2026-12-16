// @vitest-environment jsdom
/**
 * Phase 20 1b review findings on the Shopping root: F6 (a pantry reconfirm leaves an invalid preview
 * and lets an older read bring the old row back), F7 (a conflict refresh loses the "Still have it?"
 * explanation).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingRoot from "@/components/ShoppingRoot";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { identity } from "./fixture";

const mocks = vi.hoisted(() => ({
  Stale: class ShoppingStaleRevision extends Error {},
  Failed: class ShoppingRequestFailed extends Error {},
  listPeriods: vi.fn(), getPeriod: vi.fn(), listPantry: vi.fn(), preview: vi.fn(), accept: vi.fn(),
  reconfirm: vi.fn(),
}));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: () => Promise.reject(new Error("offline")) }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: async () => ({ status: "unavailable" }) }));
vi.mock("@/components/MyFoods.favorites", () => ({
  useFoodFavorites: () => ({ isStarred: () => false, toggle: async () => {}, error: null }) }));
vi.mock("@/components/shopping/BuildListSlot", () => ({ default: () => null }));
vi.mock("@/lib/shopping-client", () => ({
  listShoppingPeriods: mocks.listPeriods, getShoppingPeriod: mocks.getPeriod, createShoppingPeriod: vi.fn(),
  listPantry: mocks.listPantry, previewShopping: mocks.preview, acceptShopping: mocks.accept,
  patchShoppingLine: vi.fn(), confirmPantryForLine: vi.fn(), addManualShoppingLine: vi.fn(),
  deleteShoppingLine: vi.fn(), patchShoppingPurchaseWindow: vi.fn(), removePantryItem: vi.fn(),
  reconfirmPantryItem: mocks.reconfirm,
  ShoppingStaleRevision: mocks.Stale, ShoppingRequestFailed: mocks.Failed,
}));

const USER = "11111111-1111-4111-8111-111111111111";
const today = new Date().toISOString().slice(0, 10);
const list = (id: string, startDate: string, title: string) => ({
  ...defaultShoppingDraft(startDate, "UTC"), id, userId: USER, revision: 1, planRevision: 1, title,
  updatedAt: `${startDate}T09:00:00Z` });
const A = list("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", today, "Weekly shop");
const B = list("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "2026-07-01", "Party");
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** Stock confirmed 12 days ago is due for "Still have it?". */
const stock = (over = {}) => ({ id: "pantry-1", userId: USER, name: "Rice", identity: identity("rice"),
  confirmedGrams: 500, confirmedAt: daysAgo(12), revision: 1, source: "manual" as const, ...over });

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  unbindAccount();
  markAccountReady(bindAccount(USER));
  mocks.listPeriods.mockResolvedValue([A, B]);
  mocks.getPeriod.mockImplementation(async (id: string) => ({ period: [A, B].find((row) => row.id === id) ?? null, lines: [] }));
  mocks.listPantry.mockResolvedValue([stock()]);
  mocks.preview.mockResolvedValue({ previewId: "proof", period: A, choices: [], lines: [],
    informationalIssues: [], blockingIssues: [], unmetPins: [] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); unbindAccount(); });

const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

it("F6: a pantry reconfirm drops an open preview, whose server revision it advanced", async () => {
  const reconfirmed = stock({ revision: 2, confirmedAt: new Date().toISOString() });
  mocks.reconfirm.mockResolvedValue(reconfirmed);
  mocks.listPantry.mockResolvedValueOnce([stock()]).mockResolvedValue([reconfirmed]);
  render(<ShoppingRoot />);
  await screen.findByRole("heading", { name: "Shopping" });
  tab("Plan");
  fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
  fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
  await screen.findByRole("button", { name: "Accept plan and list" });
  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
  tab("Pantry");
  fireEvent.click(screen.getByRole("button", { name: "Yes, I still have Rice" }));
  await waitFor(() => expect(mocks.reconfirm).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole("button", { name: "Yes, I still have Rice" })).toBeNull());
  tab("Plan");
  fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
  expect(screen.queryByRole("button", { name: "Accept plan and list" })).toBeNull();
});

it("F6: an older pantry read that lands after a reconfirm cannot bring the old row back", async () => {
  let release!: (rows: ReturnType<typeof stock>[]) => void;
  const reconfirmed = stock({ revision: 2, confirmedAt: new Date().toISOString() });
  let reads = 0;
  mocks.listPantry.mockImplementation(() => {
    reads += 1;
    if (reads === 1) return Promise.resolve([stock()]);
    if (reads === 2) return new Promise((resolve) => { release = resolve; });
    return Promise.resolve([reconfirmed]);
  });
  mocks.reconfirm.mockResolvedValue(reconfirmed);
  render(<ShoppingRoot />);
  await screen.findByRole("heading", { name: "Shopping" });
  // A read begins before the write (a tab return) and answers with the old row after it.
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(reads).toBe(2));
  tab("Pantry");
  fireEvent.click(screen.getByRole("button", { name: "Yes, I still have Rice" }));
  await waitFor(() => expect(mocks.reconfirm).toHaveBeenCalledOnce());
  await act(async () => { release([stock()]); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(screen.queryByRole("button", { name: "Yes, I still have Rice" })).toBeNull();
});

it("F7: a conflict refresh that clears the due row keeps the explanation on screen", async () => {
  let reads = 0;
  // Another device already reconfirmed the only due item: the refresh after the conflict has it fresh.
  mocks.listPantry.mockImplementation(async () => (reads += 1) === 1 ? [stock()]
    : [stock({ revision: 2, confirmedAt: new Date().toISOString() })]);
  mocks.reconfirm.mockRejectedValue(new mocks.Stale());
  render(<ShoppingRoot />);
  await screen.findByRole("heading", { name: "Shopping" });
  tab("Pantry");
  fireEvent.click(screen.getByRole("button", { name: "Yes, I still have Rice" }));
  expect(await screen.findByText(/Shopping changed elsewhere/)).toBeTruthy();
});
