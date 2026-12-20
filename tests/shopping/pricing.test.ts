import { describe, expect, it } from "vitest";
import { identityKey, packageBuyGrams, packageCount } from "@/lib/shopping/aggregate";
import { buildBudgetSummary, formatDelta } from "@/lib/shopping/budget-summary";
import {
  costOfNet, foodItemGrams, meterWords, pickQuote, quoteGramsPerUnit, quoteKeyForLine,
  recipeServingCost, VALID_BASIS_UNITS, type PriceBookQuote,
} from "@/lib/shopping/pricing";
import { purchaseMassGrams } from "@/lib/shopping/purchase-mass";
import type { IngredientIdentity, ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import {
  lineValue, pantryNearExpiry, pantryNeedsReconfirm, pantrySavings, recipeProteinValue,
} from "@/lib/shopping/value";
import { ingredient, recipe } from "../recipes/fixture";
import {
  AS_OF, PRICING_AS_OF, idOf, priceAt, sLine, sQuote, simpleLine, simpleQuote, simpleWin,
} from "./_s1_fixtures";
import { identity, identityFor } from "./fixture";

const keyOf = (ref: string) => identityKey(identity(ref));
const beansKey = keyOf("beans");
const quote = (over: Partial<PriceBookQuote> = {}) => simpleQuote(beansKey, over);
const line = (over: Partial<ShoppingLine> = {}) => simpleLine(over);
const manual = (over: Partial<ShoppingLine> = {}) => line({
  id: "m1", origin: "manual", name: "Birthday candles", identity: null, category: "manual",
  needGrams: null, purchaseConversionStatus: "unknown", ...over,
});
const price = (lines: ShoppingLine[], quotes: PriceBookQuote[], extra: {
  windows?: ShoppingPurchaseWindow[]; budget?: number | null; readComplete?: boolean;
  currency?: string | null; storeId?: string | null; strictStore?: boolean;
} = {}) => priceAt(lines, quotes, { ...extra, asOf: PRICING_AS_OF });
const opts = (over: object = {}) => ({
  key: beansKey, currency: "USD", storeId: null, asOf: PRICING_AS_OF, itemGrams: null, ...over,
});
const rice = (over: Partial<ShoppingLine> = {}) =>
  line({ id: "l2", name: "rice", identity: identity("rice"), ...over });

describe("pickQuote", () => {
  it("picks store/newest, enforces day 30/31, breaks ties, checks strictStore, and rejects bad quotes", () => {
    const [a, b] = [
      quote({ id: "a", storeId: "s1", observedAt: "2026-12-01" }),
      quote({ id: "b", storeId: "s2", observedAt: "2026-12-09" }),
    ];
    expect([pickQuote([a, b], opts({ storeId: "s1" })).quote?.id,
      pickQuote([a, b], opts({ storeId: "s3" })).quote?.id,
      pickQuote([a, b], opts()).quote?.id]).toEqual(["a", "b", "b"]);
    expect(pickQuote([quote({ observedAt: "2026-11-11" })], opts()).quote).not.toBeNull();
    expect(pickQuote([quote({ observedAt: "2026-11-10" })], opts()))
      .toMatchObject({ quote: null, staleOnly: true });
    const ties = [
      quote({ id: "c", createdAt: "2026-12-10T09:00:00Z" }),
      quote({ id: "b", createdAt: "2026-12-10T11:00:00Z" }),
      quote({ id: "a", createdAt: "2026-12-10T11:00:00Z" }),
    ];
    for (const o of [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2], [0, 2, 1], [2, 0, 1]]) {
      expect(pickQuote(o.map((i) => ties[i]), opts()).quote?.id).toBe("a");
    }
    const freshOther = quote({ id: "o", storeId: "s2", observedAt: "2026-12-09" });
    const staleOther = quote({ id: "so", storeId: "s2", observedAt: "2026-10-01" });
    const staleSame = quote({ id: "ss", storeId: "s1", observedAt: "2026-10-01" });
    const incompat = quote({ id: "i", storeId: "s2", basis: "each", gramsPerUnit: null });
    for (const [rows, storeId, staleOnly] of [
      [[freshOther], "s1", false], [[staleOther], "s1", false], [[incompat], "s1", false],
      [[freshOther, staleSame], "s1", true], [[freshOther], null, false],
    ] as [PriceBookQuote[], string | null, boolean][]) {
      expect(pickQuote(rows, opts({ storeId, strictStore: true })))
        .toEqual({ quote: null, staleOnly, incompatible: false });
    }
    for (const bad of [
      quote({ amount: 0 }), quote({ amount: -1 }), quote({ currency: "EUR" }),
      quote({ key: "other" }), quote({ source: "" as never }), quote({ gramsPerUnit: null }),
      quote({ basis: "each", gramsPerUnit: null }),
    ]) expect(pickQuote([bad], opts()).quote).toBeNull();
    const each = quote({ basis: "each", gramsPerUnit: null });
    expect(pickQuote([each], opts({ itemGrams: 50 })).quote).not.toBeNull();
    expect(pickQuote([quote({ gramsPerUnit: null })], opts({ gramless: true })).quote).not.toBeNull();
  });
});

