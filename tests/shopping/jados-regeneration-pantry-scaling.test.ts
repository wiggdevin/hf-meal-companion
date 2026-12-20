import { describe, expect, it } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import { groupByStore, storeOfLine } from "@/lib/shopping/by-store";
import { haveKeys } from "@/lib/shopping/cook-from-have";
import { pantryActiveOn } from "@/lib/shopping/focus";
import { preserveEditedLines } from "@/lib/shopping/preserve";
import { lineCost, meterWords, pickQuote, STALE_AFTER_DAYS } from "@/lib/shopping/pricing";
import { listAsText, parseListText } from "@/lib/shopping/quick-add";
import { periodDraft } from "@/lib/shopping/validation";
import { lineValue, pantryNearExpiry, pantrySavings } from "@/lib/shopping/value";
import { suggestionToOffer } from "@/lib/shopping/walk-order";
import {
  AS_OF, BASE_DRAFT, CEDAR, HARBOR, SYNTHETIC_ACCOUNT_ID, SYNTHETIC_OTHER_ACCOUNT_ID, VALLEY,
  aggSynthetic as agg, cand, controlledMultiStoreFixture, dinnerUse, idOf, ing, pantryItem,
  planSynthetic as plan, priceAt, sLine as line, sManual as manual, sPeriod as period,
  sQuote as quote, sRecipe as recipe, sWin as win,
} from "./_s1_fixtures";

const chickpeasId = idOf("ref-chickpeas");
const cKey = identityKey(chickpeasId);

