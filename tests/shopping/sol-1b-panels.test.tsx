// @vitest-environment jsdom
/** Review findings on Phase 20 1b S4/S5/B3/B4 (F4 savings, F5 Budget checked, F9 scroll). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import ShoppingView, { type ShoppingExtras } from "@/components/ShoppingView";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { identityKey } from "@/lib/shopping/aggregate";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { priceList, type PriceBookQuote } from "@/lib/shopping/pricing";
import { pantrySavings } from "@/lib/shopping/value";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { identity } from "./fixture";

const today = localToday();
const draft = defaultShoppingDraft(addDays(today, -1), "America/Denver");
const monthly: ShoppingPeriod = { id: "p1", userId: "u1", ...draft, startDate: addDays(today, -1),
  endDate: addDays(today, 27), currency: "USD", planRevision: 1, revision: 1 };
const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p1", origin: "plan", name: "Eggs", identity: eggs, category: "core",
  needGrams: 400, confirmedStockGrams: 200, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
const windowRow = (id: string, start: string, over: Partial<ShoppingPurchaseWindow> = {}): ShoppingPurchaseWindow => ({
  id, periodId: "p1", lineId: "l1", windowStartDate: start, windowEndDate: addDays(start, 6), needGrams: 200,
  confirmedStockGrams: null, buyGrams: null, checked: false, note: null, revision: 1, ...over,
});
/** $6 per 500 g package. */
const quote: PriceBookQuote = { id: "q1", key: identityKey(eggs), storeId: null, storeName: null,
  basis: "package", amount: 6, quantity: 500, unit: "g", gramsPerUnit: 500, currency: "USD", source: "manual",
  observedAt: today, createdAt: `${today}T10:00:00Z` };
const extras = (): ShoppingExtras => ({ prices: { status: "ready", quotes: [quote] }, overrides: new Map(),
  readComplete: true, moveSection: vi.fn(), recordQuote: vi.fn(), removeQuote: vi.fn(), setCurrency: vi.fn(), stores: [], editStore: vi.fn() });
const actions = () => ({ preview: vi.fn(), patchLine: vi.fn(), confirmPantry: vi.fn(), addItems: vi.fn(),
  removeLine: vi.fn(), refresh: vi.fn() });
const originalScrollTo = window.scrollTo;
afterEach(() => {
  cleanup(); unbindAccount(); window.scrollTo = originalScrollTo;
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

describe("F4: pantry savings use the meter's window and conversion logic", () => {
  // Two weekly 200 g needs; one 500 g package at $6 each week: $12 before stock.
  const weeks = (stock: number | null) => [windowRow("w1", today, { confirmedStockGrams: stock }),
    windowRow("w2", addDays(today, 7))];

  it("saves the $6 a covered week saves in the meter, not $0 from one monthly rounding", () => {
    const lines = [line()];
    const savings = pantrySavings({ lines, windows: weeks(200), quotes: [quote], currency: "USD", asOf: today });
    expect(savings).toEqual({ amount: 6, pricedLines: 1, unpricedLines: 0 });
    const meter = (stocked: boolean) => priceList({ period: monthly, lines: [line({ confirmedStockGrams: stocked ? 200 : null })],
      windows: weeks(stocked ? 200 : null), quotes: [quote], asOf: today, readComplete: true }).knownSubtotal;
    expect(meter(false) - meter(true)).toBe(savings!.amount);
  });

  it("leaves out an estimated purchase conversion, as the meter does", () => {
    const savings = pantrySavings({ lines: [line({ purchaseConversionStatus: "estimated" })], windows: [],
      quotes: [quote], currency: "USD", asOf: today });
    expect(savings).toEqual({ amount: 0, pricedLines: 0, unpricedLines: 1 });
  });

  it("shows the window-aware figure on the Pantry panel", () => {
    render(<ShoppingView period={monthly} lines={[line()]} purchaseWindows={weeks(200)} initialDraft={draft}
      actions={actions()} extras={extras()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(screen.getByText("Your stock saved about $6.00 on this list.")).toBeTruthy();
  });
});

describe("F5: Budget follows the List panel's week-aware ticks", () => {
  it("drops a monthly item bought this week from the value table", async () => {
    const windows = [windowRow("w1", addDays(today, -1), { checked: true }), windowRow("w2", addDays(today, 6))];
    const soap = line({ id: "l2", origin: "manual", name: "Soap", identity: null, needGrams: null,
      confirmedStockGrams: null, purchaseConversionStatus: "unknown" });
    render(<ShoppingView period={monthly} lines={[line({ checked: false }), soap]} purchaseWindows={windows}
      initialDraft={draft} actions={actions()} extras={extras()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    const table = within(await screen.findByRole("region", { name: "Value" })).getByRole("table");
    expect(within(table).queryByRole("row", { name: /Eggs/ })).toBeNull();
    expect(within(table).getByRole("row", { name: /Soap/ })).toBeTruthy();
  });
});

describe("F9: switching panels keeps the List scroll position", () => {
  it("scrolls back to where the shopper was once List is visible again", () => {
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
    render(<ShoppingView period={monthly} lines={[line()]} initialDraft={draft} actions={actions()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    // The short Pantry panel clamps the page scroll.
    Object.defineProperty(window, "scrollY", { configurable: true, value: 80 });
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 640 }));
  });
});
