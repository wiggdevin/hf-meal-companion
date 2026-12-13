import { describe, expect, it } from "vitest";
import { aggregateShopping, identityKey, type RecipeUse } from "@/lib/shopping/aggregate";
import { haveKeys } from "@/lib/shopping/cook-from-have";
import { pantryActiveOn } from "@/lib/shopping/focus";
import { planShoppingPeriod } from "@/lib/shopping/planner";
import { preserveEditedLines } from "@/lib/shopping/preserve";
import { priceList } from "@/lib/shopping/pricing";
import { listAsText, parseListText } from "@/lib/shopping/quick-add";
import { pantryNearExpiry, pantrySavings } from "@/lib/shopping/value";
import {
  STORE_HARBOR,
  SYNTHETIC_ACCOUNT_ID,
  SYNTHETIC_AS_OF,
  SYNTHETIC_OTHER_ACCOUNT_ID,
  syntheticCandidate,
  syntheticIdentity,
  syntheticIdentityFor,
  syntheticIngredient,
  syntheticLine,
  syntheticManualLine,
  syntheticPantryItem,
  syntheticPeriod,
  syntheticQuote,
  syntheticRecipe,
  syntheticWindow,
} from "../fixtures/jados-shopping/basket-fixture";

describe("JADOS shopping: manual lines survive regeneration", () => {
  it("preserves manual lines across planShoppingPeriod and preserveEditedLines while ignoring other periods", () => {
    const manualSame = syntheticManualLine({
      id: "m-keep",
      periodId: "period-synthetic-01",
      name: "Dish soap",
      checked: true,
      note: "unscented",
      storePlaceId: STORE_HARBOR.placeId,
    });
    const manualOther = syntheticManualLine({
      id: "m-other-period",
      periodId: "period-other",
      name: "Other week item",
    });
    const removedEditedPlan = syntheticLine({
      id: "old-plan-noted",
      periodId: "period-synthetic-01",
      origin: "plan",
      name: "Black beans",
      identity: syntheticIdentity("ref-black-beans"),
      note: "low sodium",
      checked: false,
    });

    const preview = planShoppingPeriod({
      period: syntheticPeriod(),
      slots: [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500, targetProtein: 35 }],
      candidates: [syntheticCandidate()],
      basket: [],
      pins: [],
      aggregate: {
        identityFor: syntheticIdentityFor,
        existingLines: [manualSame, manualOther, removedEditedPlan],
      },
    });

    expect(preview.shopping.lines.find((l) => l.id === "m-keep")).toMatchObject({
      origin: "manual",
      name: "Dish soap",
      checked: true,
      note: "unscented",
      storePlaceId: STORE_HARBOR.placeId,
    });
    expect(preview.shopping.lines.find((l) => l.id === "m-other-period")).toBeUndefined();

    const preserved = preserveEditedLines([manualSame, removedEditedPlan], preview.shopping.lines);
    expect(preserved.retained.map((l) => l.id)).toEqual(["old-plan-noted"]);
    expect(preserved.lines.find((l) => l.id === "old-plan-noted")?.retained).toBe(true);
    expect(preserved.lines.filter((l) => l.id === "m-keep")).toHaveLength(1);
  });
});