describe("JADOS shopping: regeneration, pantry uncertainty & diner scaling", () => {
  it("preserves manual lines across regeneration and never subtracts uncertain/foreign/stale pantry", () => {
    const mKeep = manual({
      id: "m-keep", name: "Dish soap", checked: true, note: "unscented", storePlaceId: HARBOR.placeId,
    });
    const mOther = manual({ id: "m-other-period", periodId: "period-other", name: "Other week item" });
    const removed = line({
      id: "old-plan-noted", name: "Black beans", identity: idOf("ref-black-beans"), note: "low sodium",
    });
    const preview = plan({
      slots: [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500, targetProtein: 35 }],
      candidates: [cand()], aggregate: { existingLines: [mKeep, mOther, removed] },
    });
    expect(preview.shopping.lines.find((l) => l.id === "m-keep")).toMatchObject({
      origin: "manual", name: "Dish soap", checked: true, note: "unscented", storePlaceId: HARBOR.placeId,
    });
    expect(preview.shopping.lines.find((l) => l.id === "m-other-period")).toBeUndefined();
    const kept = preserveEditedLines([mKeep, removed], preview.shopping.lines);
    expect([kept.retained.map((l) => l.id), kept.lines.find((l) => l.id === "old-plan-noted")?.retained,
      kept.lines.filter((l) => l.id === "m-keep").length]).toEqual([["old-plan-noted"], true, 1]);

    const ungrounded = {
      foodRefId: null, foodDbId: null, catalogFoodRevisionId: null,
      purchaseState: "as_purchased" as const, variantKey: "chickpeas",
    };
    const res = agg([dinnerUse()], {
      pantry: [
        pantryItem({ id: "p-null", confirmedGrams: null }),
        pantryItem({ id: "p-photo", identity: ungrounded, confirmedGrams: 500, source: "photo" }),
        pantryItem({ id: "p-foreign", userId: SYNTHETIC_OTHER_ACCOUNT_ID, confirmedGrams: 500 }),
      ],
    });
    expect(res.lines.find((l) => l.name === "Chickpeas")).toMatchObject({ needGrams: 400, confirmedStockGrams: 0 });

    const day12 = pantryItem({ confirmedAt: "2026-11-30T12:00:00Z", confirmedGrams: 250 });
    const day15 = pantryItem({ confirmedAt: "2026-11-27T12:00:00Z", confirmedGrams: 250 });
    expect([pantryNearExpiry(day12, AS_OF, "UTC"), pantryActiveOn(day12, AS_OF, "UTC"),
      pantryNearExpiry(day15, AS_OF, "UTC"), pantryActiveOn(day15, AS_OF, "UTC"),
      haveKeys({ lines: [], pantry: [day15], today: AS_OF, zone: "UTC" }).size]).toEqual([true, true, false, false, 0]);

    const stale = pantryItem({
      id: "p-stale-30d", userId: SYNTHETIC_ACCOUNT_ID, confirmedGrams: 300, confirmedAt: "2026-11-12T12:00:00Z",
    });
    expect(pantryNearExpiry(stale, AS_OF, "UTC")).toBe(false);
    const sRes = agg([dinnerUse()], { pantry: [stale] });
    const cp = sRes.lines.find((l) => l.name === "Chickpeas")!;
    expect([cp.confirmedStockGrams, cp.pantryCheck?.staleGrams, cp.pantryCheck?.confirmedAt])
      .toEqual([0, 300, "2026-11-12T12:00:00Z"]);
    expect(cp.pantryCheck?.prompt).toContain("Still have Chickpeas?");
    expect(sRes.issues).toContain(cp.pantryCheck?.prompt);
  });

  it("scales 2->4 diners with fixed personal portions, splits batches, and supports JD-009 per-meal diners", () => {
    const dSlot = [{ localDate: "2026-12-14", slotId: "meal-3", targetKcal: 750, targetProtein: 50 }];
    const packages = [{ identity: chickpeasId, grams: 500 }];
    const two = plan({ period: period({ people: 2 }), slots: dSlot, candidates: [cand()], aggregate: { packages } });
    const four = plan({ period: period({ people: 4 }), slots: dSlot, candidates: [cand()], aggregate: { packages } });
    expect([two.choices[0], four.choices[0]]).toEqual([
      expect.objectContaining({ servingFraction: 1.5, proteinGapGrams: 2.5, servingsConsumed: 3 }),
      expect.objectContaining({ servingFraction: 1.5, proteinGapGrams: 2.5, servingsConsumed: 6 }),
    ]);
    expect(two.shopping.lines.find((l) => l.name === "Chickpeas")).toMatchObject({ needGrams: 600, buyGrams: 1000 });
    expect(four.shopping.lines.find((l) => l.name === "Chickpeas")).toMatchObject({ needGrams: 1200, buyGrams: 1500 });

    const bSlots = [
      { localDate: "2026-12-14", slotId: "meal-3", targetKcal: 500 },
      { localDate: "2026-12-15", slotId: "meal-3", targetKcal: 500 },
    ];
    const b2 = plan({ period: period({ people: 2 }), slots: bSlots, candidates: [cand({ servings: 4 })] });
    const b4 = plan({ period: period({ people: 4 }), slots: bSlots, candidates: [cand({ servings: 4 })] });
    expect(b2.choices[0].batchId).toBe(b2.choices[1].batchId);
    expect(b4.choices[0].batchId).not.toBe(b4.choices[1].batchId);

    const oats = cand({
      recipeId: "recipe-oats", revisionId: "recipe-oats-v1", name: "Oat bowl", dishTags: ["breakfast"], servings: 1,
      ingredients: [ing({ seq: 1, name: "Oats", foodRefId: "ref-oats", purchaseGrams: 80 })],
    });
    const dinner = cand({ dishTags: ["dinner"] });
    const day = (d: string) => [
      { localDate: d, slotId: "meal-1", targetKcal: 500, occasion: "breakfast" as const },
      { localDate: d, slotId: "meal-3", targetKcal: 500, occasion: "dinner" as const },
    ];
    const single = plan({
      period: period({ people: 1, mealCoverage: ["breakfast", "dinner"], mealPeople: { dinner: 4 } }),
      slots: day("2026-12-14"), candidates: [oats, dinner],
    });
    expect([
      single.choices.find((c) => c.slotId === "meal-1")!.servingsConsumed,
      single.choices.find((c) => c.slotId === "meal-3")!.servingsConsumed,
      single.shopping.lines.find((l) => l.name === "Oats")?.needGrams,
      single.shopping.lines.find((l) => l.name === "Chickpeas")?.needGrams,
    ]).toEqual([1, 4, 80, 800]);

    const m = manual({ id: "m-sparkling", name: "Sparkling water", storePlaceId: HARBOR.placeId });
    const saved = line({ id: "l-chickpeas-saved", storePlaceId: HARBOR.placeId });
    const multi = plan({
      period: period({ people: 2, mealCoverage: ["breakfast", "dinner"], mealPeople: { dinner: 4 } }),
      slots: [...day("2026-12-14"), ...day("2026-12-15")], candidates: [oats, dinner],
      aggregate: { existingLines: [saved, m] },
    });
    expect([multi.choices.filter((c) => c.slotId === "meal-1").map((c) => c.servingsConsumed),
      multi.choices.filter((c) => c.slotId === "meal-3").map((c) => c.servingsConsumed),
      multi.shopping.lines.find((l) => l.name === "Oats")?.needGrams]).toEqual([[2, 2], [4, 4], 320]);
    expect(multi.shopping.lines.find((l) => l.id === "l-chickpeas-saved"))
      .toMatchObject({ needGrams: 1600, storePlaceId: HARBOR.placeId });
    expect(multi.shopping.lines.find((l) => l.id === "m-sparkling"))
      .toMatchObject({ origin: "manual", name: "Sparkling water", storePlaceId: HARBOR.placeId });
  });
});