describe("keys and conversions", () => {
  it("keys lines, lists units, resolves item weights, and converts mass/volume strictly", () => {
    expect([
      quoteKeyForLine({ identity: identity("beans"), name: "beans" }),
      quoteKeyForLine({ identity: null, name: "  Broccoli,  Frozen " }),
      quoteKeyForLine({ identity: null, name: "Crème" }),
    ]).toEqual([beansKey, "name:broccoli, frozen", "name:creme"]);
    expect(VALID_BASIS_UNITS.package).not.toContain("each");
    expect([VALID_BASIS_UNITS.per_weight, VALID_BASIS_UNITS.each])
      .toEqual([["g", "kg", "oz", "lb"], ["each"]]);
    const weights: [string | null, number | null][] = [
      ["egg-whole-large", 44], ["banana", 118], ["bell-pepper-red", 119], ["onion-raw", 110],
      ["apple-with-skin", 169], ["avocado", 201], ["cucumber", 301], ["lemon", 58],
      ["lime", 67], ["whole-milk", null], ["no-such-food", null], [null, null],
    ];
    expect(weights.map(([id]) => foodItemGrams(id))).toEqual(weights.map(([, g]) => g));
    const convs: [Parameters<typeof quoteGramsPerUnit>[0], number | null][] = [
      [{ basis: "per_weight", quantity: 1, unit: "lb" }, 453.59237],
      [{ basis: "per_weight", quantity: 2, unit: "lb" }, 907.18474],
      [{ basis: "package", quantity: 16, unit: "oz" }, 453.59237],
      [{ basis: "package", quantity: 2, unit: "kg" }, 2000],
      [{ basis: "package", quantity: 1, unit: "kg" }, 1000],
      [{ basis: "package", quantity: 1, unit: "l", foodDbId: "whole-milk" }, (244 / 236.5882365) * 1000],
      [{ basis: "package", quantity: 8, unit: "fl_oz", foodDbId: "olive-oil" }, 216],
      [{ basis: "package", quantity: 1, unit: "l", foodDbId: "banana" }, null],
      [{ basis: "package", quantity: 1, unit: "l", foodDbId: "apple-with-skin" }, null],
      [{ basis: "package", quantity: 500, unit: "ml" }, null],
      [{ basis: "package", quantity: 1, unit: "l" }, null],
      [{ basis: "each", quantity: 1, unit: "each" }, null],
      [{ basis: "per_weight", quantity: 1, unit: "l", foodDbId: "whole-milk" }, null],
      [{ basis: "package", quantity: 0, unit: "g" }, null],
    ];
    for (const [input, exp] of convs) {
      const actual = quoteGramsPerUnit(input);
      if (exp === null) expect(actual).toBeNull(); else expect(actual).toBeCloseTo(exp, 3);
    }
  });
});

