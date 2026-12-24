// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import RetailerHandoffSheet from "@/components/shopping/RetailerHandoffSheet";
import StoreCompareSheet from "@/components/shopping/StoreCompareSheet";
import StepBudget from "@/components/shopping/build/StepBudget";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { identityKey } from "@/lib/shopping/aggregate";
import { savedAreaCreateSchema, savedAreaDeleteSchema } from "@/lib/shopping/areas";
import { lineCost, pickQuote } from "@/lib/shopping/pricing";
import { buildRetailerHandoffPayload, HANDOFF_NON_ORDER_WARNING } from "@/lib/shopping/retailer-handoff";
import { periodDraft, periodPatch } from "@/lib/shopping/validation";
import {
  AS_OF, BASE_DRAFT, CEDAR, HARBOR, VALLEY, compareAt, controlledMultiStoreFixture,
  emptyRuleCtx, idOf, priceAt, sLine as line, sManual as manual, sPeriod as period, sQuote as quote,
} from "./_s1_fixtures";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const PERIOD_UUID = "11111111-1111-4111-8111-111111111111";
const EMPTY_RULES = emptyRuleCtx();
const rawId = (foodDbId: string, purchaseState: "raw" | "as_purchased" = "raw") => ({
  foodRefId: null, foodDbId, catalogFoodRevisionId: null, purchaseState, variantKey: purchaseState,
});

