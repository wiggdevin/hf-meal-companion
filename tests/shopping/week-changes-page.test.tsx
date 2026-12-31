// @vitest-environment jsdom
/** The shop page with the real question about changed meals: one tap, and what the page shows and sends after it. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ShoppingRoot from "@/components/ShoppingRoot";
import { currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { localToday } from "@/lib/shopping/labels";
import type { ShoppingLine } from "@/lib/shopping/types";
import { rememberWeek } from "@/lib/shopping/week/follow";
import { listNote, weekFoods, type PlannedPart } from "@/lib/shopping/week/foods";
import type { WeekKnown } from "@/lib/shopping/week/load";
import { keepWeek } from "@/lib/shopping/week/memory";
import { bindReady, clickBtn, fBtn, mkLine, mkPeriod, rgn, USER } from "./_s3_ui";

const api = vi.hoisted(() => ({
  listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(async () => []), createShoppingPeriod: vi.fn(),
  patchShoppingLine: vi.fn(), deleteShoppingLine: vi.fn(), addManualShoppingLine: vi.fn(),
}));
const week = vi.hoisted(() => ({ readWeek: vi.fn(), stampNow: vi.fn(async () => "now") }));
vi.mock("@/lib/shopping-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping-client")>()), ...api }));
vi.mock("@/lib/shopping/week/load", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping/week/load")>()), ...week }));
vi.mock("@/lib/shopping/focus-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping/focus-client")>()), refreshShoppingFocus: async () => undefined, heldShoppingFocus: () => ({ until: null, keys: [] }) }));
vi.mock("@/lib/shopping/price-book-client", () => ({ loadOverrides: async () => new Map(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping/stores-client")>()), loadStores: async () => [], importStores: async () => null }));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));

const TODAY = localToday(), NEXT = addDays(TODAY, 1), WEEK = { ...mkPeriod("p1", TODAY, addDays(TODAY, 6), "Week"), people: 1 };
const part = (date: string, name: string, qty = 6): PlannedPart =>
  ({ mealKey: `${date}:meal-1`, of: { localDate: date, slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: 1 }, name, qty, unit: "oz", role: null, mark: null, grams: qty * 28.35 });
const rowsOf = (parts: PlannedPart[]): ShoppingLine[] => weekFoods({ parts, liked: [], avoid: [], pantry: [], listed: [], people: 1, metric: false }).foods
  .map((f) => mkLine({ id: f.name, name: f.name, note: listNote(f, false), sources: f.sources, purchaseConversionStatus: "estimated" }));
const BEFORE = [part(TODAY, "Chicken breast"), part(NEXT, "Chicken breast"), part(NEXT, "Rice", 4)], NOW = [BEFORE[0], part(NEXT, "Salmon"), part(NEXT, "Beans", 4)];
/** What the server holds. Every write changes it, as the real one does. */
let server: ShoppingLine[] = [];
const known: WeekKnown = { today: TODAY, metric: false, liked: [], avoid: [], pantry: [], eaten: new Set(), sure: true, stamp: () => "now", parts: async () => NOW, holds: async () => true, propose: async () => null };
const list = () => rgn("Shopping list").textContent ?? "", asks = () => screen.queryByRole("heading", { name: "Your meals changed" });
const names = () => server.map((l) => `${l.name}: ${l.note}`).sort();
const RIGHT = ["Beans: About 4 oz · 1 meal", "Chicken breast: About 6 oz · 1 meal", "Salmon: About 6 oz · 1 meal"];

beforeEach(() => {
  bindReady(USER); for (const m of Object.values(api)) m.mockReset();
  server = rowsOf(BEFORE); week.readWeek.mockReset().mockResolvedValue(known);
  api.listPantry.mockResolvedValue([]); api.listShoppingPeriods.mockResolvedValue([WEEK]);
  api.getShoppingPeriod.mockImplementation(async () => ({ period: WEEK, lines: [...server], readComplete: true }));
  api.addManualShoppingLine.mockImplementation(async (periodId: string, name: string, id: string, _: unknown, extra: Partial<ShoppingLine>) => {
    const row = mkLine({ id, periodId, name, note: extra.note, sources: extra.sources });
    if (!server.some((l) => l.id === id)) server = [...server, row];
    return row;
  });
  api.patchShoppingLine.mockImplementation(async (row: ShoppingLine, change: Partial<ShoppingLine>) => { server = server.map((l) => (l.id === row.id ? { ...l, ...change } : l)); return { ...row, ...change }; });
  api.deleteShoppingLine.mockImplementation(async (row: ShoppingLine) => { server = server.filter((l) => l.id !== row.id); });
  keepWeek(currentAccountOrNull()!, { ...rememberWeek(BEFORE, 1, addDays(TODAY, 6)), periodId: "p1", stamp: "old" });
});
afterEach(() => { cleanup(); unbindAccount(); });

it("shows the new list after one tap, and asks nothing more", async () => {
  render(<ShoppingRoot />); await fBtn("Update my list"); clickBtn("Update my list");
  await waitFor(() => expect(list()).toContain("Salmon"));
  expect([names(), asks(), list().includes("Rice"), list().includes("Beans")]).toEqual([RIGHT, null, false, true]);
  cleanup(); render(<ShoppingRoot />); await waitFor(() => expect(week.stampNow).toHaveBeenCalledTimes(2));
  expect([asks(), week.readWeek.mock.calls.length]).toEqual([null, 1]);
});
it("keeps only what did not save on the card, and a second tap finishes it without doing anything twice", async () => {
  render(<ShoppingRoot />); await fBtn("Update my list");
  api.addManualShoppingLine.mockRejectedValueOnce(new TypeError("Failed to fetch")); clickBtn("Update my list");
  await screen.findByText("1 food did not change. Try again.");
  await waitFor(() => expect(screen.getByRole("region", { name: "Your meals changed" }).querySelectorAll("li")).toHaveLength(1));
  clickBtn("Update my list"); await waitFor(() => expect(asks()).toBeNull());
  expect([names(), api.patchShoppingLine.mock.calls.length, api.deleteShoppingLine.mock.calls.length]).toEqual([RIGHT, 1, 1]);
});
it("writes nothing twice when another phone did it after this page was read", async () => {
  render(<ShoppingRoot />); await fBtn("Update my list");
  server = rowsOf(NOW); clickBtn("Update my list"); await waitFor(() => expect(list()).toContain("Salmon"));
  expect([names(), asks(), api.addManualShoppingLine.mock.calls.length, api.patchShoppingLine.mock.calls.length]).toEqual([RIGHT, null, 0, 0]);
});
