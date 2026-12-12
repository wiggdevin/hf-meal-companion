// @vitest-environment jsdom
/** Phase 20 1b B3 + B4 on screen: the Budget value table, the stock savings line, "Still have it?". */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import ShoppingView, { type ShoppingExtras } from "@/components/ShoppingView";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { identityKey } from "@/lib/shopping/aggregate";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { identity } from "./fixture";

const draft = defaultShoppingDraft("2026-09-27", "America/Denver");
const period: ShoppingPeriod = { id: "p1", userId: "u1", ...draft, currency: "USD", planRevision: 1, revision: 1 };
const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const today = localToday();
const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p1", origin: "plan", name: "Eggs", identity: eggs, category: "core",
  needGrams: 1200, confirmedStockGrams: 700, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over,
});
const quote: PriceBookQuote = { id: "q1", key: identityKey(eggs), storeId: null, storeName: null,
  basis: "package", amount: 3, quantity: 500, unit: "g", gramsPerUnit: 500, currency: "USD", source: "manual",
  observedAt: today, createdAt: `${today}T10:00:00Z` };
const extras = (prices: ShoppingExtras["prices"]): ShoppingExtras => ({ prices, overrides: new Map(),
  readComplete: true, moveSection: vi.fn(), recordQuote: vi.fn(), removeQuote: vi.fn(), setCurrency: vi.fn(), stores: [], editStore: vi.fn() });
const actions = (over = {}) => ({ preview: vi.fn(), patchLine: vi.fn(), confirmPantry: vi.fn(), addItems: vi.fn(),
  removeLine: vi.fn(), refresh: vi.fn(), ...over });
afterEach(() => { cleanup(); unbindAccount(); });

describe("Budget value table (B3)", () => {
  it("shows per 100 g and per 30 g protein from the fresh price", () => {
    render(<ShoppingView period={period} lines={[line(), line({ id: "l2", name: "Soap", identity: null })]}
      initialDraft={draft} actions={actions()} extras={extras({ status: "ready", quotes: [quote] })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Budget" }));
    const table = within(screen.getByRole("region", { name: "Value" })).getByRole("table");
    const eggsRow = within(table).getByRole("row", { name: /Eggs/ });
    // $3 / 500 g = $0.60 per 100 g; 30 g protein = 238.1 g of egg = $1.43.
    expect(within(eggsRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["$0.60", "$1.43"]);
    const soapRow = within(table).getByRole("row", { name: /Soap/ });
    expect(within(soapRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["—", "—"]);
  });

  it("draws nothing while prices are off", () => {
    render(<ShoppingView period={period} lines={[line()]} initialDraft={draft} actions={actions()}
      extras={extras({ status: "off", quotes: [] })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Budget" }));
    expect(screen.queryByRole("region", { name: "Value" })).toBeNull();
  });

  it("adds cost per 30 g protein to a fully priced recipe only", () => {
    const priced = { status: "priced" as const, perServing: 2, wholePackages: 6, pricedIngredients: 2,
      requiredIngredients: 2, currency: "USD" };
    const { rerender } = render(<RecipeCostLine cost={priced} protein={40} />);
    expect(screen.getByText("$1.50 per 30 g protein")).toBeTruthy();
    rerender(<RecipeCostLine cost={priced} protein={null} />);
    expect(screen.queryByText(/per 30 g protein/)).toBeNull();
    rerender(<RecipeCostLine cost={{ ...priced, status: "partial", perServing: null }} protein={40} />);
    expect(screen.queryByText(/per 30 g protein/)).toBeNull();
  });
});

describe("Pantry savings and Still have it? (B4)", () => {
  const item = (days: number, over: Partial<PantryItem> = {}): PantryItem => ({ id: `pi${days}`, userId: "u1",
    name: `Rice ${days}`, identity: identity("rice"), confirmedGrams: 500, revision: 3, source: "manual",
    confirmedAt: `${addDays(today, -days)}T12:00:00`, ...over });

  it("says what confirmed stock saved when prices are ready", () => {
    render(<ShoppingView period={period} lines={[line()]} initialDraft={draft} actions={actions()}
      extras={extras({ status: "ready", quotes: [quote] })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(screen.getByText("Your stock saved about $6.00 on this list.")).toBeTruthy();
  });

  it("asks only about rows 11 to 14 days old and re-confirms one as it is", async () => {
    const reconfirmPantry = vi.fn().mockResolvedValue(undefined);
    const rows = [item(10), item(11), item(14), item(15)];
    render(<ShoppingView period={period} lines={[]} pantry={rows} initialDraft={draft}
      actions={actions({ reconfirmPantry })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    const buttons = screen.getAllByRole("button", { name: /Yes, I still have/ });
    expect(buttons.map((button) => button.getAttribute("aria-label")))
      .toEqual(["Yes, I still have Rice 11", "Yes, I still have Rice 14"]);
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(reconfirmPantry).toHaveBeenCalledWith(rows[1]));
  });

  it("says so when the re-confirm fails", async () => {
    const reconfirmPantry = vi.fn().mockRejectedValue(new Error("Shopping changed elsewhere. The latest list loaded; retry the edit."));
    render(<ShoppingView period={period} lines={[]} pantry={[item(12)]} initialDraft={draft}
      actions={actions({ reconfirmPantry })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, I still have Rice 12" }));
    expect(await screen.findByText("Shopping changed elsewhere. The latest list loaded; retry the edit.")).toBeTruthy();
  });
});
