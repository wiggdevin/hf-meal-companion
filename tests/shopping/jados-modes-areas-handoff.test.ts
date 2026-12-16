// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import RetailerHandoffSheet from "@/components/shopping/RetailerHandoffSheet";
import StoreCompareSheet from "@/components/shopping/StoreCompareSheet";
import StepBudget from "@/components/shopping/build/StepBudget";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { identityKey } from "@/lib/shopping/aggregate";
import { savedAreaCreateSchema, savedAreaDeleteSchema } from "@/lib/shopping/areas";
import { compareStores } from "@/lib/shopping/compare-stores";
import { lineCost, pickQuote, priceList } from "@/lib/shopping/pricing";
import {
  buildRetailerHandoffPayload,
  HANDOFF_NON_ORDER_WARNING,
} from "@/lib/shopping/retailer-handoff";
import type { ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { periodDraft, periodPatch } from "@/lib/shopping/validation";
import {
  STORE_CEDAR,
  STORE_HARBOR,
  STORE_VALLEY,
  SYNTHETIC_AS_OF,
  controlledMultiStoreFixture,
  syntheticIdentity,
  syntheticLine,
  syntheticManualLine,
  syntheticPeriod,
  syntheticQuote,
} from "../fixtures/jados-shopping/basket-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const EMPTY_RULES: ShoppingRuleContext = {
  profile: EMPTY_PROFILE,
  avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() },
  evidence: { status: "ready", preferenceFlags: [], facts: new Map() },
};