describe("JADOS shopping: checked rows, reopen on growth (JD-006) & export round-trip (JD-011)", () => {
  it("avoids double counting, reopens on need/pantry changes (JD-006), and exports JD-011 text", () => {
    const l = line({ id: "l-chickpeas", needGrams: 1200, confirmedStockGrams: 200, checked: true });
    const w1 = win("w1", "l-chickpeas", 600, {
      windowStartDate: "2026-12-14", windowEndDate: "2026-12-20", confirmedStockGrams: 200, checked: true,
    });
    const w2 = win("w2", "l-chickpeas", 600, { windowStartDate: "2026-12-21", windowEndDate: "2026-12-27" });
    const q = quote({ key: cKey, amount: 3 });
    expect(priceAt([l], [q], { budget: 20, windows: [w1, w2] }))
      .toMatchObject({ estimatedCheckoutAmount: 9, inCartAmount: 3 });
    expect(pantrySavings({ lines: [l], windows: [w1, w2], quotes: [q], currency: "USD", asOf: AS_OF })).toBeNull();

    const [use1, use2] = [dinnerUse("2026-12-14", "b1"), dinnerUse("2026-12-17", "b2")];
    const checked = agg([use1]).lines.map((row) => ({ ...row, checked: true }));
    const same = agg([use1], { existingLines: checked });
    expect([same.lines.every((r) => r.checked), same.diff.every((d) => d.additionalNeedGrams === 0)]).toEqual([true, true]);
    const exp = agg([use1, use2], { existingLines: checked });
    const cp = exp.lines.find((r) => r.name === "Chickpeas")!;
    expect([cp.checked, exp.diff.find((d) => d.lineId === cp.id)?.additionalNeedGrams]).toEqual([false, 400]);

    const ings = [ing({ seq: 1, name: "Chickpeas", foodRefId: "ref-chickpeas", purchaseGrams: 700 })];
    const use = dinnerUse("2026-12-14", "b1", recipe({ ingredients: ings }));
    const [packs, p] = [[{ identity: chickpeasId, grams: 500 }], [pantryItem({ confirmedGrams: 300 })]];
    const bought = { ...agg([use], { packages: packs, pantry: p }).lines[0], checked: true };
    expect(bought).toMatchObject({ needGrams: 700, confirmedStockGrams: 300, buyGrams: 500, checked: true });
    expect(agg([use], { packages: packs, pantry: [], existingLines: [bought] }).lines[0])
      .toMatchObject({ buyGrams: 1000, checked: false });
    const boughtNoPack = { ...agg([use], { pantry: p }).lines[0], checked: true };
    expect(agg([use], { pantry: [], existingLines: [boughtNoPack] }).lines[0])
      .toMatchObject({ buyGrams: null, checked: false });

    const candidate = cand({ ingredients: ings });
    const planned = plan({ candidates: [candidate], aggregate: { pantry: p } });
    const w0 = planned.replenishment[0].lines[0];
    const cw = win("w-checked", w0.lineId, w0.needGrams, {
      confirmedStockGrams: w0.confirmedStockGrams, buyGrams: w0.buyGrams, checked: true,
    });
    const replanned = plan({
      candidates: [candidate], existingPurchaseWindows: [cw],
      aggregate: { pantry: [], existingLines: planned.shopping.lines.map((r) => ({ ...r, checked: true })) },
    });
    expect(replanned.replenishment[0].lines[0].checked).toBe(false);

    const exported = listAsText("Synthetic week", [
      line({ id: "l1", needGrams: 800, buyGrams: 1000, packageGrams: 500, storePlaceId: HARBOR.placeId }),
      line({ id: "l2", name: "Olive oil", needGrams: 250, buyGrams: 500, checked: true, storePlaceId: HARBOR.placeId }),
    ], { stores: [HARBOR] });
    for (const s of [HARBOR.name, "1000 g (2 × 500 g packs)", "500 g"]) expect(exported).toContain(s);
    expect(parseListText(exported)).toEqual({
      title: "Synthetic week",
      items: [
        { name: "Chickpeas", checked: false, grams: 1000, unit: "g", packs: 2, packageGrams: 500, store: HARBOR.name },
        { name: "Olive oil", checked: true, grams: 500, unit: "g", packs: null, packageGrams: null, store: HARBOR.name },
      ],
    });
  });
});