describe("Price modes (Save money / Balanced / Premium)", () => {
  it("validates priceMode, preserves strictStore honesty, and renders selectors across budget/compare", async () => {
    const base = { ...BASE_DRAFT, budgetAmount: 50 };
    const modes = ["save_money", "balanced", "premium"] as const;
    for (const pm of modes) {
      expect([periodDraft.safeParse({ ...base, priceMode: pm }).success,
        periodPatch.safeParse({ priceMode: pm }).success]).toEqual([true, true]);
    }
    expect(periodPatch.safeParse({ priceMode: "ultra" }).success).toBe(false);

    const { lines, quotes, stores } = controlledMultiStoreFixture();
    for (const priceMode of modes) {
      const cmp = compareAt(lines, stores, quotes, { priceMode });
      expect(cmp).toMatchObject({ priceMode, winner: null });
      expect(cmp.stores.find((s) => s.store.placeId === CEDAR.placeId))
        .toMatchObject({ complete: false, completeTotal: null });
    }
    const id = idOf("ref-oats");
    const key = identityKey(id);
    const oatsQ = [
      quote({ id: "q-cheaper-older", key, storeId: VALLEY.placeId, amount: 3, observedAt: "2026-12-08T10:00:00Z" }),
      quote({ id: "q-pricier-newer", key, storeId: HARBOR.placeId, amount: 5, observedAt: "2026-12-11T10:00:00Z" }),
    ];
    const pBase = { key, currency: "USD", asOf: AS_OF, itemGrams: null };
    expect([pickQuote(oatsQ, { ...pBase, priceMode: "save_money" }).quote?.id,
      pickQuote(oatsQ, { ...pBase, priceMode: "balanced" }).quote?.id])
      .toEqual(["q-cheaper-older", "q-pricier-newer"]);
    const packQ = [
      quote({ id: "q-bulk-1kg", key, storeId: HARBOR.placeId, amount: 10, quantity: 1000, gramsPerUnit: 1000,
        observedAt: "2026-12-11T10:00:00Z" }),
      quote({ id: "q-small-200g", key, storeId: VALLEY.placeId, amount: 3, quantity: 200, gramsPerUnit: 200,
        observedAt: "2026-12-09T10:00:00Z" }),
    ];
    expect(lineCost({ line: line({ id: "l-s", name: "Oats", identity: id, needGrams: 100, buyGrams: 100 }),
      quotes: packQ, currency: "USD", priceMode: "save_money", asOf: AS_OF }))
      .toMatchObject({ quoteId: "q-small-200g", amount: 3 });
    const unpriced = line({ id: "l-u", name: "Saffron", identity: idOf("ref-saffron"), needGrams: 10 });
    for (const priceMode of modes) {
      expect(priceAt([unpriced], oatsQ, { budget: 20, priceMode }))
        .toMatchObject({ estimatedCheckoutAmount: null, budgetMet: null, unpricedLines: 1 });
    }

    const onChange = vi.fn();
    render(createElement(PriceModeSelector, { value: "balanced", onChange }));
    fireEvent.click(screen.getByRole("button", { name: "Save money" }));
    expect(onChange).toHaveBeenCalledWith("save_money");
    cleanup();
    const onNext = vi.fn();
    render(createElement(StepBudget, {
      amount: 75, currency: "USD", countryCode: "US", priceMode: "balanced", onNext, onSkip: vi.fn(),
    }));
    fireEvent.click(screen.getByRole("button", { name: "Premium" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNext).toHaveBeenCalledWith(75, "USD", "premium");
    cleanup();
    const onChangePriceMode = vi.fn(async () => {});
    render(createElement(StoreCompareSheet, {
      openLines: lines, windows: [], period: period({ priceMode: "balanced" }), stores,
      prices: { status: "ready", quotes }, today: AS_OF, readComplete: true, onChangePriceMode, onClose: vi.fn(),
    }));
    fireEvent.click(screen.getByRole("button", { name: "Save money" }));
    await waitFor(() => expect(onChangePriceMode).toHaveBeenCalledWith("save_money"));
  });
});

describe("Saved home vs temporary travel areas validation", () => {
  it("validates home/travel payloads, paired coordinates, and independent erase targets", () => {
    expect([
      savedAreaCreateSchema.safeParse({ kind: "home", label: "Home ZIP", query: "94107", lat: 37.7623, lng: -122.3911 }).success,
      savedAreaCreateSchema.safeParse({ kind: "travel", label: "Chicago conference", query: "60601" }).success,
      savedAreaCreateSchema.safeParse({ kind: "travel", label: "Bad coords", query: "60601", lat: 41.88 }).success,
      savedAreaDeleteSchema.safeParse({ kind: "travel" }).success,
      savedAreaDeleteSchema.safeParse({ id: PERIOD_UUID }).success,
      savedAreaDeleteSchema.safeParse({}).success,
      savedAreaDeleteSchema.safeParse({ id: PERIOD_UUID, kind: "travel" }).success,
    ]).toEqual([true, true, false, true, true, false, false]);
  });
});

describe("Retailer handoff (04b)", () => {
  const cp = (id = "l-chickpeas") =>
    line({ id, name: "Chickpeas", identity: rawId("chickpeas"), needGrams: 500, buyGrams: 500, packageGrams: 500 });
  const handoff = (
    channel: "pickup" | "in_store", lines = [cp("l-1")], ruleContext = EMPTY_RULES,
  ) => buildRetailerHandoffPayload({ periodId: PERIOD_UUID, retailerKey: "instacart_handoff", channel, lines, ruleContext });

  it("re-checks D4 rules, separates matched vs uncovered items, and never creates an order receipt", () => {
    const peanutCtx = emptyRuleCtx({
      profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] },
      avoid: { refIds: new Set(), names: new Set(["peanut butter"]), foodDbIds: new Set() },
    });
    const payload = handoff("pickup", [
      cp(),
      line({ id: "l-peanuts", name: "Peanut butter", identity: rawId("peanut-butter", "as_purchased"),
        needGrams: 200, buyGrams: 200 }),
      manual({ id: "l-manual", name: "Paper towels" }),
      line({ id: "l-checked", name: "Already in cart", identity: rawId("oats"), checked: true }),
    ], peanutCtx);
    expect(payload).toMatchObject({ isOrderReceipt: false, nonOrderWarning: HANDOFF_NON_ORDER_WARNING });
    expect(payload.matched.map((i) => i.lineId)).toEqual(["l-chickpeas"]);
    expect(payload.uncovered.map((i) => ({ id: i.lineId, reasonCode: i.reasonCode }))).toEqual([
      { id: "l-peanuts", reasonCode: "rule_blocked" }, { id: "l-manual", reasonCode: "missing_identity" },
    ]);
    expect([...payload.matched, ...payload.uncovered].some((i) => i.lineId === "l-checked")).toBe(false);
    expect(payload.handoffUrl).toContain("https://www.instacart.com/store");
  });

  it("renders RetailerHandoffSheet with explicit non-order warning and matched/uncovered breakdown", async () => {
    const prepareHandoff = vi.fn(async () => ({
      isOrderReceipt: false as const,
      session: {
        id: "22222222-2222-4222-8222-222222222222", userId: "33333333-3333-4333-8333-333333333333",
        periodId: PERIOD_UUID, retailerKey: "instacart_handoff", storePlaceId: null, channel: "pickup" as const,
        matchedCount: 1, uncoveredCount: 1, isOrderReceipt: false as const, createdAt: "2026-12-16T10:00:00Z",
      },
      handoff: handoff("pickup", [cp("l-1"), manual({ id: "l-2", name: "Dish soap" })]),
    }));
    render(createElement(RetailerHandoffSheet, {
      periodId: PERIOD_UUID, stores: [HARBOR], prepareHandoff, onClose: vi.fn(),
    }));
    const dialog = screen.getByRole("dialog", { name: "Retailer handoff" });
    expect(within(dialog).getByText(/never places an order/i)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Prepare handoff" }));
    await waitFor(() => expect(prepareHandoff).toHaveBeenCalledTimes(1));
    expect(await within(dialog).findByText("1 matched")).toBeTruthy();
    for (const label of ["1 uncovered", "No order placed", "Chickpeas", "Dish soap"]) {
      expect(within(dialog).getByText(label)).toBeTruthy();
    }
  });

  it("drops a basket that was prepared for choices changed since", async () => {
    let answer!: () => void, fail!: () => void; const receipt = { isOrderReceipt: false as const };
    const session = { ...receipt, id: "s", userId: "u", periodId: PERIOD_UUID, retailerKey: "instacart_handoff", storePlaceId: null,
      channel: "pickup" as const, matchedCount: 1, uncoveredCount: 0, createdAt: "2026-12-16T10:00:00Z" };
    const prepareHandoff = vi.fn(() => new Promise<{ session: typeof session; handoff: ReturnType<typeof handoff>; isOrderReceipt: false }>((resolve, reject) => {
      fail = () => reject(new Error("The basket service is busy."));
      answer = () => resolve({ ...receipt, session, handoff: handoff("pickup", [cp("l-1")]) });
    }));
    render(createElement(RetailerHandoffSheet, { periodId: PERIOD_UUID, stores: [HARBOR], prepareHandoff, onClose: vi.fn() }));
    fireEvent.click(screen.getByRole("button", { name: "Prepare handoff" }));
    fireEvent.click(screen.getByRole("button", { name: "Walmart" }));
    await act(async () => { answer(); });
    expect([screen.queryByText("1 matched"), screen.queryByRole("link")]).toEqual([null, null]);
    fireEvent.click(screen.getByRole("button", { name: "Prepare handoff" }));
    expect(prepareHandoff).toHaveBeenLastCalledWith(expect.objectContaining({ retailerKey: expect.stringContaining("walmart") }));
    // The same retailer again, or another one and back, keeps the answer.
    for (const name of ["Walmart", "Instacart", "Walmart"]) fireEvent.click(screen.getByRole("button", { name }));
    await act(async () => { answer(); });
    expect(screen.getByText("1 matched")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Re-check basket" }));
    fireEvent.click(screen.getByRole("button", { name: "Instacart" }));
    await act(async () => { fail(); }); expect(screen.queryByText("The basket service is busy.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Prepare handoff" })); await act(async () => { fail(); });
    expect(screen.getByText("The basket service is busy.")).toBeTruthy();
  });

  it("blocks unsupported channel handoff URL generation and warns in RetailerHandoffSheet", () => {
    const unsupported = handoff("in_store");
    expect(unsupported).toMatchObject({ channelSupported: false, handoffUrl: null });
    expect(unsupported.availabilityNotice).toMatch(/does not support in store handoff/i);
    const prepareHandoff = vi.fn();
    render(createElement(RetailerHandoffSheet, {
      periodId: PERIOD_UUID, stores: [], prepareHandoff, onClose: vi.fn(),
    }));
    const dialog = screen.getByRole("dialog", { name: "Retailer handoff" });
    expect((within(dialog).getByRole("button", { name: "In-store" }) as HTMLButtonElement).disabled).toBe(true);
    for (const name of ["Walmart", "In-store", "Instacart"]) {
      fireEvent.click(within(dialog).getByRole("button", { name }));
    }
    expect(within(dialog).getByText(/Instacart does not support in-store handoff/i)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Prepare handoff" }) as HTMLButtonElement).disabled).toBe(true);
    expect(prepareHandoff).not.toHaveBeenCalled();
  });
});
