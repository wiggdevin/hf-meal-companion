// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ShoppingList, { type ShopConfig, type ShoppingListActions } from "@/components/ShoppingList";
import StoreCompareSheet from "@/components/shopping/StoreCompareSheet";
import { identityKey } from "@/lib/shopping/aggregate";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import {
  AS_OF, CEDAR, HARBOR, VALLEY, completeMultiStoreFixture, controlledMultiStoreFixture,
  idOf, sLine as line, sPeriod as period, sQuote as quote,
} from "./_s1_fixtures";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const renderSheet = (over: Partial<Parameters<typeof StoreCompareSheet>[0]> = {}) =>
  render(<StoreCompareSheet openLines={[]} windows={[]} period={period()} stores={[HARBOR, CEDAR]}
    prices={{ status: "ready", quotes: [] }} today={AS_OF} readComplete onClose={vi.fn()} {...over} />);

describe("ShoppingList + StoreCompareSheet", () => {
  it("keeps comparison one tap away (not open by default) and preserves explicit store selections until chosen", async () => {
    const { lines, quotes, stores } = controlledMultiStoreFixture();
    const assigned = lines.map((l, i) => (i === 0 ? { ...l, storePlaceId: HARBOR.placeId } : l));
    const actions: ShoppingListActions = {
      setChecked: vi.fn(async () => {}), removeLine: vi.fn(async () => {}),
      patchLine: vi.fn(async () => {}), confirmPantry: vi.fn(async () => {}),
    };
    const shop: ShopConfig = {
      windows: [], prices: { status: "ready", quotes }, period: period(), readComplete: true, stores,
      today: AS_OF, recordQuote: vi.fn(), removeQuote: vi.fn(), setCurrency: vi.fn(),
    };
    render(<ShoppingList title="Synthetic week" lines={assigned} actions={actions} shop={shop} />);
    expect(screen.queryByRole("dialog", { name: "Compare stores" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Compare stores" }));
    const dialog = await screen.findByRole("dialog", { name: "Compare stores" });
    expect(actions.patchLine).not.toHaveBeenCalled();
    for (const expected of [
      "1 of 3 set here", "No whole-list winner", /Compared on the same 2 of 3 items priced at all 3 stores/i,
      "At least $7.00", "2 of 3 priced", "Oldest price: 1 day old", "Olive oil", /Taxes, fees, and travel are not included/i,
    ]) expect(within(dialog).getByText(expected)).toBeTruthy();
    expect(within(dialog).queryByText("Cheapest")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Use Valley Foods" }));
    await waitFor(() => expect(actions.patchLine).toHaveBeenCalledTimes(3));
    expect(actions.patchLine).toHaveBeenCalledWith(
      expect.objectContaining({ id: "l-chickpeas" }), { storePlaceId: VALLEY.placeId },
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Compare stores" })).toBeNull());
  });

  it("calls a store cheapest only when every saved store has fresh prices for every open item in one currency", () => {
    const { lines, quotes, stores } = completeMultiStoreFixture();
    renderSheet({ openLines: lines, stores, prices: { status: "ready", quotes } });
    expect(screen.getByText(/Valley Foods is cheapest for all 3 items \(\$13\.25\)/)).toBeTruthy();
    expect(screen.getAllByText("Cheapest")).toHaveLength(1);
    for (const age of ["3", "4", "2"]) expect(screen.getByText(`Oldest price: ${age} days old`)).toBeTruthy();
    expect(screen.queryByText("No whole-list winner")).toBeNull();
  });

  it("shows Current store and hides the Use button when every open item is already set to that store", () => {
    const id = idOf("ref-chickpeas");
    const key = identityKey(id);
    const quotes = [
      quote({ id: "q1", key, storeId: HARBOR.placeId, amount: 3 }),
      quote({ id: "q2", key, storeId: CEDAR.placeId, amount: 2.5 }),
    ];
    renderSheet({
      openLines: [line({ id: "l1", identity: id, storePlaceId: HARBOR.placeId })],
      prices: { status: "ready", quotes }, onChooseStore: vi.fn(async () => {}),
    });
    expect(screen.getByText("Current store")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Harbor Market" })).toBeNull();
    expect(screen.getByRole("button", { name: "Use Cedar Grocer" })).toBeTruthy();
    expect(screen.getAllByText("Also moves 1 item you set to another store.")).toHaveLength(1);
  });

  it("handles no saved stores, one store, no prices, stale prices, mixed currency, off and failed read", () => {
    const id = idOf("ref-chickpeas");
    const key = identityKey(id);
    const openLines = [line({ id: "l1", identity: id, needGrams: 500 })];
    const retry = vi.fn();
    const both = [HARBOR, CEDAR];
    const q = (qid: string, storeId: string, amount: number, over: object = {}) =>
      quote({ id: qid, key, storeId, amount, ...over });
    const cases: [SavedStore[], PriceBookState, (string | RegExp)[], (string | RegExp)[], [string, number]?, (() => void)?][] = [
      [[], { status: "ready", quotes: [] }, ["No saved stores yet."], []],
      [[HARBOR], { status: "ready", quotes: [q("q1", HARBOR.placeId, 3)] }, ["Only one saved store.", "$3.00"], ["Cheapest"]],
      [both, { status: "ready", quotes: [] }, ["No prices on file for these items yet."], ["$0.00"], ["No price", 2]],
      [both, { status: "ready", quotes: [q("q-old", HARBOR.placeId, 2, { observedAt: "2026-10-01T10:00:00Z" })] },
        ["Only old prices are on file.", /Only an old price is on file\./], ["$2.00"]],
      [both, { status: "ready", quotes: [q("q-u", HARBOR.placeId, 3), q("q-e", CEDAR.placeId, 2, { currency: "EUR" })] },
        ["Prices are in more than one currency (EUR, USD).", /Priced in EUR, not USD\./], ["Cheapest"]],
      [both, { status: "off", quotes: [] }, ["Store prices are turned off."], [/No prices on file/]],
      [both, { status: "failed", quotes: [] }, ["Store prices could not load."], [/No prices on file/], undefined, retry],
    ];
    for (const [stores, prices, present, absent, count, onRetryPrices] of cases) {
      const r = renderSheet({ openLines, stores, prices, onRetryPrices });
      for (const text of present) expect(screen.getByText(text)).toBeTruthy();
      for (const text of absent) expect(screen.queryByText(text)).toBeNull();
      if (count) expect(screen.getAllByText(count[0])).toHaveLength(count[1]);
      if (onRetryPrices) {
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        expect(onRetryPrices).toHaveBeenCalledTimes(1);
      }
      r.unmount();
    }
  });

  it("shows an error notice and stays open if assigning a chosen store fails", async () => {
    const onClose = vi.fn();
    renderSheet({
      openLines: [line({ id: "l1" })], onClose,
      onChooseStore: vi.fn(async () => { throw new Error("Could not move items right now."); }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Use Harbor Market" }));
    expect(await screen.findByText("Could not move items right now.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