describe("JADOS shopping: uncertain pantry stock is asked about, not subtracted", () => {
  const use: RecipeUse = {
    recipe: syntheticRecipe(),
    localDate: "2026-12-14",
    slotId: "meal-3",
    servingsConsumed: 2,
    batchId: "b1",
  };

  it("never subtracts unconfirmed (null grams), photo-ungrounded, or another account's pantry rows", () => {
    const unconfirmed = syntheticPantryItem({
      id: "p-unconfirmed",
      name: "Chickpeas",
      identity: syntheticIdentity("ref-chickpeas"),
      confirmedGrams: null,
    });
    const photoUngrounded = syntheticPantryItem({
      id: "p-photo",
      name: "Chickpeas",
      identity: {
        foodRefId: null,
        foodDbId: null,
        catalogFoodRevisionId: null,
        purchaseState: "as_purchased",
        variantKey: "chickpeas",
      },
      confirmedGrams: 500,
      source: "photo",
    });
    const foreignAccount = syntheticPantryItem({
      id: "p-foreign",
      userId: SYNTHETIC_OTHER_ACCOUNT_ID,
      name: "Chickpeas",
      identity: syntheticIdentity("ref-chickpeas"),
      confirmedGrams: 500,
    });

    const result = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: syntheticIdentityFor,
      pantry: [unconfirmed, photoUngrounded, foreignAccount],
    });
    const chickpeas = result.lines.find((l) => l.name === "Chickpeas")!;
    expect(chickpeas.needGrams).toBe(400);
    expect(chickpeas.confirmedStockGrams).toBe(0);
  });

  it("asks 'Still have it?' on days 11-14 and expires pantry from cook-from-have and focus after day 14", () => {
    const day12 = syntheticPantryItem({ confirmedAt: "2026-11-30T12:00:00Z", confirmedGrams: 250 });
    const day15 = syntheticPantryItem({ confirmedAt: "2026-11-27T12:00:00Z", confirmedGrams: 250 });
    expect(pantryNearExpiry(day12, SYNTHETIC_AS_OF, "UTC")).toBe(true);
    expect(pantryActiveOn(day12, SYNTHETIC_AS_OF, "UTC")).toBe(true);
    expect(pantryNearExpiry(day15, SYNTHETIC_AS_OF, "UTC")).toBe(false);
    expect(pantryActiveOn(day15, SYNTHETIC_AS_OF, "UTC")).toBe(false);

    const activeHave = haveKeys({ lines: [], pantry: [day15], today: SYNTHETIC_AS_OF, zone: "UTC" });
    expect(activeHave.size).toBe(0);
  });

  it("JD-005 asks about stale pantry stock (>14 days old) instead of silently subtracting it", () => {
    // Pantry item confirmed 30 days ago is expired for focus and cook-from-have and no longer
    // shown in StillHaveIt (days 11-14 only), so aggregateShopping must ask instead of subtracting.
    const staleStock = syntheticPantryItem({
      id: "p-stale-30d",
      userId: SYNTHETIC_ACCOUNT_ID,
      name: "Chickpeas",
      identity: syntheticIdentity("ref-chickpeas"),
      confirmedGrams: 300,
      confirmedAt: "2026-11-12T12:00:00Z",
    });
    expect(pantryNearExpiry(staleStock, SYNTHETIC_AS_OF, "UTC")).toBe(false);

    const result = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: syntheticIdentityFor,
      pantry: [staleStock],
    });
    const chickpeas = result.lines.find((l) => l.name === "Chickpeas")!;
    // Expected under JADOS 04: uncertain/stale stock is not subtracted without reconfirmation.
    expect(chickpeas.confirmedStockGrams).toBe(0);
    expect(chickpeas.pantryCheck).toMatchObject({
      staleGrams: 300,
      confirmedAt: "2026-11-12T12:00:00Z",
    });
    expect(chickpeas.pantryCheck?.prompt).toContain("Still have Chickpeas?");
    expect(result.issues).toContain(chickpeas.pantryCheck?.prompt);
  });
});