describe("JADOS shopping: quotes & store persistence (JD-002, JD-003, JD-007, JD-010)", () => {
  it("excludes stale/missing/unknown quotes, honors readComplete: false, JD-003 storePlaceId, and priceMode", () => {
    const pepperId = idOf("ref-bell-pepper", { foodDbId: "bell-pepper-red" });
    const lines = [
      line({ id: "l-fresh", needGrams: 1000, confirmedStockGrams: 500 }),
      line({ id: "l-stale", name: "Red bell pepper", identity: pepperId, needGrams: 300, confirmedStockGrams: 150 }),
      line({ id: "l-missing", name: "Olive oil", identity: idOf("ref-olive-oil", { foodDbId: "olive-oil" }),
        needGrams: 200, confirmedStockGrams: 100 }),
      manual({ id: "l-manual-unknown", name: "Wax paper" }),
    ];
    const quotes = [
      quote({ id: "q-fresh", key: cKey, amount: 4, observedAt: "2026-12-10T10:00:00Z" }),
      quote({ id: "q-stale", key: identityKey(pepperId), basis: "each", amount: 1.5, quantity: 1,
        unit: "each", gramsPerUnit: null, observedAt: "2026-11-11T10:00:00Z" }),
    ];
    expect(STALE_AFTER_DAYS).toBe(30);
    expect(pickQuote(quotes, { key: identityKey(pepperId), currency: "USD", asOf: AS_OF, itemGrams: 119 }))
      .toEqual({ quote: null, staleOnly: true, incompatible: false });
    const under = priceAt(lines, quotes, { budget: 25 });
    expect(under).toMatchObject({
      requiredLines: 4, pricedLines: 1, unpricedLines: 3, staleLines: 1,
      knownSubtotal: 4, estimatedCheckoutAmount: null, budgetMet: null, overBudgetAtLeast: null,
    });
    expect(meterWords(under)).toBe("Known so far $4.00 of $25.00 · 3 not priced · any store");
    const over = priceAt(lines, quotes, { budget: 3 });
    expect(over).toMatchObject({ estimatedCheckoutAmount: null, budgetMet: null, overBudgetAtLeast: 1 });
    expect(meterWords(over)).toBe("Over budget by at least $1.00 · 1 of 4 priced · any store");
    expect(pantrySavings({ lines, quotes, currency: "USD", asOf: AS_OF }))
      .toEqual({ amount: 4, pricedLines: 1, unpricedLines: 2 });
    const partial = priceAt([line({ id: "l1", needGrams: 500 })], [quote({ key: cKey, amount: 3 })],
      { budget: 10, readComplete: false });
    expect(partial).toMatchObject({ estimatedCheckoutAmount: null, budgetMet: null, knownSubtotal: 3 });
    expect(meterWords(partial)).toContain("list not fully read");

    const eggId = idOf("ref-eggs", { foodDbId: "egg-whole-large" });
    const l = line({
      id: "l-harbor-eggs", name: "Eggs", identity: eggId,
      needGrams: 500, confirmedStockGrams: 250, storePlaceId: HARBOR.placeId,
    });
    const eggQ = [
      quote({ id: "q-harbor", key: identityKey(eggId), storeId: HARBOR.placeId, storeName: HARBOR.name,
        amount: 6, observedAt: "2026-12-09T10:00:00Z" }),
      quote({ id: "q-cedar-newer", key: identityKey(eggId), storeId: CEDAR.placeId, storeName: CEDAR.name,
        amount: 4, observedAt: "2026-12-11T10:00:00Z" }),
    ];
    expect(lineCost({ line: l, quotes: eggQ, currency: "USD", asOf: AS_OF })).toMatchObject({ quoteId: "q-harbor", amount: 6 });
    const sum = priceAt([l], eggQ);
    expect([sum.lineCost[l.id].quoteId, sum.estimatedCheckoutAmount]).toEqual(["q-harbor", 6]);
    expect(lineValue({ line: l, quotes: eggQ, currency: "USD", asOf: AS_OF }).per100g).toBeCloseTo(1.2, 6);
    expect(lineCost({ line: l, quotes: eggQ, currency: "USD", storeId: CEDAR.placeId, asOf: AS_OF }))
      .toMatchObject({ quoteId: "q-cedar-newer", amount: 4 });

    for (const mode of ["simple", "balanced"] as const) expect(periodDraft.safeParse({ ...BASE_DRAFT, mode }).success).toBe(true);
    for (const pm of ["save_money", "balanced", "premium"] as const) {
      expect(periodDraft.safeParse({ ...BASE_DRAFT, priceMode: pm }).success).toBe(true);
    }
    expect(periodDraft.safeParse({ ...BASE_DRAFT, priceMode: "invalid" }).success).toBe(false);
    const fx = controlledMultiStoreFixture();
    expect([
      priceAt(fx.lines, fx.quotes, { storeId: HARBOR.placeId, strictStore: true, priceMode: "premium" }).estimatedCheckoutAmount,
      priceAt(fx.lines, fx.quotes, { storeId: VALLEY.placeId, strictStore: true, priceMode: "save_money" }).estimatedCheckoutAmount,
    ]).toEqual([16.5, 13.25]);
  });

  it("rejects stale/$0/manual in legacy pricing (JD-010) and persists store assignments (JD-002, JD-007)", () => {
    const use = dinnerUse("2026-12-14", "b1", recipe({ ingredients: [recipe().ingredients[0]] }));
    const mUnpriced = manual({ id: "m1", name: "Unpriced manual item" });
    for (const [amount, observedAt, existingLines] of [
      [0, "2020-01-01", [mUnpriced]], [4, "2026-12-10", [mUnpriced]], [4, "2026-11-10", []], [0, "2026-12-11", []],
    ] as [number, string, ReturnType<typeof line>[]][]) {
      expect(agg([use], {
        asOf: AS_OF, existingLines,
        prices: [{ identity: chickpeasId, packageGrams: 500, amount, currency: "USD",
          locale: "US-SYNTH", source: "manual", observedAt }],
      }, period({ budgetAmount: 20 })).price).toMatchObject({ estimatedCheckoutAmount: null, budgetMet: null });
    }

    const m = manual({ id: "manual-foil", name: "Parchment paper", storePlaceId: CEDAR.placeId, note: "unbleached" });
    expect(agg([dinnerUse()], { existingLines: [m] }).lines.find((r) => r.id === "manual-foil"))
      .toMatchObject({ origin: "manual", storePlaceId: CEDAR.placeId, note: "unbleached" });
    const assigned = {
      ...agg([dinnerUse("2026-12-14", "b1")]).lines.find((r) => r.name === "Chickpeas")!,
      id: "a1000000-0000-4000-8000-000000000001", storePlaceId: HARBOR.placeId, note: "dry bag",
    };
    expect(agg([dinnerUse("2026-12-14", "b1"), dinnerUse("2026-12-17", "b2")], { existingLines: [assigned] })
      .lines.find((r) => r.name === "Chickpeas"))
      .toMatchObject({ id: assigned.id, storePlaceId: HARBOR.placeId, note: "dry bag" });

    const gLines = [
      manual({ id: "m1", name: "Apples", storePlaceId: HARBOR.placeId }),
      manual({ id: "m2", name: "Oat milk", storePlaceId: CEDAR.placeId }),
      manual({ id: "m3", name: "Removed store item", storePlaceId: "osm:node/deleted" }),
    ];
    expect(groupByStore(gLines, [HARBOR, CEDAR], () => "pantry").map((g) => g.label))
      .toEqual(["Cedar Grocer", "Harbor Market", "No store"]);
    expect([storeOfLine(gLines[0], [HARBOR, CEDAR])?.placeId, storeOfLine(gLines[2], [HARBOR, CEDAR])])
      .toEqual([HARBOR.placeId, null]);
    expect([suggestionToOffer(CEDAR, CEDAR.aisleOrder), CEDAR.aisleOrder]).toEqual([
      { order: CEDAR.suggestedOrder, suggestedAt: CEDAR.suggestedAt }, ["frozen", "pantry", "produce"],
    ]);

    const { lines, quotes } = controlledMultiStoreFixture();
    expect(priceAt(lines, quotes, { storeId: CEDAR.placeId, strictStore: true }))
      .toMatchObject({ pricedLines: 2, unpricedLines: 1, knownSubtotal: 7, estimatedCheckoutAmount: null });
    expect(priceAt(lines, quotes, { storeId: VALLEY.placeId, strictStore: true }).estimatedCheckoutAmount).toBe(13.25);
    const fb = priceAt(lines, quotes, { storeId: CEDAR.placeId });
    expect(fb).toMatchObject({ pricedLines: 3, unpricedLines: 0, estimatedCheckoutAmount: 14 });
    expect(fb.lineCost["l-oil"].quoteId).toBe("q-harbor-oil");
    expect(priceAt(lines, quotes, { storeId: CEDAR.placeId, strictStore: false })).toEqual(fb);
  });
});
