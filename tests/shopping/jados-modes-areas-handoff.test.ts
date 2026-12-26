import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { identityKey } from "@/lib/shopping/aggregate";
import { savedAreaCreateSchema, savedAreaDeleteSchema } from "@/lib/shopping/areas";
import { lineCost, pickQuote } from "@/lib/shopping/pricing";
import { buildRetailerHandoffPayload, HANDOFF_NON_ORDER_WARNING } from "@/lib/shopping/retailer-handoff";
import { periodDraft, periodPatch } from "@/lib/shopping/validation";
import {
  AS_OF, BASE_DRAFT, CEDAR, HARBOR, VALLEY, controlledMultiStoreFixture,
  emptyRuleCtx, idOf, priceAt, sLine as line, sManual as manual, sQuote as quote,
} from "./_s1_fixtures";

const PERIOD_UUID = "11111111-1111-4111-8111-111111111111";
const EMPTY_RULES = emptyRuleCtx();
const rawId = (foodDbId: string, purchaseState: "raw" | "as_purchased" = "raw") => ({
  foodRefId: null, foodDbId, catalogFoodRevisionId: null, purchaseState, variantKey: purchaseState,
});

describe("Price modes (Save money / Balanced / Premium)", () => {
  it("validates priceMode, never totals a store with a missing price, and picks the quote each mode asks for", () => {
    const base = { ...BASE_DRAFT, budgetAmount: 50 };
    const modes = ["save_money", "balanced", "premium"] as const;
    for (const pm of modes) {
      expect([periodDraft.safeParse({ ...base, priceMode: pm }).success,
        periodPatch.safeParse({ priceMode: pm }).success]).toEqual([true, true]);
    }
    expect(periodPatch.safeParse({ priceMode: "ultra" }).success).toBe(false);

    const { lines, quotes } = controlledMultiStoreFixture();
    for (const priceMode of modes) {
      expect(priceAt(lines, quotes, { priceMode, storeId: CEDAR.placeId, strictStore: true }))
        .toMatchObject({ pricedLines: 2, unpricedLines: 1, estimatedCheckoutAmount: null });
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

  it("gives no link for a channel the retailer does not support, and says so", () => {
    const unsupported = handoff("in_store");
    expect(unsupported).toMatchObject({ channelSupported: false, handoffUrl: null });
    expect(unsupported.availabilityNotice).toMatch(/does not support in store handoff/i);
  });
});