describe("JADOS shopping: dinner scaled 2->4 servings (personal portions separate from diners)", () => {
  it("keeps personal servingFraction and protein gap fixed while doubling basket quantities from 2 to 4 diners", () => {
    // Recipe: 2 servings per batch, 500 kcal & 35 g protein per serving, 400 g chickpeas per batch.
    // Personal dinner target: 750 kcal & 50 g protein -> personal servingFraction = 1.5 (52.5 g protein).
    const dinnerSlot = { localDate: "2026-12-14", slotId: "meal-3", targetKcal: 750, targetProtein: 50 };
    const packages = [{ identity: syntheticIdentity("ref-chickpeas"), grams: 500 }];

    const twoDiners = planShoppingPeriod({
      period: syntheticPeriod({ people: 2 }),
      slots: [dinnerSlot],
      candidates: [syntheticCandidate()],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor, packages },
    });
    const fourDiners = planShoppingPeriod({
      period: syntheticPeriod({ people: 4 }),
      slots: [dinnerSlot],
      candidates: [syntheticCandidate()],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor, packages },
    });

    // Personal portion and personal protein fit never change when diners double from 2 to 4.
    expect(twoDiners.choices[0].servingFraction).toBe(1.5);
    expect(fourDiners.choices[0].servingFraction).toBe(1.5);
    expect(twoDiners.choices[0].proteinGapGrams).toBe(2.5);
    expect(fourDiners.choices[0].proteinGapGrams).toBe(2.5);

    // Basket quantities scale cleanly for 2 -> 4 diners and round up by 500 g pack.
    expect(twoDiners.choices[0].servingsConsumed).toBe(3);
    expect(fourDiners.choices[0].servingsConsumed).toBe(6);
    expect(twoDiners.shopping.lines.find((l) => l.name === "Chickpeas")).toMatchObject({
      needGrams: 600,
      buyGrams: 1000,
    });
    expect(fourDiners.shopping.lines.find((l) => l.name === "Chickpeas")).toMatchObject({
      needGrams: 1200,
      buyGrams: 1500,
    });
  });

  it("splits shared batch reuse when scaling diners exceeds recipe batch yield", () => {
    const fourServingRecipe = syntheticCandidate({ servings: 4 });
    const slots = [
      { localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500 },
      { localDate: "2026-12-15", slotId: "meal-3", targetKcal: 500 },
    ];
    // At 2 diners (2 servings/night), 2 nights fit in 1 batch of 4 servings.
    const two = planShoppingPeriod({
      period: syntheticPeriod({ people: 2 }),
      slots,
      candidates: [fourServingRecipe],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor },
    });
    expect(two.choices[0].batchId).toBe(two.choices[1].batchId);

    // At 4 diners (4 servings/night), 2 nights require 2 separate batches (4 + 4 > 4).
    const four = planShoppingPeriod({
      period: syntheticPeriod({ people: 4 }),
      slots,
      candidates: [fourServingRecipe],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor },
    });
    expect(four.choices[0].batchId).not.toBe(four.choices[1].batchId);
  });

  it("JD-009 scales dinner from 2 to 4 diners independently of breakfast in a multi-meal period", () => {
    const oats = syntheticCandidate({
      recipeId: "recipe-oats",
      revisionId: "recipe-oats-v1",
      name: "Oat bowl",
      dishTags: ["breakfast"],
      servings: 1,
      ingredients: [syntheticIngredient({ seq: 1, name: "Oats", foodRefId: "ref-oats", purchaseGrams: 80 })],
    });
    const dinner = syntheticCandidate({ dishTags: ["dinner"] });

    // Dinner for 4 while breakfast stays 1 (via optional mealPeople override on the period).
    const plan = planShoppingPeriod({
      period: syntheticPeriod({
        people: 1,
        mealCoverage: ["breakfast", "dinner"],
        mealPeople: { dinner: 4 },
      }),
      slots: [
        { localDate: "2026-12-14", slotId: "meal-1", targetKcal: 500, occasion: "breakfast" },
        { localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500, occasion: "dinner" },
      ],
      candidates: [oats, dinner],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor },
    });

    const breakfastChoice = plan.choices.find((c) => c.slotId === "meal-1")!;
    const dinnerChoice = plan.choices.find((c) => c.slotId === "meal-3")!;
    expect(dinnerChoice.servingsConsumed).toBe(4);
    expect(breakfastChoice.servingsConsumed).toBe(1);
    expect(plan.shopping.lines.find((l) => l.name === "Oats")?.needGrams).toBe(80);
    expect(plan.shopping.lines.find((l) => l.name === "Chickpeas")?.needGrams).toBe(800);

    // Dinner for 4 and breakfast for 2 over several days; regeneration keeps per-meal diners,
    // store assignments and hand-added lines.
    const manual = syntheticManualLine({
      id: "m-sparkling",
      name: "Sparkling water",
      storePlaceId: STORE_HARBOR.placeId,
    });
    const priorChickpeas = syntheticLine({
      id: "l-chickpeas-saved",
      name: "Chickpeas",
      identity: syntheticIdentity("ref-chickpeas"),
      storePlaceId: STORE_HARBOR.placeId,
    });
    const multiDay = planShoppingPeriod({
      period: syntheticPeriod({
        people: 2,
        mealCoverage: ["breakfast", "dinner"],
        mealPeople: { dinner: 4 },
      }),
      slots: [
        { localDate: "2026-12-14", slotId: "meal-1", targetKcal: 500, occasion: "breakfast" },
        { localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500, occasion: "dinner" },
        { localDate: "2026-12-15", slotId: "meal-1", targetKcal: 500, occasion: "breakfast" },
        { localDate: "2026-12-15", slotId: "meal-3", targetKcal: 500, occasion: "dinner" },
      ],
      candidates: [oats, dinner],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor, existingLines: [priorChickpeas, manual] },
    });
    expect(multiDay.choices.filter((c) => c.slotId === "meal-1").map((c) => c.servingsConsumed)).toEqual([2, 2]);
    expect(multiDay.choices.filter((c) => c.slotId === "meal-3").map((c) => c.servingsConsumed)).toEqual([4, 4]);
    expect(multiDay.shopping.lines.find((l) => l.name === "Oats")?.needGrams).toBe(320);
    expect(multiDay.shopping.lines.find((l) => l.name === "Chickpeas")).toMatchObject({
      id: "l-chickpeas-saved",
      needGrams: 1600,
      storePlaceId: STORE_HARBOR.placeId,
    });
    expect(multiDay.shopping.lines.find((l) => l.id === "m-sparkling")).toMatchObject({
      origin: "manual",
      name: "Sparkling water",
      storePlaceId: STORE_HARBOR.placeId,
    });
  });
});

