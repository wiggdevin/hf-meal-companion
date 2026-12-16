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
  it("shows per 100 g and per 30 g protein from the fresh price", async () => {
    render(<ShoppingView period={period} lines={[line(), line({ id: "l2", name: "Soap", identity: null })]}
      initialDraft={draft} actions={actions()} extras={extras({ status: "ready", quotes: [quote] })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    const table = within(await screen.findByRole("region", { name: "Value" })).getByRole("table");
    const eggsRow = within(table).getByRole("row", { name: /Eggs/ });
    // $3 / 500 g = $0.60 per 100 g; 30 g protein = 238.1 g of egg = $1.43.
    expect(within(eggsRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["$0.60", "$1.43"]);
    const soapRow = within(table).getByRole("row", { name: /Soap/ });
    expect(within(soapRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["—", "—"]);
  });

  it("draws nothing while prices are off", async () => {
    render(<ShoppingView period={period} lines={[line()]} initialDraft={draft} actions={actions()}
      extras={extras({ status: "off", quotes: [] })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    await screen.findByRole("heading", { name: "Compare for this list" });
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

  it("asks about rows 11+ days old (including day 14 and day 15) and re-confirms one as it is", async () => {
    const reconfirmPantry = vi.fn().mockResolvedValue(undefined);
    const rows = [item(10), item(11), item(14), item(15)];
    render(<ShoppingView period={period} lines={[]} pantry={rows} initialDraft={draft}
      actions={actions({ reconfirmPantry })} />);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    const buttons = screen.getAllByRole("button", { name: /Yes, I still have/ });
    expect(buttons.map((button) => button.getAttribute("aria-label")))
      .toEqual(["Yes, I still have Rice 11", "Yes, I still have Rice 14", "Yes, I still have Rice 15"]);
    fireEvent.click(buttons[2]);
    await waitFor(() => expect(reconfirmPantry).toHaveBeenCalledWith(rows[3]));
  });

  it("JD-005 shows line.pantryCheck on the list and opens the day-15 Still have it? control", async () => {
    const reconfirmPantry = vi.fn().mockResolvedValue(undefined);
    const staleDate = `${addDays(today, -15)}T12:00:00`;
    const chickpeasId = identity("chickpeas");
    const staleRow = item(15, { id: "pi-chickpeas", name: "Chickpeas", identity: chickpeasId, confirmedGrams: 300,
      confirmedAt: staleDate });
    const prompt = "Still have Chickpeas? Pantry stock (300 g) is over 14 days old and was not subtracted.";
    const staleLine = line({
      id: "l-chickpeas", name: "Chickpeas", identity: chickpeasId, needGrams: 400, confirmedStockGrams: 0,
      pantryCheck: { staleGrams: 300, confirmedAt: staleDate, prompt },
    });
    render(<ShoppingView period={period} lines={[staleLine]} pantry={[staleRow]} initialDraft={draft}
      actions={actions({ reconfirmPantry })} />);
    expect(screen.getByText(prompt)).toBeTruthy();
    const checkBtn = screen.getByRole("button", { name: "Confirm or update pantry stock for Chickpeas" });
    expect(checkBtn.className).toContain("min-h-11");
    fireEvent.click(checkBtn);
    const confirmBtn = screen.getByRole("button", { name: "Yes, I still have Chickpeas" });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(reconfirmPantry).toHaveBeenCalledWith(staleRow));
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