describe("Price modes (Save money / Balanced / Premium)", () => {
  it("validates priceMode on periodDraft and periodPatch and preserves strictStore honesty in every mode", () => {
    const base = {
      startDate: "2026-12-14",
      endDate: "2026-12-20",
      timezone: "UTC",
      people: 2,
      mealCoverage: ["dinner"],
      mode: "balanced" as const,
      effort: "standard" as const,
      maxActiveMinutes: null,
      variety: "balanced" as const,
      budgetAmount: 50,
      currency: "USD",
      locale: "US-SYNTH",
      lockMode: "none" as const,
    };

    for (const priceMode of ["save_money", "balanced", "premium"] as const) {
      expect(periodDraft.safeParse({ ...base, priceMode }).success).toBe(true);
      expect(periodPatch.safeParse({ priceMode }).success).toBe(true);
    }
    expect(periodPatch.safeParse({ priceMode: "ultra" }).success).toBe(false);

    // Partial basket (Cedar has 2/3 priced) is NEVER named cheapest in any price mode.
    const { lines, quotes, stores } = controlledMultiStoreFixture();
    for (const priceMode of ["save_money", "balanced", "premium"] as const) {
      const comparison = compareStores({
        period: syntheticPeriod({ priceMode }),
        openLines: lines,
        stores,
        quotes,
        priceMode,
        asOf: SYNTHETIC_AS_OF,
        readComplete: true,
      });
      expect(comparison.priceMode).toBe(priceMode);
      expect(comparison.winner).toBeNull();
      const cedar = comparison.stores.find((s) => s.store.placeId === STORE_CEDAR.placeId)!;
      expect(cedar.complete).toBe(false);
      expect(cedar.completeTotal).toBeNull();
    }

    // In store-neutral pricing, save_money selects the lowest fresh unit cost while balanced prefers newest.
    const id = syntheticIdentity("ref-oats");
    const oatsQuotes = [
      syntheticQuote({
        id: "q-cheaper-older",
        key: identityKey(id),
        storeId: STORE_VALLEY.placeId,
        amount: 3.0,
        quantity: 500,
        unit: "g",
        gramsPerUnit: 500,
        observedAt: "2026-12-08T10:00:00Z",
      }),
      syntheticQuote({
        id: "q-pricier-newer",
        key: identityKey(id),
        storeId: STORE_HARBOR.placeId,
        amount: 5.0,
        quantity: 500,
        unit: "g",
        gramsPerUnit: 500,
        observedAt: "2026-12-11T10:00:00Z",
      }),
    ];
    expect(
      pickQuote(oatsQuotes, {
        key: identityKey(id),
        currency: "USD",
        priceMode: "save_money",
        asOf: SYNTHETIC_AS_OF,
        itemGrams: null,
      }).quote?.id,
    ).toBe("q-cheaper-older");
    expect(
      pickQuote(oatsQuotes, {
        key: identityKey(id),
        currency: "USD",
        priceMode: "balanced",
        asOf: SYNTHETIC_AS_OF,
        itemGrams: null,
      }).quote?.id,
    ).toBe("q-pricier-newer");

    // For a 100 g need, save_money compares actual payable checkout cost ($3 for a 200 g bag beats
    // $10 for a 1 kg bag even though the 1 kg bag has a lower per-gram unit cost).
    const smallNeedLine = syntheticLine({ id: "l-small-oats", name: "Oats", identity: id, needGrams: 100, buyGrams: 100 });
    const packSizeQuotes = [
      syntheticQuote({
        id: "q-bulk-1kg",
        key: identityKey(id),
        storeId: STORE_HARBOR.placeId,
        amount: 10.0,
        quantity: 1000,
        unit: "g",
        gramsPerUnit: 1000,
        observedAt: "2026-12-11T10:00:00Z",
      }),
      syntheticQuote({
        id: "q-small-200g",
        key: identityKey(id),
        storeId: STORE_VALLEY.placeId,
        amount: 3.0,
        quantity: 200,
        unit: "g",
        gramsPerUnit: 200,
        observedAt: "2026-12-09T10:00:00Z",
      }),
    ];
    const smallNeedCost = lineCost({
      line: smallNeedLine,
      quotes: packSizeQuotes,
      currency: "USD",
      priceMode: "save_money",
      asOf: SYNTHETIC_AS_OF,
    });
    expect(smallNeedCost.quoteId).toBe("q-small-200g");
    expect(smallNeedCost.amount).toBe(3);

    // Unknown prices are never fabricated in any mode.
    const unpricedLine = syntheticLine({ id: "l-unknown", name: "Saffron", identity: syntheticIdentity("ref-saffron"), needGrams: 10 });
    for (const priceMode of ["save_money", "balanced", "premium"] as const) {
      const summary = priceList({
        period: { currency: "USD", budgetAmount: 20, priceMode },
        lines: [unpricedLine],
        windows: [],
        quotes: oatsQuotes,
        asOf: SYNTHETIC_AS_OF,
        readComplete: true,
      });
      expect(summary.estimatedCheckoutAmount).toBeNull();
      expect(summary.budgetMet).toBeNull();
      expect(summary.unpricedLines).toBe(1);
    }
  });

  it("renders PriceModeSelector in StepBudget and StoreCompareSheet and persists mode selection", async () => {
    const onChange = vi.fn();
    render(createElement(PriceModeSelector, { value: "balanced", onChange }));
    fireEvent.click(screen.getByRole("button", { name: "Save money" }));
    expect(onChange).toHaveBeenCalledWith("save_money");
    cleanup();

    const onNext = vi.fn();
    render(
      createElement(StepBudget, {
        amount: 75,
        currency: "USD",
        countryCode: "US",
        priceMode: "balanced",
        onNext,
        onSkip: vi.fn(),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Premium" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNext).toHaveBeenCalledWith(75, "USD", "premium");
    cleanup();

    const onChangePriceMode = vi.fn(async () => {});
    const { lines, quotes, stores } = controlledMultiStoreFixture();
    render(
      createElement(StoreCompareSheet, {
        openLines: lines,
        windows: [],
        period: syntheticPeriod({ priceMode: "balanced" }),
        stores,
        prices: { status: "ready", quotes },
        today: SYNTHETIC_AS_OF,
        readComplete: true,
        onChangePriceMode,
        onClose: vi.fn(),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save money" }));
    await waitFor(() => expect(onChangePriceMode).toHaveBeenCalledWith("save_money"));
  });
});

describe("Saved home vs temporary travel areas validation", () => {
  it("validates home and travel area payloads, paired coordinates, and independent erase targets", () => {
    expect(
      savedAreaCreateSchema.safeParse({
        kind: "home",
        label: "Home ZIP",
        query: "94107",
        lat: 37.7623,
        lng: -122.3911,
      }).success,
    ).toBe(true);
    expect(
      savedAreaCreateSchema.safeParse({
        kind: "travel",
        label: "Chicago conference",
        query: "60601",
      }).success,
    ).toBe(true);
    // Rejects partial coordinates.
    expect(
      savedAreaCreateSchema.safeParse({
        kind: "travel",
        label: "Bad coords",
        query: "60601",
        lat: 41.88,
      }).success,
    ).toBe(false);

    // Delete accepts either id OR kind, never neither or both.
    expect(savedAreaDeleteSchema.safeParse({ kind: "travel" }).success).toBe(true);
    expect(savedAreaDeleteSchema.safeParse({ id: "11111111-1111-4111-8111-111111111111" }).success).toBe(true);
    expect(savedAreaDeleteSchema.safeParse({}).success).toBe(false);
    expect(
      savedAreaDeleteSchema.safeParse({
        id: "11111111-1111-4111-8111-111111111111",
        kind: "travel",
      }).success,
    ).toBe(false);
  });
});

describe("Retailer handoff (04b)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("re-checks D4 rules, separates matched vs uncovered items, and never creates an order receipt", () => {
    const peanutRuleContext: ShoppingRuleContext = {
      ...EMPTY_RULES,
      profile: {
        ...EMPTY_PROFILE,
        avoid_allergens: ["peanut"],
      },
      avoid: { refIds: new Set(), names: new Set(["peanut butter"]), foodDbIds: new Set() },
    };

    const lines = [
      syntheticLine({
        id: "l-chickpeas",
        name: "Chickpeas",
        identity: { foodRefId: null, foodDbId: "chickpeas", catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" },
        needGrams: 500,
        buyGrams: 500,
        packageGrams: 500,
      }),
      syntheticLine({
        id: "l-peanuts",
        name: "Peanut butter",
        identity: { foodRefId: null, foodDbId: "peanut-butter", catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "as_purchased" },
        needGrams: 200,
        buyGrams: 200,
      }),
      syntheticManualLine({ id: "l-manual", name: "Paper towels" }),
      syntheticLine({
        id: "l-checked",
        name: "Already in cart",
        identity: { foodRefId: null, foodDbId: "oats", catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" },
        checked: true,
      }),
    ];

    const payload = buildRetailerHandoffPayload({
      periodId: "11111111-1111-4111-8111-111111111111",
      retailerKey: "instacart_handoff",
      channel: "pickup",
      lines,
      ruleContext: peanutRuleContext,
    });

    expect(payload.isOrderReceipt).toBe(false);
    expect(payload.nonOrderWarning).toBe(HANDOFF_NON_ORDER_WARNING);
    expect(payload.matched.map((i) => i.lineId)).toEqual(["l-chickpeas"]);
    expect(payload.uncovered.map((i) => ({ id: i.lineId, reasonCode: i.reasonCode }))).toEqual([
      { id: "l-peanuts", reasonCode: "rule_blocked" },
      { id: "l-manual", reasonCode: "missing_identity" },
    ]);
    // Checked items are excluded from handoff.
    expect(payload.matched.some((i) => i.lineId === "l-checked")).toBe(false);
    expect(payload.uncovered.some((i) => i.lineId === "l-checked")).toBe(false);
    expect(payload.handoffUrl).toContain("https://www.instacart.com/store");
  });

  it("renders RetailerHandoffSheet with explicit non-order warning and matched/uncovered breakdown", async () => {
    const prepareHandoff = vi.fn(async () => ({
      isOrderReceipt: false as const,
      session: {
        id: "22222222-2222-4222-8222-222222222222",
        userId: "33333333-3333-4333-8333-333333333333",
        periodId: "11111111-1111-4111-8111-111111111111",
        retailerKey: "instacart_handoff",
        storePlaceId: null,
        channel: "pickup" as const,
        matchedCount: 1,
        uncoveredCount: 1,
        isOrderReceipt: false as const,
        createdAt: "2026-12-16T10:00:00Z",
      },
      handoff: buildRetailerHandoffPayload({
        periodId: "11111111-1111-4111-8111-111111111111",
        retailerKey: "instacart_handoff",
        channel: "pickup",
        lines: [
          syntheticLine({
            id: "l-1",
            name: "Chickpeas",
            identity: { foodRefId: null, foodDbId: "chickpeas", catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" },
            buyGrams: 500,
            packageGrams: 500,
          }),
          syntheticManualLine({ id: "l-2", name: "Dish soap" }),
        ],
        ruleContext: EMPTY_RULES,
      }),
    }));

    render(
      createElement(RetailerHandoffSheet, {
        periodId: "11111111-1111-4111-8111-111111111111",
        stores: [STORE_HARBOR],
        prepareHandoff,
        onClose: vi.fn(),
      }),
    );

    const dialog = screen.getByRole("dialog", { name: "Retailer handoff" });
    expect(within(dialog).getByText(/never places an order/i)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Prepare handoff" }));
    await waitFor(() => expect(prepareHandoff).toHaveBeenCalledTimes(1));

    expect(await within(dialog).findByText("1 matched")).toBeTruthy();
    expect(within(dialog).getByText("1 uncovered")).toBeTruthy();
    expect(within(dialog).getByText("No order placed")).toBeTruthy();
    expect(within(dialog).getByText("Chickpeas")).toBeTruthy();
    expect(within(dialog).getByText("Dish soap")).toBeTruthy();
  });

  it("blocks unsupported channel handoff URL generation and warns in RetailerHandoffSheet", () => {
    const unsupported = buildRetailerHandoffPayload({
      periodId: "11111111-1111-4111-8111-111111111111",
      retailerKey: "instacart_handoff",
      channel: "in_store",
      lines: [
        syntheticLine({
          id: "l-1",
          name: "Chickpeas",
          identity: { foodRefId: null, foodDbId: "chickpeas", catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" },
          buyGrams: 500,
          packageGrams: 500,
        }),
      ],
      ruleContext: EMPTY_RULES,
    });
    expect(unsupported.channelSupported).toBe(false);
    expect(unsupported.handoffUrl).toBeNull();
    expect(unsupported.availabilityNotice).toMatch(/does not support in store handoff/i);

    const prepareHandoff = vi.fn();
    render(
      createElement(RetailerHandoffSheet, {
        periodId: "11111111-1111-4111-8111-111111111111",
        stores: [],
        prepareHandoff,
        onClose: vi.fn(),
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Retailer handoff" });
    // Instacart disables In-store directly.
    expect((within(dialog).getByRole("button", { name: "In-store" }) as HTMLButtonElement).disabled).toBe(true);

    // Switch to Walmart -> select In-store -> switch back to Instacart -> warning + disabled Prepare.
    fireEvent.click(within(dialog).getByRole("button", { name: "Walmart" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "In-store" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Instacart" }));
    expect(within(dialog).getByText(/Instacart does not support in-store handoff/i)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Prepare handoff" }) as HTMLButtonElement).disabled).toBe(true);
    expect(prepareHandoff).not.toHaveBeenCalled();
  });
});
