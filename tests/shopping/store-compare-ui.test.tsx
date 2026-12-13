// @vitest-environment jsdom
/**
 * Store comparison UI (JADOS 04a / JD-007): renders the real ShoppingList and on-demand
 * StoreCompareSheet across complete, partial, stale, mixed-currency, empty, off, failed and
 * deliberate-selection states.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ShoppingList, { type ShopConfig, type ShoppingListActions } from "@/components/ShoppingList";
import StoreCompareSheet from "@/components/shopping/StoreCompareSheet";
import { identityKey } from "@/lib/shopping/aggregate";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";
import {
  STORE_CEDAR,
  STORE_HARBOR,
  STORE_VALLEY,
  SYNTHETIC_AS_OF,
  controlledMultiStoreFixture,
  syntheticIdentity,
  syntheticLine,
  syntheticPeriod,
  syntheticQuote,
} from "../fixtures/jados-shopping/basket-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const listActions = (over: Partial<ShoppingListActions> = {}): ShoppingListActions => ({
  setChecked: vi.fn(async () => {}),
  removeLine: vi.fn(async () => {}),
  patchLine: vi.fn(async () => {}),
  confirmPantry: vi.fn(async () => {}),
  ...over,
});

const shopConfig = (over: Partial<ShopConfig> = {}): ShopConfig => ({
  windows: [],
  prices: { status: "ready", quotes: [] },
  period: syntheticPeriod(),
  readComplete: true,
  stores: [STORE_HARBOR, STORE_CEDAR],
  today: SYNTHETIC_AS_OF,
  recordQuote: vi.fn(),
  removeQuote: vi.fn(),
  setCurrency: vi.fn(),
  ...over,
});

describe("ShoppingList + StoreCompareSheet", () => {
  it("keeps comparison one tap away (not open by default) and preserves explicit store selections until chosen", async () => {
    const { lines, quotes, stores } = controlledMultiStoreFixture();
    const assigned = lines.map((line, index) =>
      index === 0 ? { ...line, storePlaceId: STORE_HARBOR.placeId } : line,
    );
    const actions = listActions();

    render(
      <ShoppingList
        title="Synthetic week"
        lines={assigned}
        actions={actions}
        shop={shopConfig({ stores, prices: { status: "ready", quotes } })}
      />,
    );

    // Not open by default.
    expect(screen.queryByRole("dialog", { name: "Compare stores" })).toBeNull();

    // One tap opens the sheet on demand.
    fireEvent.click(screen.getByRole("button", { name: "Compare stores" }));
    const dialog = await screen.findByRole("dialog", { name: "Compare stores" });

    // Opening never changes explicit store selections.
    expect(actions.patchLine).not.toHaveBeenCalled();
    expect(within(dialog).getByText("1 of 3 set here")).toBeTruthy();

    // Honest partial-basket copy: no whole-list winner, shared 2 of 3 items, Cedar shows "At least $7.00".
    expect(within(dialog).getByText("No whole-list winner")).toBeTruthy();
    expect(within(dialog).getByText(/Compared on the same 2 of 3 items priced at all 3 stores/i)).toBeTruthy();
    expect(within(dialog).getByText("At least $7.00")).toBeTruthy();
    expect(within(dialog).getByText("2 of 3 priced")).toBeTruthy();
    expect(within(dialog).getByText("Oldest price: 1 day old")).toBeTruthy();
    expect(within(dialog).getByText("Olive oil")).toBeTruthy();
    expect(within(dialog).queryByText("Cheapest")).toBeNull();
    expect(within(dialog).getByText(/Taxes, fees, and travel are not included/i)).toBeTruthy();

    // Deliberate tap assigns all open lines not already set to Valley Foods.
    fireEvent.click(within(dialog).getByRole("button", { name: "Use Valley Foods" }));
    await waitFor(() => expect(actions.patchLine).toHaveBeenCalledTimes(3));
    expect(actions.patchLine).toHaveBeenCalledWith(
      expect.objectContaining({ id: "l-chickpeas" }),
      { storePlaceId: STORE_VALLEY.placeId },
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Compare stores" })).toBeNull());
  });

  it("calls a store cheapest only when every saved store has fresh prices for every open item in one currency", () => {
    const { lines, quotes, stores } = controlledMultiStoreFixture();
    const oilId = lines[2].identity!;
    const completeQuotes = [
      ...quotes,
      syntheticQuote({
        id: "q-cedar-oil",
        key: identityKey(oilId),
        storeId: STORE_CEDAR.placeId,
        storeName: STORE_CEDAR.name,
        basis: "package",
        amount: 8.0,
        quantity: 500,
        unit: "g",
        gramsPerUnit: 500,
        observedAt: "2026-12-08T10:00:00Z",
      }),
    ];

    render(
      <StoreCompareSheet
        openLines={lines}
        windows={[]}
        period={syntheticPeriod()}
        stores={stores}
        prices={{ status: "ready", quotes: completeQuotes }}
        today={SYNTHETIC_AS_OF}
        readComplete
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Valley Foods is cheapest for all 3 items \(\$13\.25\)/)).toBeTruthy();
    expect(screen.getAllByText("Cheapest")).toHaveLength(1);
    expect(screen.getByText("Oldest price: 3 days old")).toBeTruthy();
    expect(screen.getByText("Oldest price: 4 days old")).toBeTruthy();
    expect(screen.getByText("Oldest price: 2 days old")).toBeTruthy();
    expect(screen.queryByText("No whole-list winner")).toBeNull();
  });

  it("shows Current store and hides the Use button when every open item is already set to that store", () => {
    const id = syntheticIdentity("ref-chickpeas");
    const line = syntheticLine({ id: "l1", name: "Chickpeas", identity: id, storePlaceId: STORE_HARBOR.placeId });
    const quotes = [
      syntheticQuote({ id: "q1", key: identityKey(id), storeId: STORE_HARBOR.placeId, amount: 3, gramsPerUnit: 500 }),
      syntheticQuote({ id: "q2", key: identityKey(id), storeId: STORE_CEDAR.placeId, amount: 2.5, gramsPerUnit: 500 }),
    ];

    render(
      <StoreCompareSheet
        openLines={[line]}
        windows={[]}
        period={syntheticPeriod()}
        stores={[STORE_HARBOR, STORE_CEDAR]}
        prices={{ status: "ready", quotes }}
        today={SYNTHETIC_AS_OF}
        readComplete
        onChooseStore={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText("Current store")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Harbor Market" })).toBeNull();
    expect(screen.getByRole("button", { name: "Use Cedar Grocer" })).toBeTruthy();
    // The tap would change a store the person chose, so the sheet says so first.
    expect(screen.getAllByText("Also moves 1 item you set to another store.")).toHaveLength(1);
  });

  it("handles no saved stores, one store, no prices, stale prices, mixed currency, off and failed read", () => {
    const id = syntheticIdentity("ref-chickpeas");
    const lines: ShoppingLine[] = [syntheticLine({ id: "l1", name: "Chickpeas", identity: id, needGrams: 500 })];
    const renderState = (props: {
      stores?: SavedStore[];
      prices: PriceBookState;
      readComplete?: boolean;
      onRetryPrices?: () => void;
    }) =>
      render(
        <StoreCompareSheet
          openLines={lines}
          windows={[]}
          period={syntheticPeriod()}
          stores={props.stores ?? [STORE_HARBOR, STORE_CEDAR]}
          prices={props.prices}
          today={SYNTHETIC_AS_OF}
          readComplete={props.readComplete ?? true}
          onRetryPrices={props.onRetryPrices}
          onClose={vi.fn()}
        />,
      );

    // 1. No saved stores
    const r1 = renderState({ stores: [], prices: { status: "ready", quotes: [] } });
    expect(screen.getByText("No saved stores yet.")).toBeTruthy();
    r1.unmount();

    // 2. One saved store
    const r2 = renderState({
      stores: [STORE_HARBOR],
      prices: {
        status: "ready",
        quotes: [syntheticQuote({ id: "q1", key: identityKey(id), storeId: STORE_HARBOR.placeId, amount: 3, gramsPerUnit: 500 })],
      },
    });
    expect(screen.getByText("Only one saved store.")).toBeTruthy();
    expect(screen.getByText("$3.00")).toBeTruthy();
    expect(screen.queryByText("Cheapest")).toBeNull();
    r2.unmount();

    // 3. No prices (never treats unknown as $0)
    const r3 = renderState({ prices: { status: "ready", quotes: [] } });
    expect(screen.getByText("No prices on file for these items yet.")).toBeTruthy();
    expect(screen.getAllByText("No price")).toHaveLength(2);
    expect(screen.queryByText("$0.00")).toBeNull();
    r3.unmount();

    // 4. Stale prices (> 30 days)
    const r4 = renderState({
      prices: {
        status: "ready",
        quotes: [
          syntheticQuote({
            id: "q-old",
            key: identityKey(id),
            storeId: STORE_HARBOR.placeId,
            amount: 2.0,
            gramsPerUnit: 500,
            observedAt: "2026-10-01T10:00:00Z",
          }),
        ],
      },
    });
    expect(screen.getByText("Only old prices are on file.")).toBeTruthy();
    expect(screen.getByText(/Only an old price is on file\./)).toBeTruthy();
    expect(screen.queryByText("$2.00")).toBeNull();
    r4.unmount();

    // 5. Mixed currency
    const r5 = renderState({
      prices: {
        status: "ready",
        quotes: [
          syntheticQuote({ id: "q-usd", key: identityKey(id), storeId: STORE_HARBOR.placeId, amount: 3, gramsPerUnit: 500, currency: "USD" }),
          syntheticQuote({ id: "q-eur", key: identityKey(id), storeId: STORE_CEDAR.placeId, amount: 2, gramsPerUnit: 500, currency: "EUR" }),
        ],
      },
    });
    expect(screen.getByText("Prices are in more than one currency (EUR, USD).")).toBeTruthy();
    expect(screen.getByText(/Priced in EUR, not USD\./)).toBeTruthy();
    expect(screen.queryByText("Cheapest")).toBeNull();
    r5.unmount();

    // 6. Price feature switched off
    const r6 = renderState({ prices: { status: "off", quotes: [] } });
    expect(screen.getByText("Store prices are turned off.")).toBeTruthy();
    expect(screen.queryByText(/No prices on file/)).toBeNull();
    r6.unmount();

    // 7. Failed read (distinct from "no prices") with working Retry
    const retry = vi.fn();
    const r7 = renderState({ prices: { status: "failed", quotes: [] }, onRetryPrices: retry });
    expect(screen.getByText("Store prices could not load.")).toBeTruthy();
    expect(screen.queryByText(/No prices on file/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
    r7.unmount();
  });

  it("shows an error notice and stays open if assigning a chosen store fails", async () => {
    const id = syntheticIdentity("ref-chickpeas");
    const line = syntheticLine({ id: "l1", name: "Chickpeas", identity: id });
    const onClose = vi.fn();

    render(
      <StoreCompareSheet
        openLines={[line]}
        windows={[]}
        period={syntheticPeriod()}
        stores={[STORE_HARBOR, STORE_CEDAR]}
        prices={{ status: "ready", quotes: [] }}
        today={SYNTHETIC_AS_OF}
        readComplete
        onChooseStore={vi.fn(async () => {
          throw new Error("Could not move items right now.");
        })}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Use Harbor Market" }));
    expect(await screen.findByText("Could not move items right now.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