describe("priceList", () => {
  it("totals packages, checks budget bounds, handles unknown/partial/manual/zero/currency/windows", () => {
    const lines = [line(), rice({ needGrams: 500 })];
    const quotes = [quote(), quote({ id: "q2", key: keyOf("rice"), amount: 2.5 })];
    expect(price(lines, quotes, { budget: 8.5 })).toMatchObject({
      requiredLines: 2, pricedLines: 2, unpricedLines: 0, knownSubtotal: 8.5,
      estimatedCheckoutAmount: 8.5, budgetMet: true, overBudgetAtLeast: null,
    });
    expect([price(lines, quotes, { budget: 8.49 }).budgetMet,
      price(lines, quotes, { budget: 9 }).budgetMet, price(lines, quotes).budgetMet])
      .toEqual([false, true, null]);

    const unpricedPlan = price([line(), rice()], [quote()], { budget: 100 });
    expect(unpricedPlan).toMatchObject({
      pricedLines: 1, unpricedLines: 1, knownSubtotal: 6,
      estimatedCheckoutAmount: null, budgetMet: null, overBudgetAtLeast: null,
    });
    expect(unpricedPlan.unknownReasons[0]).toContain("rice");
    expect(price([line(), manual()], [quote()], { budget: 100 })).toMatchObject({
      manualLines: 1, requiredLines: 2, unpricedLines: 1, knownSubtotal: 6,
      estimatedCheckoutAmount: null, budgetMet: null,
    });
    expect(price([line({ needGrams: null })], [quote()]))
      .toMatchObject({ requiredLines: 1, pricedLines: 0, unpricedLines: 1 });
    expect(price([line({ purchaseConversionStatus: "estimated" })], [quote()]))
      .toMatchObject({ requiredLines: 1, unpricedLines: 1 });
    expect(price([line()], [quote()], { budget: 100, readComplete: false })).toMatchObject({
      readComplete: false, estimatedCheckoutAmount: null, budgetMet: null, knownSubtotal: 6,
    });
    expect(price([line({ needGrams: 100, confirmedStockGrams: 100 })], []))
      .toMatchObject({ requiredLines: 0, estimatedCheckoutAmount: 0 });
    expect([price([line({ buyGrams: 1000 })], [quote()]).knownSubtotal,
      price([line({ needGrams: 600, confirmedStockGrams: 150 })], [quote()]).knownSubtotal]).toEqual([6, 3]);
    for (const basis of ["package", "per_weight", "each"] as const) {
      const mQ = quote({ key: "name:birthday candles", basis, amount: 4.25, gramsPerUnit: null });
      expect(price([manual()], [mQ]))
        .toMatchObject({ pricedLines: 1, knownSubtotal: 4.25, estimatedCheckoutAmount: 4.25 });
    }
    const noCur = price([line()], [quote()], { currency: null });
    expect(noCur).toMatchObject({
      currency: null, pricedLines: 0, unpricedLines: 1, knownSubtotal: 0, estimatedCheckoutAmount: null,
    });
    expect(noCur.unknownReasons[0]).toBe("Set a currency to price this list.");

    const monthly = line({ needGrams: 1200 });
    const [w1, w2] = [simpleWin("w1", "l1", 600), simpleWin("w2", "l1", 600, { windowStartDate: "2026-12-08" })];
    expect([price([monthly], [quote()], { windows: [w1, w2] }).knownSubtotal,
      price([monthly], [quote()]).knownSubtotal]).toEqual([12, 9]);
    const partial = price([monthly], [quote()], { windows: [w1, simpleWin("w2", "l1", null)] });
    expect(partial.lineCost.l1).toMatchObject({
      amount: null, knownAmount: 6,
      windows: { w1: { amount: 6, quoteId: "q1" }, w2: { amount: null, quoteId: null } },
    });
    expect(partial).toMatchObject({ pricedLines: 0, unpricedLines: 1, knownSubtotal: 6, estimatedCheckoutAmount: null });
    expect(price([monthly], [quote()], { windows: [w1, simpleWin("w2", "l1", 100, { confirmedStockGrams: 100 })] })
      .lineCost.l1.amount).toBe(6);
  });

  it("sets overBudgetAtLeast, prices weight/each/volume/stale/rounding, cart totals, and strictStore", () => {
    expect([price([line(), rice()], [quote()], { budget: 5 }).overBudgetAtLeast,
      price([line(), rice()], [quote()], { budget: 6 }).overBudgetAtLeast]).toEqual([1, null]);
    expect(price([line()], [quote()], { budget: 5 })).toMatchObject({ overBudgetAtLeast: null, budgetMet: false });
    const perLb = quote({ basis: "per_weight", amount: 4, quantity: 1, unit: "lb", gramsPerUnit: 453.59237 });
    expect(price([line({ needGrams: 226.796185 })], [perLb]).knownSubtotal).toBe(2);

    const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
    const each = quote({ key: identityKey(eggs), basis: "each", amount: 0.5, quantity: 1, unit: "each", gramsPerUnit: null });
    expect(price([line({ identity: eggs, needGrams: 100 })], [each]).knownSubtotal).toBe(1.5);
    const noWt = price([line({ identity: identity("rice"), needGrams: 100 })], [{ ...each, key: keyOf("rice") }]);
    expect([noWt.pricedLines, noWt.unknownReasons[0]]).toEqual([0, expect.stringContaining("Priced per item, item weight unknown.")]);
    const vol = price([line()], [quote({ unit: "l", gramsPerUnit: null })]);
    expect([vol.unpricedLines, vol.unknownReasons[0]]).toEqual([1, expect.stringContaining("Priced by volume, weight unknown.")]);
    const stale = price([line()], [quote({ observedAt: "2026-10-01" })]);
    expect(stale).toMatchObject({ staleLines: 1, pricedLines: 0, knownSubtotal: 0 });
    expect(stale.lineCost.l1.stale).toBe(true);

    const rQ = [quote(), quote({ id: "q2", key: keyOf("rice"), amount: 2 })];
    const wins = [simpleWin("w1", "l1", 600, { checked: true }), simpleWin("w2", "l1", 600)];
    expect([
      price([line(), rice({ checked: true })], rQ).inCartAmount,
      price([line({ checked: true })], rQ, { windows: wins }).inCartAmount,
      price([line({ checked: true }), manual({ checked: true })], rQ).inCartAmount,
      price([line({ needGrams: 100 })], [quote({ basis: "per_weight", amount: 1, gramsPerUnit: 300 })]).knownSubtotal,
    ]).toEqual([4, 6, 6, 0.33]);

    const sQ = [
      quote({ id: "q1-s1", storeId: "s1", amount: 4 }), quote({ id: "q1-s2", storeId: "s2", amount: 3 }),
      quote({ id: "q2-s2", key: keyOf("rice"), storeId: "s2", amount: 2 }),
    ];
    const [s1, s2] = [line({ id: "l1", needGrams: 500, storePlaceId: "s2" }), rice({ needGrams: 500, storePlaceId: "s2" })];
    const strict = price([s1, s2], sQ, { budget: 3, storeId: "s1", strictStore: true });
    expect(strict).toMatchObject({
      pricedLines: 1, unpricedLines: 1, knownSubtotal: 4,
      estimatedCheckoutAmount: null, budgetMet: null, overBudgetAtLeast: 1,
    });
    expect(strict.lineCost.l2).toEqual({ amount: null, knownAmount: 0, quoteId: null, stale: false });
    expect(price([s1], sQ, { storeId: null, strictStore: true }))
      .toMatchObject({ pricedLines: 0, unpricedLines: 1, estimatedCheckoutAmount: null });
  });
});

