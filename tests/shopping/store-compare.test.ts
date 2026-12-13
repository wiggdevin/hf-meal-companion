import { describe, expect, it } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import { compareStores, formatQuoteAge } from "@/lib/shopping/compare-stores";
import { STALE_AFTER_DAYS } from "@/lib/shopping/pricing";
import {
  STORE_CEDAR,
  STORE_HARBOR,
  STORE_VALLEY,
  SYNTHETIC_AS_OF,
  controlledMultiStoreFixture,
  syntheticIdentity,
  syntheticLine,
  syntheticManualLine,
  syntheticQuote,
} from "../fixtures/jados-shopping/basket-fixture";

describe("compareStores (JD-007)", () => {
  it("never borrows another store's quote or a store-less quote (strictStore isolation)", () => {
    const chickpeasId = syntheticIdentity("ref-chickpeas");
    const line = syntheticLine({ id: "l1", name: "Chickpeas", identity: chickpeasId, needGrams: 500 });
    const quotes = [
      syntheticQuote({
        id: "q-harbor",
        key: identityKey(chickpeasId),
        storeId: STORE_HARBOR.placeId,
        storeName: STORE_HARBOR.name,
        amount: 3.0,
        gramsPerUnit: 500,
      }),
      syntheticQuote({
        id: "q-storeless",
        key: identityKey(chickpeasId),
        storeId: null,
        storeName: null,
        amount: 1.5,
        gramsPerUnit: 500,
      }),
    ];

    const result = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [line],
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });

    const harbor = result.stores.find((s) => s.store.placeId === STORE_HARBOR.placeId)!;
    const cedar = result.stores.find((s) => s.store.placeId === STORE_CEDAR.placeId)!;

    expect(harbor.pricedLines).toBe(1);
    expect(harbor.completeTotal).toBe(3);
    expect(cedar.pricedLines).toBe(0);
    expect(cedar.knownSubtotal).toBeNull();
    expect(cedar.completeTotal).toBeNull();
    expect(cedar.missingLines).toEqual([
      { lineId: "l1", name: "Chickpeas", reason: "No price on file.", stale: false, otherCurrencies: [] },
    ]);
    expect(result.winner).toBeNull();
  });

  it("names a cheapest store only when every compared store has fresh prices for every line in one currency", () => {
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
        observedAt: "2026-12-08T10:00:00Z", // 4 days before 2026-12-12
      }),
    ];

    // Harbor: $16.50 (oldest 2d), Cedar: $15.00 (oldest 4d), Valley: $13.25 (oldest 3d)
    const result = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: lines,
      stores,
      quotes: completeQuotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });

    expect(result.winner).toEqual({
      kind: "cheapest",
      storeId: STORE_VALLEY.placeId,
      storeName: STORE_VALLEY.name,
      total: 13.25,
      savingsVsNext: 1.75,
    });
    expect(result.stores.map((s) => s.store.placeId)).toEqual([
      STORE_VALLEY.placeId,
      STORE_CEDAR.placeId,
      STORE_HARBOR.placeId,
    ]);
    expect(result.stores[0].oldestQuoteDays).toBe(3);
    expect(result.stores[1].oldestQuoteDays).toBe(4);
    expect(result.stores[2].oldestQuoteDays).toBe(2);
    expect(formatQuoteAge(0)).toBe("Oldest price: today");
    expect(formatQuoteAge(1)).toBe("Oldest price: 1 day old");
    expect(formatQuoteAge(4)).toBe("Oldest price: 4 days old");
    expect(formatQuoteAge(null)).toBe("No fresh prices used");
  });

  it("reports a tie rather than picking one winner when complete stores tie for lowest", () => {
    const id = syntheticIdentity("ref-oats");
    const line = syntheticLine({ id: "l-oats", name: "Oats", identity: id, needGrams: 500 });
    const quotes = [
      syntheticQuote({ id: "q1", key: identityKey(id), storeId: STORE_HARBOR.placeId, amount: 4, gramsPerUnit: 500 }),
      syntheticQuote({ id: "q2", key: identityKey(id), storeId: STORE_CEDAR.placeId, amount: 4, gramsPerUnit: 500 }),
    ];

    const result = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [line],
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });

    expect(result.winner).toEqual({
      kind: "tied",
      storeIds: [STORE_CEDAR.placeId, STORE_HARBOR.placeId],
      storeNames: [STORE_CEDAR.name, STORE_HARBOR.name],
      total: 4,
    });
  });

  it("never calls a partial basket cheapest and compares only the lines all stores price", () => {
    // Harbor ($16.50, 3/3), Valley ($13.25, 3/3), Cedar (At least $7.00, 2/3, missing Olive oil)
    const { lines, quotes, stores } = controlledMultiStoreFixture();

    const result = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: lines,
      stores,
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });

    expect(result.winner).toBeNull();
    // Complete stores sort before the partial basket so Cedar ($7 partial) never outranks complete baskets.
    expect(result.stores.map((s) => s.store.placeId)).toEqual([
      STORE_VALLEY.placeId,
      STORE_HARBOR.placeId,
      STORE_CEDAR.placeId,
    ]);
    const cedar = result.stores[2];
    expect(cedar.pricedLines).toBe(2);
    expect(cedar.totalLines).toBe(3);
    expect(cedar.knownSubtotal).toBe(7);
    expect(cedar.complete).toBe(false);
    expect(cedar.completeTotal).toBeNull();
    expect(cedar.missingLines.map((m) => m.name)).toEqual(["Olive oil"]);

    expect(result.sharedLines).toEqual([
      { lineId: "l-chickpeas", name: "Chickpeas" },
      { lineId: "l-pepper", name: "Red bell pepper" },
    ]);
    expect(result.sharedRanking).toEqual([
      { storeId: STORE_CEDAR.placeId, storeName: STORE_CEDAR.name, subtotal: 7 },
      { storeId: STORE_VALLEY.placeId, storeName: STORE_VALLEY.name, subtotal: 8.25 },
      { storeId: STORE_HARBOR.placeId, storeName: STORE_HARBOR.name, subtotal: 9.5 },
    ]);
  });

  it("excludes stale quotes (>30 days) from totals, shared lines and winners", () => {
    const id = syntheticIdentity("ref-chickpeas");
    const line = syntheticLine({ id: "l1", name: "Chickpeas", identity: id, needGrams: 500 });
    const quotes = [
      syntheticQuote({
        id: "q-harbor-fresh",
        key: identityKey(id),
        storeId: STORE_HARBOR.placeId,
        amount: 3.5,
        gramsPerUnit: 500,
        observedAt: "2026-12-10T10:00:00Z",
      }),
      syntheticQuote({
        id: "q-cedar-stale",
        key: identityKey(id),
        storeId: STORE_CEDAR.placeId,
        amount: 1.0,
        gramsPerUnit: 500,
        observedAt: "2026-11-11T10:00:00Z", // 31 days > STALE_AFTER_DAYS
      }),
    ];

    expect(STALE_AFTER_DAYS).toBe(30);
    const result = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [line],
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });

    expect(result.winner).toBeNull();
    expect(result.hasStalePrices).toBe(true);
    expect(result.sharedLines).toEqual([]);
    const cedar = result.stores.find((s) => s.store.placeId === STORE_CEDAR.placeId)!;
    expect(cedar.pricedLines).toBe(0);
    expect(cedar.knownSubtotal).toBeNull();
    expect(cedar.staleLines).toBe(1);
    expect(cedar.missingLines[0]).toMatchObject({
      name: "Chickpeas",
      stale: true,
      reason: "Only an old price is on file.",
    });
  });

  it("detects mixed currencies and never names a whole-list winner across currencies", () => {
    const chickpeasId = syntheticIdentity("ref-chickpeas");
    const oatsId = syntheticIdentity("ref-oats");
    const lines = [
      syntheticLine({ id: "l1", name: "Chickpeas", identity: chickpeasId, needGrams: 500 }),
      syntheticLine({ id: "l2", name: "Oats", identity: oatsId, needGrams: 500 }),
    ];
    const quotes = [
      syntheticQuote({ id: "q1", key: identityKey(chickpeasId), storeId: STORE_HARBOR.placeId, amount: 3, gramsPerUnit: 500, currency: "USD" }),
      syntheticQuote({ id: "q2", key: identityKey(oatsId), storeId: STORE_HARBOR.placeId, amount: 4, gramsPerUnit: 500, currency: "USD" }),
      syntheticQuote({ id: "q3", key: identityKey(chickpeasId), storeId: STORE_CEDAR.placeId, amount: 2.5, gramsPerUnit: 500, currency: "USD" }),
      syntheticQuote({ id: "q4", key: identityKey(oatsId), storeId: STORE_CEDAR.placeId, amount: 3.5, gramsPerUnit: 500, currency: "EUR" }),
    ];

    const withListCurrency = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: lines,
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(withListCurrency.mixedCurrency).toBe(true);
    expect(withListCurrency.currencies).toEqual(["EUR", "USD"]);
    expect(withListCurrency.winner).toBeNull();
    const cedar = withListCurrency.stores.find((s) => s.store.placeId === STORE_CEDAR.placeId)!;
    expect(cedar.missingLines[0]).toMatchObject({
      name: "Oats",
      reason: "Priced in EUR, not USD.",
      otherCurrencies: ["EUR"],
    });
    // Still compares the 1 line both stores price in USD.
    expect(withListCurrency.sharedLines).toEqual([{ lineId: "l1", name: "Chickpeas" }]);

    // Without a list currency, mixed currencies produce no combined subtotals and no winner.
    const noListCurrency = compareStores({
      period: { currency: null, budgetAmount: null },
      openLines: lines,
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(noListCurrency.mixedCurrency).toBe(true);
    expect(noListCurrency.currency).toBeNull();
    expect(noListCurrency.winner).toBeNull();
    expect(noListCurrency.sharedLines).toEqual([]);
  });

  it("handles zero stores, one store, partial list reads and zero-net pantry-covered lines honestly", () => {
    const id = syntheticIdentity("ref-chickpeas");
    const line = syntheticLine({ id: "l1", name: "Chickpeas", identity: id, needGrams: 500 });
    const covered = syntheticLine({ id: "l2", name: "Rice", identity: syntheticIdentity("ref-rice"), needGrams: 500, confirmedStockGrams: 500 });
    const quote = syntheticQuote({ id: "q1", key: identityKey(id), storeId: STORE_HARBOR.placeId, amount: 3, gramsPerUnit: 500 });

    const noStores = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [line, covered],
      stores: [],
      quotes: [quote],
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(noStores.stores).toEqual([]);
    expect(noStores.totalLines).toBe(1); // covered line needs 0 g
    expect(noStores.winner).toBeNull();

    const oneStore = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [line],
      stores: [STORE_HARBOR],
      quotes: [quote],
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(oneStore.stores).toHaveLength(1);
    expect(oneStore.stores[0].completeTotal).toBe(3);
    expect(oneStore.winner).toBeNull();

    const partialRead = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [line],
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes: [
        quote,
        syntheticQuote({ id: "q2", key: identityKey(id), storeId: STORE_CEDAR.placeId, amount: 2.5, gramsPerUnit: 500 }),
      ],
      asOf: SYNTHETIC_AS_OF,
      readComplete: false,
    });
    expect(partialRead.winner).toBeNull();
    expect(partialRead.stores.every((s) => !s.complete && s.completeTotal === null)).toBe(true);
  });

  it("keeps unpriced manual lines as unknown (never 0) and prevents a false cheapest winner", () => {
    const id = syntheticIdentity("ref-chickpeas");
    const planLine = syntheticLine({ id: "l1", name: "Chickpeas", identity: id, needGrams: 500 });
    const manual = syntheticManualLine({ id: "m1", name: "Foil" });
    const quotes = [
      syntheticQuote({ id: "q1", key: identityKey(id), storeId: STORE_HARBOR.placeId, amount: 3, gramsPerUnit: 500 }),
      syntheticQuote({ id: "q2", key: identityKey(id), storeId: STORE_CEDAR.placeId, amount: 2, gramsPerUnit: 500 }),
    ];

    const result = compareStores({
      period: { currency: "USD", budgetAmount: null },
      openLines: [planLine, manual],
      stores: [STORE_HARBOR, STORE_CEDAR],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });

    expect(result.winner).toBeNull();
    expect(result.sharedLines).toEqual([{ lineId: "l1", name: "Chickpeas" }]);
    expect(result.stores.every((s) => s.pricedLines === 1 && s.totalLines === 2 && !s.complete)).toBe(true);
  });
});
