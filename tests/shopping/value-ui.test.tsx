// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { identityKey } from "@/lib/shopping/aggregate";
import { localToday } from "@/lib/shopping/labels";
import type { PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import ShoppingView, { type ShoppingExtras } from "@/components/ShoppingView";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import { simpleLine, simpleQuote } from "./_s1_fixtures";
import { identity } from "./fixture";

const draft = defaultShoppingDraft("2026-09-27", "America/Denver");
const period: ShoppingPeriod = { id: "p1", userId: "u1", ...draft, currency: "USD", planRevision: 1, revision: 1 };
const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const today = localToday();
const line = (over: Partial<ShoppingLine> = {}) => simpleLine({
  periodId: "p1", name: "Eggs", identity: eggs, needGrams: 1200, confirmedStockGrams: 700, revision: 1, ...over,
});
const quote = simpleQuote(identityKey(eggs), { observedAt: today, createdAt: `${today}T10:00:00Z` });
const renderView = (
  lines: ShoppingLine[], pantry?: PantryItem[], prices?: ShoppingExtras["prices"], actionsOver = {},
) => render(<ShoppingView period={period} lines={lines} pantry={pantry} initialDraft={draft}
  actions={{
    preview: vi.fn(), patchLine: vi.fn(), confirmPantry: vi.fn(),
    addItems: vi.fn(), removeLine: vi.fn(), refresh: vi.fn(), ...actionsOver,
  }}
  extras={prices ? {
    prices, overrides: new Map(), readComplete: true, moveSection: vi.fn(),
    recordQuote: vi.fn(), removeQuote: vi.fn(), setCurrency: vi.fn(), stores: [], editStore: vi.fn(),
  } : undefined} />);
afterEach(() => { cleanup(); unbindAccount(); });

describe("Budget value table (B3)", () => {
  it("shows per 100 g and per 30 g protein, hides when off, and gates RecipeCostLine", async () => {
    const r = renderView([line(), line({ id: "l2", name: "Soap", identity: null })], undefined,
      { status: "ready", quotes: [quote] });
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    const table = within(await screen.findByRole("region", { name: "Value" })).getByRole("table");
    const cells = (re: RegExp) => within(within(table).getByRole("row", { name: re }))
      .getAllByRole("cell").map((c) => c.textContent);
    expect([cells(/Eggs/), cells(/Soap/)]).toEqual([["$0.60", "$1.43"], ["—", "—"]]);
    r.unmount();

    const rOff = renderView([line()], undefined, { status: "off", quotes: [] });
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    await screen.findByRole("heading", { name: "Compare for this list" });
    expect(screen.queryByRole("region", { name: "Value" })).toBeNull();
    rOff.unmount();

    const priced = {
      status: "priced" as const, perServing: 2, wholePackages: 6,
      pricedIngredients: 2, requiredIngredients: 2, currency: "USD",
    };
    const { rerender } = render(<RecipeCostLine cost={priced} protein={40} />);
    expect(screen.getByText("$1.50 per 30 g protein")).toBeTruthy();
    for (const [cost, protein] of [[priced, null], [{ ...priced, status: "partial" as const, perServing: null }, 40]] as const) {
      rerender(<RecipeCostLine cost={cost} protein={protein} />);
      expect(screen.queryByText(/per 30 g protein/)).toBeNull();
    }
  });
});

describe("Pantry savings and Still have it? (B4)", () => {
  const item = (days: number, over: Partial<PantryItem> = {}): PantryItem => ({
    id: `pi${days}`, userId: "u1", name: `Rice ${days}`, identity: identity("rice"),
    confirmedGrams: 500, revision: 3, source: "manual", confirmedAt: `${addDays(today, -days)}T12:00:00`, ...over,
  });

  it("says what confirmed stock saved when prices are ready", () => {
    renderView([line()], undefined, { status: "ready", quotes: [quote] });
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(screen.getByText("Your stock saved about $6.00 on this list.")).toBeTruthy();
  });

  it("asks about rows 11+ days old (including day 14 and day 15) and re-confirms one as it is", async () => {
    const reconfirmPantry = vi.fn().mockResolvedValue(undefined);
    const rows = [item(10), item(11), item(14), item(15)];
    renderView([], rows, undefined, { reconfirmPantry });
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    const buttons = screen.getAllByRole("button", { name: /Yes, I still have/ });
    expect(buttons.map((b) => b.getAttribute("aria-label")))
      .toEqual(["Yes, I still have Rice 11", "Yes, I still have Rice 14", "Yes, I still have Rice 15"]);
    fireEvent.click(buttons[2]);
    await waitFor(() => expect(reconfirmPantry).toHaveBeenCalledWith(rows[3]));
  });

  it("JD-005 shows line.pantryCheck on the list and opens the day-15 Still have it? control", async () => {
    const reconfirmPantry = vi.fn().mockResolvedValue(undefined);
    const staleDate = `${addDays(today, -15)}T12:00:00`;
    const cId = identity("chickpeas");
    const staleRow = item(15, {
      id: "pi-chickpeas", name: "Chickpeas", identity: cId, confirmedGrams: 300, confirmedAt: staleDate,
    });
    const prompt = "Still have Chickpeas? Pantry stock (300 g) is over 14 days old and was not subtracted.";
    const staleLine = line({
      id: "l-chickpeas", name: "Chickpeas", identity: cId, needGrams: 400, confirmedStockGrams: 0,
      pantryCheck: { staleGrams: 300, confirmedAt: staleDate, prompt },
    });
    renderView([staleLine], [staleRow], undefined, { reconfirmPantry });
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
    const msg = "Shopping changed elsewhere. The latest list loaded; retry the edit.";
    renderView([], [item(12)], undefined, { reconfirmPantry: vi.fn().mockRejectedValue(new Error(msg)) });
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, I still have Rice 12" }));
    expect(await screen.findByText(msg)).toBeTruthy();
  });
});