describe("meterWords & recipeServingCost", () => {
  it("writes every D6 state, partial-read labels, and Shop mode store/cart text", () => {
    const two = [line(), rice()];
    const cases: [ShoppingLine[], PriceBookQuote[], object, object | undefined, string][] = [
      [[line()], [], { currency: null }, undefined, "Set a currency to see prices."],
      [two, [quote()], {}, undefined, "Known so far $6.00 · 1 of 2 priced · any store"],
      [[line()], [quote()], { budget: 10 }, undefined, "$6.00 of $10.00 · Under budget · any store"],
      [[line()], [quote()], { budget: 4 }, undefined, "$6.00 of $4.00 · Over budget by $2.00 · any store"],
      [two, [quote()], { budget: 5 }, undefined, "Over budget by at least $1.00 · 1 of 2 priced · any store"],
      [two, [quote()], { budget: 20 }, undefined, "Known so far $6.00 of $20.00 · 1 not priced · any store"],
      [[], [], { readComplete: false }, undefined,
        "Known so far $0.00 · 0 of 0 priced · list not fully read · any store"],
      [[line()], [quote()], { budget: 5, readComplete: false }, undefined,
        "Over budget by at least $1.00 · 1 of 1 priced · list not fully read · any store"],
      [[line()], [quote()], { readComplete: false }, undefined,
        "Known so far $6.00 · 1 of 1 priced · list not fully read · any store"],
      [[line()], [quote()], { budget: 20, readComplete: false }, undefined,
        "Known so far $6.00 of $20.00 · list not fully read · any store"],
      [[line({ checked: true })], [quote()], {}, { shopMode: true, storeName: "Corner Market" },
        "Total $6.00 · 1 of 1 priced · at Corner Market · In cart $6.00"],
    ];
    for (const [ls, qs, ex, view, text] of cases) expect(meterWords(price(ls, qs, ex), view)).toBe(text);
  });

  it("computes per-serving/whole-pack costs, groups duplicates, and handles partial/unknown/optional/each", () => {
    const ctx = { identityFor, currency: "USD", asOf: PRICING_AS_OF };
    const rsc = (r: ReturnType<typeof recipe>, qs: PriceBookQuote[], idFn = identityFor) =>
      recipeServingCost(r, qs, { ...ctx, identityFor: idFn });
    const single = recipe({ servings: 2, ingredients: [ingredient({ seq: 1, name: "beans", purchaseGrams: 100 })] });
    expect(rsc(single, [quote({ amount: 5 })]))
      .toEqual({ status: "priced", perServing: 0.5, wholePackages: 5, pricedIngredients: 1, requiredIngredients: 1 });
    const dup = (g: number) => recipe({ servings: 1, ingredients: [
      ingredient({ seq: 1, name: "beans", foodRefId: "beans", purchaseGrams: g }),
      ingredient({ seq: 2, name: "beans again", foodRefId: "beans", purchaseGrams: g }),
    ] });
    expect(rsc(dup(300), [quote({ amount: 5 })]).wholePackages).toBe(10);
    expect(rsc(dup(200), [quote({ amount: 5 })])).toMatchObject({ wholePackages: 5, perServing: 4 });
    const two = recipe({ ingredients: [ingredient({ seq: 1, name: "beans" }), ingredient({ seq: 2, name: "salt" })] });
    expect(rsc(two, [quote()])).toEqual({
      status: "partial", perServing: null, wholePackages: null, pricedIngredients: 1, requiredIngredients: 2,
    });
    expect(rsc(two, [])).toMatchObject({ status: "unknown", perServing: null, pricedIngredients: 0, requiredIngredients: 2 });
    const opt = recipe({ ingredients: [ingredient({ seq: 1, name: "beans" }), ingredient({ seq: 2, name: "salt", required: false })] });
    expect(rsc(opt, [quote()])).toMatchObject({ status: "priced", requiredIngredients: 1 });
    const unk = recipe({ ingredients: [ingredient({ seq: 1, name: "beans", purchaseConversionStatus: "unknown", purchaseGrams: null })] });
    expect(rsc(unk, [quote()]).status).toBe("unknown");
    const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
    const eggIng = ingredient({ seq: 1, name: "eggs", foodRefId: "eggs", foodDbId: "egg-whole-large", purchaseGrams: 88 });
    const eq = quote({ key: identityKey(eggs), basis: "each", amount: 0.5, gramsPerUnit: null, unit: "each" });
    expect(rsc(recipe({ servings: 2, ingredients: [eggIng] }), [eq], () => eggs))
      .toMatchObject({ status: "priced", perServing: 0.5, wholePackages: 1 });
  });
});

