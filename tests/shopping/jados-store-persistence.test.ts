import { describe, expect, it } from "vitest";
import { aggregateShopping, type RecipeUse } from "@/lib/shopping/aggregate";
import { groupByStore, storeOfLine } from "@/lib/shopping/by-store";
import { priceList } from "@/lib/shopping/pricing";
import { suggestionToOffer } from "@/lib/shopping/walk-order";
import {
  STORE_CEDAR,
  STORE_HARBOR,
  STORE_VALLEY,
  SYNTHETIC_AS_OF,
  controlledMultiStoreFixture,
  syntheticIdentityFor,
  syntheticManualLine,
  syntheticPeriod,
  syntheticRecipe,
} from "../fixtures/jados-shopping/basket-fixture";

describe("JADOS shopping: explicit store choice persistence", () => {
  const dinnerUse = (date: string, batchId: string): RecipeUse => ({
    recipe: syntheticRecipe(),
    localDate: date,
    slotId: "meal-3",
    servingsConsumed: 2,
    batchId,
  });

  it("keeps explicit storePlaceId on manual lines across regeneration", () => {
    const manual = syntheticManualLine({
      id: "manual-foil",
      name: "Parchment paper",
      storePlaceId: STORE_CEDAR.placeId,
      note: "unbleached",
    });
    const regenerated = aggregateShopping(syntheticPeriod(), [dinnerUse("2026-12-14", "b1")], {
      identityFor: syntheticIdentityFor,
      existingLines: [manual],
    });
    const kept = regenerated.lines.find((line) => line.id === "manual-foil");
    expect(kept).toMatchObject({
      origin: "manual",
      storePlaceId: STORE_CEDAR.placeId,
      note: "unbleached",
    });
  });

  it("JD-002 preserves explicit storePlaceId on continuing plan lines during regeneration", () => {
    const initial = aggregateShopping(syntheticPeriod(), [dinnerUse("2026-12-14", "b1")], {
      identityFor: syntheticIdentityFor,
    });
    const chickpeas = initial.lines.find((line) => line.name === "Chickpeas")!;
    const assigned = {
      ...chickpeas,
      id: "a1000000-0000-4000-8000-000000000001",
      storePlaceId: STORE_HARBOR.placeId,
      note: "dry bag",
    };

    const regenerated = aggregateShopping(
      syntheticPeriod(),
      [dinnerUse("2026-12-14", "b1"), dinnerUse("2026-12-17", "b2")],
      {
        identityFor: syntheticIdentityFor,
        existingLines: [assigned],
      },
    );

    const updated = regenerated.lines.find((line) => line.name === "Chickpeas");
    expect(updated?.id).toBe(assigned.id);
    expect(updated?.storePlaceId).toBe(STORE_HARBOR.placeId);
    expect(updated?.note).toBe("dry bag");
  });

  it("groups lines strictly by saved store and offers walk-order suggestions without overriding saved order", () => {
    const lines = [
      syntheticManualLine({ id: "m1", name: "Apples", storePlaceId: STORE_HARBOR.placeId }),
      syntheticManualLine({ id: "m2", name: "Oat milk", storePlaceId: STORE_CEDAR.placeId }),
      syntheticManualLine({ id: "m3", name: "Removed store item", storePlaceId: "osm:node/deleted" }),
    ];
    const groups = groupByStore(lines, [STORE_HARBOR, STORE_CEDAR], () => "pantry");
    expect(groups.map((g) => g.label)).toEqual(["Cedar Grocer", "Harbor Market", "No store"]);
    expect(storeOfLine(lines[0], [STORE_HARBOR, STORE_CEDAR])?.placeId).toBe(STORE_HARBOR.placeId);
    expect(storeOfLine(lines[2], [STORE_HARBOR, STORE_CEDAR])).toBeNull();

    // Cedar has a suggestedOrder that differs from aisleOrder: it is offered, never auto-applied.
    const offer = suggestionToOffer(STORE_CEDAR, STORE_CEDAR.aisleOrder);
    expect(offer).toEqual({
      order: STORE_CEDAR.suggestedOrder,
      suggestedAt: STORE_CEDAR.suggestedAt,
    });
    expect(STORE_CEDAR.aisleOrder).toEqual(["frozen", "pantry", "produce"]);
  });

  it("JD-007 keeps single-store comparison strict without leaking quotes from other stores", () => {
    // Cedar Grocer only has quotes for 2 of 3 items (missing olive oil), while Harbor Market and
    // Valley Foods have quotes for all 3. In strictStore mode, Cedar stays incomplete (2 of 3
    // priced, knownSubtotal lower bound $7.00, estimatedCheckoutAmount: null) so a partial basket
    // is never called cheapest.
    const { lines, quotes } = controlledMultiStoreFixture();
    const cedarSummary = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines,
      windows: [],
      quotes,
      storeId: STORE_CEDAR.placeId,
      strictStore: true,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(cedarSummary.pricedLines).toBe(2);
    expect(cedarSummary.unpricedLines).toBe(1);
    expect(cedarSummary.knownSubtotal).toBe(7);
    expect(cedarSummary.estimatedCheckoutAmount).toBeNull();
    // Valley Foods (complete basket) has a complete comparable total of $13.25.
    const valleySummary = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines,
      windows: [],
      quotes,
      storeId: STORE_VALLEY.placeId,
      strictStore: true,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(valleySummary.estimatedCheckoutAmount).toBe(13.25);
  });

  it("JD-007 preserves default cross-store fallback when strictStore is omitted or false", () => {
    const { lines, quotes } = controlledMultiStoreFixture();
    const fallbackDefault = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines,
      windows: [],
      quotes,
      storeId: STORE_CEDAR.placeId,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    const fallbackExplicitFalse = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines,
      windows: [],
      quotes,
      storeId: STORE_CEDAR.placeId,
      strictStore: false,
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    // Cedar lacks olive oil, so default mode falls back to the newest other-store quote (Harbor $7.00).
    expect(fallbackDefault.pricedLines).toBe(3);
    expect(fallbackDefault.unpricedLines).toBe(0);
    expect(fallbackDefault.estimatedCheckoutAmount).toBe(14);
    expect(fallbackDefault.lineCost["l-oil"].quoteId).toBe("q-harbor-oil");
    expect(fallbackExplicitFalse).toEqual(fallbackDefault);
  });
});
