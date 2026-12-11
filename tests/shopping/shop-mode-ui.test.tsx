// @vitest-environment jsdom
/**
 * Shop mode (Phase 20 1a, S3, spec D11): ticks go through the list's own queue (or a monthly plan
 * line's purchase window), the price row opens only after a tick and never blocks it, a failed
 * price keeps its values and request id, sections fold when done, and with prices off Shop mode
 * still ticks and folds.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import ShopMode from "@/components/shopping/ShopMode";
import type { PriceBookState, QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { Aisle } from "@/lib/foods/aisle";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { period as periodFixture } from "./fixture";

afterEach(cleanup);

const line = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: `l-${name}`, periodId: "period-1", origin: "manual", name, identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over,
});
const AISLE: Record<string, Aisle> = { Apples: "produce", Spinach: "produce", Milk: "dairy_eggs", Oats: "grains" };
const READY: PriceBookState = { status: "ready", quotes: [] };

function Harness({ lines, prices = READY, period = periodFixture(), windows = [], patchWindow, recordQuote,
  setCurrency, onToggle, removeQuote }: {
  lines: ShoppingLine[]; prices?: PriceBookState; period?: ShoppingPeriod | null;
  windows?: ShoppingPurchaseWindow[];
  patchWindow?: (window: ShoppingPurchaseWindow, patch: { checked?: boolean }) => Promise<void>;
  recordQuote?: (input: QuoteInput) => Promise<PriceBookQuote>;
  setCurrency?: (currency: string) => Promise<void>;
  removeQuote?: (id: string) => Promise<void>;
  onToggle?: (line: ShoppingLine) => void;
}) {
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  return <ShopMode title="Dec 1 – 7" lines={lines} today="2026-12-10"
    lineChecked={(row) => ticked[row.id] ?? row.checked}
    onToggleLine={(row) => { onToggle?.(row); setTicked((current) => ({ ...current, [row.id]: !(current[row.id] ?? row.checked) })); }}
    windows={windows} patchWindow={patchWindow} aisleFor={(row) => AISLE[row.name] ?? "other"}
    prices={prices} period={period} readComplete stores={[]} recordQuote={recordQuote}
    removeQuote={removeQuote} setCurrency={setCurrency} onExit={() => undefined} />;
}
const row = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^${name},`) });
const savedQuote = (input: QuoteInput): PriceBookQuote => ({ id: "q1", key: input.key, storeId: null,
  storeName: null, basis: input.basis, amount: input.amount, quantity: input.quantity, unit: input.unit,
  gramsPerUnit: null, currency: input.currency, source: "manual", observedAt: "2026-12-10T10:00:00Z",
  createdAt: "2026-12-10T10:00:00Z" });

describe("Shop mode", () => {
  it("shows where the last price came from, marks an old one, and deletes it", async () => {
    const old: PriceBookQuote = { id: "q-old", key: "name:apples", storeId: null, storeName: "Corner Market",
      basis: "each", amount: 0.8, quantity: 1, unit: "each", gramsPerUnit: null, currency: "USD", source: "manual",
      observedAt: "2026-10-01T10:00:00Z", createdAt: "2026-10-01T10:00:00Z" };
    const removeQuote = vi.fn(async () => undefined);
    render(<Harness lines={[line("Apples")]} prices={{ status: "ready", quotes: [old] }}
      recordQuote={vi.fn()} removeQuote={removeQuote} />);
    fireEvent.click(row("Apples"));
    expect(screen.getByText(/Last \$0\.80 each at Corner Market, Oct 1/)).toBeTruthy();
    expect(screen.getByText(/over 30 days old, not counted in totals/)).toBeTruthy();
    expect((screen.getByLabelText("Price (USD)") as HTMLInputElement).value).toBe("0.8");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Delete this price" })); });
    expect(removeQuote).toHaveBeenCalledWith("q-old");
    expect(screen.queryByText(/Last \$0\.80/)).toBeNull();
    expect(screen.getByRole("group", { name: "Price for Apples" })).toBeTruthy();
  });
  it("keeps the last price shown when the delete fails", async () => {
    const recent: PriceBookQuote = { id: "q1", key: "name:apples", storeId: null, storeName: null,
      basis: "each", amount: 0.8, quantity: 1, unit: "each", gramsPerUnit: null, currency: "USD", source: "manual",
      observedAt: "2026-12-09T10:00:00Z", createdAt: "2026-12-09T10:00:00Z" };
    const removeQuote = vi.fn(async () => { throw new Error("Not deleted. Try again."); });
    render(<Harness lines={[line("Apples")]} prices={{ status: "ready", quotes: [recent] }}
      recordQuote={vi.fn()} removeQuote={removeQuote} />);
    fireEvent.click(row("Apples"));
    expect(screen.queryByText(/over 30 days old/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Delete this price" })); });
    expect(screen.getByText(/Last \$0\.80 each, Dec 9/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Not deleted. Try again.");
  });
  it("with prices off, ticks through the list's queue, opens no price row and still folds a done section", () => {
    const onToggle = vi.fn();
    render(<Harness lines={[line("Apples"), line("Milk")]} prices={{ status: "off", quotes: [] }} onToggle={onToggle} />);
    fireEvent.click(row("Apples"));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ name: "Apples" }));
    expect(screen.queryByRole("group", { name: /Price for/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Produce · done/ })).toBeTruthy();
    expect(screen.getByText(/1 of 2 in cart/)).toBeTruthy();
  });

  it("opens the price row after a tick and closes it on untick", () => {
    render(<Harness lines={[line("Apples"), line("Spinach")]} recordQuote={vi.fn()} />);
    expect(screen.queryByRole("group", { name: /Price for/ })).toBeNull();
    fireEvent.click(row("Apples"));
    expect(screen.getByRole("group", { name: "Price for Apples" })).toBeTruthy();
    fireEvent.click(row("Apples"));
    expect(screen.queryByRole("group", { name: "Price for Apples" })).toBeNull();
  });

  it("keeps a done section open while its price row is open, then folds it on Skip", () => {
    render(<Harness lines={[line("Apples"), line("Milk")]} recordQuote={vi.fn()} />);
    fireEvent.click(row("Apples"));
    expect(screen.queryByRole("button", { name: /Produce · done/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.getByRole("button", { name: /Produce · done/ })).toBeTruthy();
  });

  it("saves a price with the line's key and closes the row", async () => {
    const recordQuote = vi.fn(async (input: QuoteInput) => savedQuote(input));
    render(<Harness lines={[line("Apples")]} recordQuote={recordQuote} />);
    fireEvent.click(row("Apples"));
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "2,49" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(recordQuote).toHaveBeenCalledWith(expect.objectContaining({ key: "name:apples", name: "Apples",
      amount: 2.49, quantity: 1, unit: "each", basis: "each", currency: "USD", storeId: null }));
    expect(screen.queryByRole("group", { name: "Price for Apples" })).toBeNull();
  });

  it("keeps a failed price as Not saved, reuses its request id on Retry, and takes a new id for new values", async () => {
    const recordQuote = vi.fn(async (_input: QuoteInput): Promise<PriceBookQuote> => { throw new Error("Not saved"); });
    render(<Harness lines={[line("Apples")]} recordQuote={recordQuote} />);
    fireEvent.click(row("Apples"));
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "3" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(screen.getByText("Not saved")).toBeTruthy();
    expect((screen.getByLabelText("Price (USD)") as HTMLInputElement).value).toBe("3");
    expect(row("Apples").getAttribute("aria-checked")).toBe("true");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry" })); });
    const [first, second] = recordQuote.mock.calls.map(([input]) => input.requestId);
    expect(second).toBe(first);
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "4" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry" })); });
    expect(recordQuote.mock.calls[2][0].requestId).not.toBe(first);
  });

  it("refuses an empty price without sending", async () => {
    const recordQuote = vi.fn();
    render(<Harness lines={[line("Apples")]} recordQuote={recordQuote} />);
    fireEvent.click(row("Apples"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(recordQuote).not.toHaveBeenCalled();
    expect(screen.getByText(/Type the price you paid/)).toBeTruthy();
  });

  it("asks for the list's currency before the first price", async () => {
    const setCurrency = vi.fn(async () => undefined);
    render(<Harness lines={[line("Apples")]} period={periodFixture({ currency: null })}
      recordQuote={vi.fn()} setCurrency={setCurrency} />);
    fireEvent.click(row("Apples"));
    fireEvent.change(screen.getByLabelText("Currency for this list"), { target: { value: "eur" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save currency" })); });
    expect(setCurrency).toHaveBeenCalledWith("EUR");
  });

  it("ticks a monthly plan line's window for today, not the line", async () => {
    const onToggle = vi.fn();
    const patchWindow = vi.fn(async () => undefined);
    const plan = line("Oats", { origin: "plan", category: "core" });
    const window = (id: string, start: string, end: string): ShoppingPurchaseWindow => ({ id, periodId: "period-1",
      lineId: plan.id, windowStartDate: start, windowEndDate: end, needGrams: 100, confirmedStockGrams: 0,
      buyGrams: null, checked: false, note: null, revision: 1 });
    render(<Harness lines={[plan]} onToggle={onToggle} patchWindow={patchWindow} recordQuote={vi.fn()}
      windows={[window("w1", "2026-12-01", "2026-12-07"), window("w2", "2026-12-08", "2026-12-14")]} />);
    await act(async () => { fireEvent.click(row("Oats")); });
    expect(onToggle).not.toHaveBeenCalled();
    expect(patchWindow).toHaveBeenCalledWith(expect.objectContaining({ id: "w2" }), { checked: true });
  });

  it("says when prices could not load and still ticks", () => {
    const onToggle = vi.fn();
    render(<Harness lines={[line("Apples")]} prices={{ status: "failed", quotes: [] }} onToggle={onToggle}
      recordQuote={vi.fn()} />);
    expect(screen.getByText(/Prices couldn't load/)).toBeTruthy();
    fireEvent.click(row("Apples"));
    expect(onToggle).toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: /Price for/ })).toBeNull();
  });
});