describe("buildBudgetSummary", () => {
  it("computes total, headroom, coverage, three mode deltas, top 3 drivers, and edge states", () => {
    const D = "2026-12-16";
    const [chicken, berries, r, oil] = ["chicken", "berries", "rice", "olive-oil"].map((id) => identity(id));
    const bl = (id: string, name: string, idObj: ReturnType<typeof identity>) =>
      line({ id, periodId: "p1", name, identity: idObj, needGrams: 500, confirmedStockGrams: null, buyGrams: 500, revision: 1 });
    const bq = (id: string, idObj: ReturnType<typeof identity>, amount: number, observedAt = D, storeId = "st1") =>
      simpleQuote(identityKey(idObj), {
        id, storeId, storeName: storeId === "st1" ? "Preferred" : "Discount",
        amount, observedAt, createdAt: `${observedAt}T10:00:00Z`,
      });
    const bs = (ls: ShoppingLine[], qs: PriceBookQuote[], budgetAmount: number | null = 50) =>
      buildBudgetSummary({
        period: { currency: "USD", budgetAmount, priceMode: "balanced" }, lines: ls, quotes: qs, asOf: D, readComplete: true,
      });
    const s = bs(
      [bl("l1", "Chicken", chicken), bl("l2", "Berries", berries), bl("l3", "Rice", r), bl("l4", "Olive oil", oil)],
      [bq("q1", chicken, 14), bq("q2", chicken, 10, "2026-12-15", "st2"), bq("q3", berries, 8), bq("q4", r, 4), bq("q5", oil, 12)],
    );
    expect(s).toMatchObject({
      estimatedTotal: 38, target: 50, headroom: 12, barState: "under",
      statusLabel: "$12.00 left", coverageLabel: "4 of 4 items priced",
    });
    expect(s.modeDeltas).toHaveLength(3);
    const [save, bal, prem] = ["save_money", "balanced", "premium"].map((m) => s.modeDeltas.find((x) => x.mode === m)!);
    expect(save).toMatchObject({ total: 34, delta: -4, same: false });
    expect([bal.same, prem.same, formatDelta(save.delta, save.same, "USD"), formatDelta(prem.delta, prem.same, "USD")])
      .toEqual([true, true, "−$4.00", "same"]);
    expect(s.topDrivers.map((d) => [d.name, d.amount])).toEqual([["Chicken", 14], ["Olive oil", 12], ["Berries", 8]]);
    const one = [bl("l1", "Chicken", chicken)];
    expect(bs(one, [bq("q1", chicken, 46)], 50)).toMatchObject({ barState: "near", statusLabel: "Near budget · $4.00 left" });
    expect(bs(one, [bq("q1", chicken, 46)], 40)).toMatchObject({ barState: "over", overBy: 6, statusLabel: "Over by $6.00" });
    expect(bs(one, [], 50)).toMatchObject({ estimatedTotal: null, statusLabel: "Add prices to see your total", topDrivers: [] });
    expect(bs(one, [bq("q1", chicken, 14)], null)).toMatchObject({ estimatedTotal: 14, target: null, statusLabel: "Set a weekly budget" });
  });
});

