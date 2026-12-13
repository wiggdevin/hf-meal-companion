import { describe, expect, it } from "vitest";
import { aggregateShopping, identityKey, type RecipeUse } from "@/lib/shopping/aggregate";
import { lineCost, meterWords, pickQuote, priceList, STALE_AFTER_DAYS } from "@/lib/shopping/pricing";
import { lineValue, pantrySavings } from "@/lib/shopping/value";
import { periodDraft } from "@/lib/shopping/validation";
import {
  STORE_CEDAR,
  STORE_HARBOR,
  STORE_VALLEY,
  SYNTHETIC_AS_OF,
  controlledMultiStoreFixture,
  syntheticIdentity,
  syntheticIdentityFor,
  syntheticLine,
  syntheticManualLine,
  syntheticPeriod,
  syntheticQuote,
  syntheticRecipe,
} from "../fixtures/jados-shopping/basket-fixture";

describe("JADOS shopping: stale, missing and unknown prices", () => {
  const chickpeasId = syntheticIdentity("ref-chickpeas");
  const pepperId = syntheticIdentity("ref-bell-pepper", { foodDbId: "bell-pepper-red" });
  const oilId = syntheticIdentity("ref-olive-oil", { foodDbId: "olive-oil" });

  it("excludes stale (>30d), missing and unknown quotes from totals and savings, showing lower bound and matched/total", () => {
    const lines = [
      syntheticLine({ id: "l-fresh", name: "Chickpeas", identity: chickpeasId, needGrams: 1000, confirmedStockGrams: 500 }),
      syntheticLine({ id: "l-stale", name: "Red bell pepper", identity: pepperId, needGrams: 300, confirmedStockGrams: 150 }),
      syntheticLine({ id: "l-missing", name: "Olive oil", identity: oilId, needGrams: 200, confirmedStockGrams: 100 }),
      syntheticManualLine({ id: "l-manual-unknown", name: "Wax paper" }),
    ];

    // Chickpeas: fresh (2 days old) -> net 500 g = 1 x $4.00 = $4.00 (without stock: 2 x $4.00 = $8.00, saved $4.00)
    // Pepper: stale (31 days old, > STALE_AFTER_DAYS) -> excluded from total and savings
    // Oil: missing -> excluded from total and savings
    // Wax paper: manual with no quote -> excluded from total, keeps list incomplete
    const quotes = [
      syntheticQuote({
        id: "q-fresh",
        key: identityKey(chickpeasId),
        basis: "package",
        amount: 4,
        quantity: 500,
        unit: "g",
        gramsPerUnit: 500,
        observedAt: "2026-12-10T10:00:00Z",
      }),
      syntheticQuote({
        id: "q-stale",
        key: identityKey(pepperId),
        basis: "each",
        amount: 1.5,
        quantity: 1,
        unit: "each",
        gramsPerUnit: null,
        observedAt: "2026-11-11T10:00:00Z", // 31 days before 2026-12-12
      }),
    ];

    expect(STALE_AFTER_DAYS).toBe(30);
    expect(pickQuote(quotes, {
      key: identityKey(pepperId), currency: "USD", asOf: SYNTHETIC_AS_OF, itemGrams: 119,
    })).toEqual({ quote: null, staleOnly: true, incompatible: false });

    const underBudget = priceList({
      period: { currency: "USD", budgetAmount: 25 },
      lines,
      windows: [],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(underBudget).toMatchObject({
      requiredLines: 4,
      pricedLines: 1,
      unpricedLines: 3,
      staleLines: 1,
      knownSubtotal: 4,
      estimatedCheckoutAmount: null,
      budgetMet: null,
      overBudgetAtLeast: null,
    });
    expect(meterWords(underBudget)).toBe("Known so far $4.00 of $25.00 · 3 not priced · any store");

    // When known subtotal alone exceeds budget, report lower-bound overage and matched/total count.
    const overBudget = priceList({
      period: { currency: "USD", budgetAmount: 3 },
      lines,
      windows: [],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(overBudget).toMatchObject({
      estimatedCheckoutAmount: null,
      budgetMet: null,
      overBudgetAtLeast: 1,
    });
    expect(meterWords(overBudget)).toBe("Over budget by at least $1.00 · 1 of 4 priced · any store");

    // Stale and missing quotes are excluded from pantry savings too.
    const saved = pantrySavings({ lines, quotes, currency: "USD", asOf: SYNTHETIC_AS_OF });
    expect(saved).toEqual({ amount: 4, pricedLines: 1, unpricedLines: 2 });
  });

  it("never claims a complete total or under-budget verdict when readComplete is false", () => {
    const line = syntheticLine({ id: "l1", name: "Chickpeas", identity: chickpeasId, needGrams: 500 });
    const quote = syntheticQuote({ key: identityKey(chickpeasId), amount: 3, gramsPerUnit: 500 });
    const partialRead = priceList({
      period: { currency: "USD", budgetAmount: 10 },
      lines: [line],
      windows: [],
      quotes: [quote],
      asOf: SYNTHETIC_AS_OF,
      readComplete: false,
    });
    expect(partialRead.estimatedCheckoutAmount).toBeNull();
    expect(partialRead.budgetMet).toBeNull();
    expect(partialRead.knownSubtotal).toBe(3);
    expect(meterWords(partialRead)).toContain("list not fully read");
  });

  it("JD-003 respects a line's explicit storePlaceId in store-neutral pricing and value lookups", () => {
    // Chickpeas are explicitly assigned to Harbor Market ($2.50/500 g, observed Dec 10),
    // while Cedar Grocer has a newer quote ($2.00/500 g, observed Dec 11).
    // When pricing the list store-neutrally (no session storeId), Harbor Market's quote must win.
    const eggId = syntheticIdentity("ref-eggs", { foodDbId: "egg-whole-large" });
    const line = syntheticLine({
      id: "l-harbor-eggs",
      name: "Eggs",
      identity: eggId,
      needGrams: 500,
      confirmedStockGrams: 250,
      storePlaceId: STORE_HARBOR.placeId,
    });
    const quotes = [
      syntheticQuote({
        id: "q-harbor",
        key: identityKey(eggId),
        storeId: STORE_HARBOR.placeId,
        storeName: STORE_HARBOR.name,
        basis: "package",
        amount: 6.0,
        quantity: 500,
        unit: "g",
        gramsPerUnit: 500,
        observedAt: "2026-12-09T10:00:00Z",
      }),
      syntheticQuote({
        id: "q-cedar-newer",
        key: identityKey(eggId),
        storeId: STORE_CEDAR.placeId,
        storeName: STORE_CEDAR.name,
        basis: "package",
        amount: 4.0,
        quantity: 500,
        unit: "g",
        gramsPerUnit: 500,
        observedAt: "2026-12-11T10:00:00Z",
      }),
    ];

    const direct = lineCost({ line, quotes, currency: "USD", asOf: SYNTHETIC_AS_OF });
    expect(direct.quoteId).toBe("q-harbor");
    expect(direct.amount).toBe(6);

    const summary = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines: [line],
      windows: [],
      quotes,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(summary.lineCost[line.id].quoteId).toBe("q-harbor");
    expect(summary.estimatedCheckoutAmount).toBe(6);

    // Value table uses the line's assigned store too ($6 / 500 g = $1.20 / 100 g, not Cedar's $0.80).
    const val = lineValue({ line, quotes, currency: "USD", asOf: SYNTHETIC_AS_OF });
    expect(val.per100g).toBeCloseTo(1.2, 6);

    // An explicit session storeId (e.g. Shop mode physically inside Cedar) still takes priority.
    const inCedar = lineCost({
      line,
      quotes,
      currency: "USD",
      storeId: STORE_CEDAR.placeId,
      asOf: SYNTHETIC_AS_OF,
    });
    expect(inCedar.quoteId).toBe("q-cedar-newer");
    expect(inCedar.amount).toBe(4);
  });

  it.fails("JD-010 rejects stale quotes, zero-dollar quotes and unpriced manual lines in aggregateShopping.price", () => {
    // Legacy aggregateShopping.price (active when PRICE_BOOK_ENABLED is off) accepts a 2020 stale
    // quote, accepts a $0 quote, and ignores unpriced manual lines when declaring budgetMet: true.
    const use: RecipeUse = {
      recipe: syntheticRecipe({
        ingredients: [
          syntheticRecipe().ingredients[0],
        ],
      }),
      localDate: "2026-12-14",
      slotId: "meal-3",
      servingsConsumed: 2,
      batchId: "b1",
    };
    const res = aggregateShopping(syntheticPeriod({ budgetAmount: 20 }), [use], {
      identityFor: syntheticIdentityFor,
      existingLines: [syntheticManualLine({ id: "m1", name: "Unpriced manual item" })],
      prices: [
        {
          identity: syntheticIdentity("ref-chickpeas"),
          packageGrams: 500,
          amount: 0,
          currency: "USD",
          locale: "US-SYNTH",
          source: "manual",
          observedAt: "2020-01-01",
        },
      ],
    });
    expect(res.price.estimatedCheckoutAmount).toBeNull();
    expect(res.price.budgetMet).toBeNull();
  });
});

describe("JADOS shopping: Save money / Balanced / Premium mode capability check", () => {
  it("records that ShoppingPeriod.mode only supports simple|balanced (no Save money/Balanced/Premium modes exist yet)", () => {
    const base = {
      startDate: "2026-12-14",
      endDate: "2026-12-20",
      timezone: "UTC",
      people: 2,
      mealCoverage: ["dinner"],
      effort: "standard" as const,
      maxActiveMinutes: null,
      variety: "balanced" as const,
      budgetAmount: 60,
      currency: "USD",
      locale: "US-SYNTH",
      lockMode: "none" as const,
    };

    expect(periodDraft.safeParse({ ...base, mode: "simple" }).success).toBe(true);
    expect(periodDraft.safeParse({ ...base, mode: "balanced" }).success).toBe(true);
    expect(periodDraft.safeParse({ ...base, mode: "save_money" }).success).toBe(false);
    expect(periodDraft.safeParse({ ...base, mode: "premium" }).success).toBe(false);

    // Controlled fixture has Harbor ($16.50 complete), Cedar (partial 2/3), Valley ($13.25 complete).
    const { lines, quotes } = controlledMultiStoreFixture();
    const harbor = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines, windows: [], quotes, storeId: STORE_HARBOR.placeId, asOf: SYNTHETIC_AS_OF, readComplete: true,
    });
    const valley = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines, windows: [], quotes, storeId: STORE_VALLEY.placeId, asOf: SYNTHETIC_AS_OF, readComplete: true,
    });
    expect(harbor.estimatedCheckoutAmount).toBe(16.5);
    expect(valley.estimatedCheckoutAmount).toBe(13.25);
  });
});