describe("JADOS shopping: checked rows not double counted & export round-trip check", () => {
  it("never double counts checked lines or checked monthly purchase windows in totals, in-cart or savings", () => {
    const chickpeasId = syntheticIdentity("ref-chickpeas");
    const line = syntheticLine({
      id: "l-chickpeas",
      name: "Chickpeas",
      identity: chickpeasId,
      needGrams: 1200,
      confirmedStockGrams: 200,
      checked: true, // parent line checked, but monthly windows control week-by-week cart state
    });
    const w1 = syntheticWindow("w1", "l-chickpeas", 600, {
      windowStartDate: "2026-12-14", windowEndDate: "2026-12-20", confirmedStockGrams: 200, checked: true,
    });
    const w2 = syntheticWindow("w2", "l-chickpeas", 600, {
      windowStartDate: "2026-12-21", windowEndDate: "2026-12-27", confirmedStockGrams: 0, checked: false,
    });
    const quote = syntheticQuote({
      key: identityKey(chickpeasId),
      basis: "package",
      amount: 3,
      quantity: 500,
      unit: "g",
      gramsPerUnit: 500,
    });

    // w1 net = 400 g -> 1 pack ($3), checked; w2 net = 600 g -> 2 packs ($6), unchecked.
    // Total trip = $9, inCart = $3 (not $9, even though line.checked is true).
    const summary = priceList({
      period: { currency: "USD", budgetAmount: 20 },
      lines: [line],
      windows: [w1, w2],
      quotes: [quote],
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(summary.estimatedCheckoutAmount).toBe(9);
    expect(summary.inCartAmount).toBe(3);

    // Pantry savings skips already-checked w1 (which held the 200 g stock) so checked rows are not
    // double counted into open savings.
    expect(pantrySavings({ lines: [line], windows: [w1, w2], quotes: [quote], currency: "USD", asOf: SYNTHETIC_AS_OF }))
      .toBeNull();
  });

  it("reports only additionalNeedGrams and reopens checked plan lines when need increases", () => {
    const use1: RecipeUse = {
      recipe: syntheticRecipe(), localDate: "2026-12-14", slotId: "meal-3", servingsConsumed: 2, batchId: "b1",
    };
    const use2: RecipeUse = {
      recipe: syntheticRecipe(), localDate: "2026-12-17", slotId: "meal-3", servingsConsumed: 2, batchId: "b2",
    };
    const first = aggregateShopping(syntheticPeriod(), [use1], { identityFor: syntheticIdentityFor });
    const checkedExisting = first.lines.map((l) => ({ ...l, checked: true }));

    const same = aggregateShopping(syntheticPeriod(), [use1], {
      identityFor: syntheticIdentityFor,
      existingLines: checkedExisting,
    });
    expect(same.lines.every((l) => l.checked)).toBe(true);
    expect(same.diff.every((d) => d.additionalNeedGrams === 0)).toBe(true);

    const expanded = aggregateShopping(syntheticPeriod(), [use1, use2], {
      identityFor: syntheticIdentityFor,
      existingLines: checkedExisting,
    });
    const chickpeas = expanded.lines.find((l) => l.name === "Chickpeas")!;
    expect(chickpeas.checked).toBe(false);
    expect(expanded.diff.find((d) => d.lineId === chickpeas.id)?.additionalNeedGrams).toBe(400);
  });

  it("JD-006 reopens a checked plan line when removing a pantry item increases net buy quantity", () => {
    // JADOS A3 scenario: user had 300 g chickpeas in pantry, bought and checked the remaining 400 g
    // (buyGrams: 500 g), then removed the pantry item so net jumps from 400 g (1 pack = 500 g)
    // to 700 g (2 packs = 1000 g). The checked line must reopen.
    const use: RecipeUse = {
      recipe: syntheticRecipe({
        ingredients: [
          syntheticIngredient({ seq: 1, name: "Chickpeas", foodRefId: "ref-chickpeas", purchaseGrams: 700 }),
        ],
      }),
      localDate: "2026-12-14",
      slotId: "meal-3",
      servingsConsumed: 2,
      batchId: "b1",
    };
    const packs = [{ identity: syntheticIdentity("ref-chickpeas"), grams: 500 }];
    const withPantry = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: syntheticIdentityFor,
      packages: packs,
      pantry: [syntheticPantryItem({ confirmedGrams: 300 })],
    });
    const bought = { ...withPantry.lines[0], checked: true };
    expect(bought).toMatchObject({ needGrams: 700, confirmedStockGrams: 300, buyGrams: 500, checked: true });

    // User removes the 300 g pantry item -> net increases from 400 g (1 pack = 500 g) to 700 g (2 packs = 1000 g).
    const afterPantryRemoved = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: syntheticIdentityFor,
      packages: packs,
      pantry: [],
      existingLines: [bought],
    });
    expect(afterPantryRemoved.lines[0].buyGrams).toBe(1000);
    expect(afterPantryRemoved.lines[0].checked).toBe(false);

    // Packageless path (matching SQL accept where buyGrams is null): removing pantry grows net 400 -> 700 g.
    const noPackWithPantry = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: syntheticIdentityFor,
      pantry: [syntheticPantryItem({ confirmedGrams: 300 })],
    });
    const boughtNoPack = { ...noPackWithPantry.lines[0], checked: true };
    const noPackAfterRemoved = aggregateShopping(syntheticPeriod(), [use], {
      identityFor: syntheticIdentityFor,
      pantry: [],
      existingLines: [boughtNoPack],
    });
    expect(noPackAfterRemoved.lines[0].buyGrams).toBeNull();
    expect(noPackAfterRemoved.lines[0].checked).toBe(false);

    // Weekly purchase windows also reopen when pantry removal increases net buy quantity.
    const candidate = syntheticCandidate({
      ingredients: [
        syntheticIngredient({ seq: 1, name: "Chickpeas", foodRefId: "ref-chickpeas", purchaseGrams: 700 }),
      ],
    });
    const plannedWithPantry = planShoppingPeriod({
      period: syntheticPeriod(),
      slots: [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500 }],
      candidates: [candidate],
      basket: [],
      pins: [],
      aggregate: { identityFor: syntheticIdentityFor, pantry: [syntheticPantryItem({ confirmedGrams: 300 })] },
    });
    const w0 = plannedWithPantry.replenishment[0].lines[0];
    const checkedWindow = syntheticWindow("w-checked", w0.lineId, w0.needGrams, {
      confirmedStockGrams: w0.confirmedStockGrams,
      buyGrams: w0.buyGrams,
      checked: true,
    });
    const replannedNoPantry = planShoppingPeriod({
      period: syntheticPeriod(),
      slots: [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500 }],
      candidates: [candidate],
      basket: [],
      pins: [],
      aggregate: {
        identityFor: syntheticIdentityFor,
        pantry: [],
        existingLines: plannedWithPantry.shopping.lines.map((l) => ({ ...l, checked: true })),
      },
      existingPurchaseWindows: [checkedWindow],
    });
    expect(replannedNoPantry.replenishment[0].lines[0].checked).toBe(false);
  });

  it("JD-011 preserves store groups, units and checked quantities in 04a exported text", () => {
    // JADOS 04a release condition: "Round-trip quantities, store groups and units."
    const open = syntheticLine({
      id: "l1",
      name: "Chickpeas",
      needGrams: 800,
      buyGrams: 1000,
      packageGrams: 500,
      storePlaceId: STORE_HARBOR.placeId,
    });
    const checked = syntheticLine({
      id: "l2",
      name: "Olive oil",
      needGrams: 250,
      buyGrams: 500,
      checked: true,
      storePlaceId: STORE_HARBOR.placeId,
    });
    const exported = listAsText("Synthetic week", [open, checked], { stores: [STORE_HARBOR] });
    expect(exported).toContain(STORE_HARBOR.name);
    expect(exported).toContain("1000 g (2 × 500 g packs)");
    expect(exported).toContain("500 g"); // checked item quantity retained for round-trip
    expect(parseListText(exported)).toEqual({
      title: "Synthetic week",
      items: [
        {
          name: "Chickpeas",
          checked: false,
          grams: 1000,
          unit: "g",
          packs: 2,
          packageGrams: 500,
          store: STORE_HARBOR.name,
        },
        {
          name: "Olive oil",
          checked: true,
          grams: 500,
          unit: "g",
          packs: null,
          packageGrams: null,
          store: STORE_HARBOR.name,
        },
      ],
    });
  });
});