describe("pantrySavings, pantryNearExpiry, pantryNeedsReconfirm, lineValue & pack rounding", () => {
  it("covers pantry savings, D6/JD-005 expiry windows, timezone, and 0 g/null-gram rules", () => {
    const sl = (over: Partial<ShoppingLine> = {}) => line({ needGrams: 1200, confirmedStockGrams: 700, revision: 1, ...over });
    const sav = (ls: ShoppingLine[], currency: string | null = "USD") =>
      pantrySavings({ lines: ls, quotes: [quote()], currency, asOf: PRICING_AS_OF });
    const itm = (confirmedAt: string, confirmedGrams: number | null = 200) => ({ confirmedAt, confirmedGrams });
    expect(sav([sl()])).toEqual({ amount: 6, pricedLines: 1, unpricedLines: 0 });
    expect(sav([sl(), sl({ id: "l2", name: "rice", identity: identity("rice") }),
      sl({ id: "l3", confirmedStockGrams: 0 }), sl({ id: "l4", confirmedStockGrams: null }), sl({ id: "l5", checked: true })]))
      .toEqual({ amount: 6, pricedLines: 1, unpricedLines: 1 });
    expect(sav([sl({ needGrams: null })])).toEqual({ amount: 0, pricedLines: 0, unpricedLines: 1 });
    expect([sav([sl({ confirmedStockGrams: 0 })]), sav([sl()], null)]).toEqual([null, null]);
    for (const [d, near, due] of [
      ["2026-12-01", false, false], ["2026-11-30", true, true], ["2026-11-27", true, true],
      ["2026-11-26", false, true], ["2026-11-11", false, true],
    ] as const) {
      expect([pantryNearExpiry(itm(`${d}T18:00:00Z`), PRICING_AS_OF, "UTC"),
        pantryNeedsReconfirm(itm(`${d}T18:00:00Z`), PRICING_AS_OF, "UTC")]).toEqual([near, due]);
    }
    expect([
      pantryNearExpiry(itm("2026-12-01T03:00:00Z"), PRICING_AS_OF, "America/Denver"),
      pantryNearExpiry(itm("2026-12-01T03:00:00Z"), PRICING_AS_OF, "UTC"),
      pantryNearExpiry(itm("2026-11-30T12:00:00Z", 0), PRICING_AS_OF, "UTC"),
      pantryNearExpiry(itm("2026-11-30T12:00:00Z", null), PRICING_AS_OF, "UTC"),
      pantryNeedsReconfirm(itm("2026-12-01T03:00:00Z"), PRICING_AS_OF, "America/Denver"),
      pantryNeedsReconfirm(itm("2026-12-01T03:00:00Z"), PRICING_AS_OF, "UTC"),
      pantryNeedsReconfirm(itm("2026-11-26T12:00:00Z", 0), PRICING_AS_OF, "UTC"),
      pantryNeedsReconfirm(itm("2026-11-26T12:00:00Z", null), PRICING_AS_OF, "UTC"),
    ]).toEqual([true, false, false, true, true, false, false, true]);
  });

  it("covers lineValue, recipeProteinValue, JD-001 pack rounding, and loose produce pricing", () => {
    const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
    const oil = { ...identity("oil"), foodDbId: "olive-oil" };
    const vq = (over: Partial<PriceBookQuote> = {}) =>
      simpleQuote(identityKey(eggs), { amount: 6, quantity: 600, gramsPerUnit: 600, ...over });
    const lv = (l: { identity: IngredientIdentity | null; name: string }, qs: PriceBookQuote[], cur: string | null = "USD") =>
      lineValue({ line: l, quotes: qs, currency: cur, asOf: PRICING_AS_OF });
    const v = lv({ identity: eggs, name: "Eggs" }, [vq()]);
    expect([v.per100g, v.per30gProtein]).toEqual([expect.closeTo(1, 10), expect.closeTo((0.01 * 30) / 0.126, 10)]);
    expect(lv({ identity: eggs, name: "Eggs" }, [vq({ amount: 10, gramsPerUnit: 1000 })]).per100g!)
      .toBeLessThan(lv({ identity: eggs, name: "Eggs" }, [vq({ amount: 3, gramsPerUnit: 250 })]).per100g!);
    const each = vq({ basis: "each", unit: "each", quantity: 1, amount: 0.5, gramsPerUnit: null });
    expect(lv({ identity: eggs, name: "Eggs" }, [each]).per100g)
      .toBeCloseTo((0.5 / foodItemGrams("egg-whole-large")!) * 100, 10);
    for (const [l, qs, cur] of [
      [{ identity: eggs, name: "Eggs" }, [], "USD"],
      [{ identity: eggs, name: "Eggs" }, [vq({ observedAt: "2026-10-01" })], "USD"],
      [{ identity: eggs, name: "Eggs" }, [vq({ unit: "l", gramsPerUnit: null })], "USD"],
      [{ identity: identity("rice"), name: "Rice" },
        [vq({ key: keyOf("rice"), basis: "each", unit: "each", gramsPerUnit: null })], "USD"],
      [{ identity: eggs, name: "Eggs" }, [vq({ currency: "EUR" })], "USD"],
      [{ identity: eggs, name: "Eggs" }, [vq()], null],
    ] as [{ identity: IngredientIdentity | null; name: string }, PriceBookQuote[], string | null][]) {
      expect(lv(l, qs, cur)).toEqual({ per100g: null, per30gProtein: null });
    }
    for (const [l, key] of [
      [{ identity: identity("beans"), name: "Beans" }, beansKey],
      [{ identity: null, name: "Eggs" }, "name:eggs"],
      [{ identity: oil, name: "Oil" }, identityKey(oil)],
    ] as const) expect(lv(l, [vq({ key })])).toEqual({ per100g: expect.closeTo(1, 10), per30gProtein: null });
    expect(recipeProteinValue({ status: "priced", perServing: 2 }, 40)).toBeCloseTo(1.5, 10);
    for (const [cost, protein] of [
      [undefined, 40], [{ status: "partial", perServing: null }, 40], [{ status: "unknown", perServing: null }, 40],
      [{ status: "priced", perServing: 2 }, null], [{ status: "priced", perServing: 2 }, 0],
    ] as [Parameters<typeof recipeProteinValue>[0], number | null][]) expect(recipeProteinValue(cost, protein)).toBeNull();

    expect([packageCount(0, 500), packageBuyGrams(0, 500), packageCount(500, 500), packageCount(500.0004, 500),
      packageCount(500.002, 500), packageCount(501, 500), packageBuyGrams(501, 500)]).toEqual([0, 0, 1, 1, 2, 2, 1000]);
    expect([purchaseMassGrams(100, 1, 3), purchaseMassGrams(100, 2, 3)]).toEqual([33.3333, 66.6667]);
    expect([packageCount(0.0005, 50), packageBuyGrams(0.0005, 50)]).toEqual([0, 0]);
    expect(costOfNet(0.0005, sQuote({ amount: 5, quantity: 50, gramsPerUnit: 50 }), null)).toBe(0);
    const net = Math.round(((66.6667 + 33.3333) - 3 * 33.3333) * 10_000) / 10_000;
    expect(net > 0 && net < 0.001 && packageBuyGrams(net, 500) === 0).toBe(true);

    const [cId, bId] = [idOf("ref-carrots", { foodDbId: "carrot-raw" }), idOf("ref-banana", { foodDbId: "banana" })];
    const cQ = sQuote({
      id: "q-c", key: identityKey(cId), basis: "per_weight", amount: 1.98, quantity: 1, unit: "lb", gramsPerUnit: 453.59237,
    });
    const bQ = sQuote({ id: "q-b", key: identityKey(bId), basis: "each", amount: 0.35, quantity: 1, unit: "each", gramsPerUnit: null });
    expect(priceAt([sLine({ id: "l-c", name: "Carrots", identity: cId, needGrams: 226.7962 })], [cQ], { asOf: AS_OF }))
      .toMatchObject({ pricedLines: 1, knownSubtotal: 0.99, estimatedCheckoutAmount: 0.99 });
    expect(priceAt([sLine({ id: "l-b", name: "Bananas", identity: bId, needGrams: 250 })], [bQ], { asOf: AS_OF }))
      .toMatchObject({ pricedLines: 1, estimatedCheckoutAmount: 1.05 });
  });
});
