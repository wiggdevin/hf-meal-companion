import { describe, expect, it } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import {
  foodItemGrams, meterWords, pickQuote, priceList, quoteGramsPerUnit, quoteKeyForLine,
  recipeServingCost, VALID_BASIS_UNITS, type PriceBookQuote,
} from "@/lib/shopping/pricing";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { ingredient, recipe } from "../recipes/fixture";
import { identity, identityFor } from "./fixture";

const ASOF = "2026-12-11";
const beansKey = identityKey(identity("beans"));
const quote = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "q1", key: beansKey, storeId: null, storeName: null, basis: "package", amount: 3,
  quantity: 500, unit: "g", gramsPerUnit: 500, currency: "USD", source: "manual",
  observedAt: "2026-12-10", createdAt: "2026-12-10T10:00:00Z", ...over,
});
const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p", origin: "plan", name: "beans", identity: identity("beans"),
  category: "core", needGrams: 600, confirmedStockGrams: 0, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null,
  revision: 0, ...over,
});
const manual = (over: Partial<ShoppingLine> = {}): ShoppingLine => line({
  id: "m1", origin: "manual", name: "Birthday candles", identity: null, category: "manual",
  needGrams: null, purchaseConversionStatus: "unknown", ...over,
});
const win = (id: string, lineId: string, need: number | null, over: Partial<ShoppingPurchaseWindow> = {})
  : ShoppingPurchaseWindow => ({
  id, periodId: "p", lineId, windowStartDate: "2026-12-01", windowEndDate: "2026-12-07",
  needGrams: need, confirmedStockGrams: 0, buyGrams: null, checked: false, note: null,
  revision: 0, ...over,
});
const price = (lines: ShoppingLine[], quotes: PriceBookQuote[], extra: {
  windows?: ShoppingPurchaseWindow[]; budget?: number | null; readComplete?: boolean;
  currency?: string | null; storeId?: string | null } = {}) =>
  priceList({ period: { currency: extra.currency === undefined ? "USD" : extra.currency,
    budgetAmount: extra.budget ?? null }, lines, windows: extra.windows ?? [], quotes,
  storeId: extra.storeId, asOf: ASOF, readComplete: extra.readComplete ?? true });

const opts = (over: object = {}) => ({ key: beansKey, currency: "USD", storeId: null, asOf: ASOF,
  itemGrams: null, ...over });

describe("pickQuote", () => {
  it("prefers the same store, else the newest from any store", () => {
    const a = quote({ id: "a", storeId: "s1", observedAt: "2026-12-01" });
    const b = quote({ id: "b", storeId: "s2", observedAt: "2026-12-09" });
    expect(pickQuote([a, b], opts({ storeId: "s1" })).quote?.id).toBe("a");
    expect(pickQuote([a, b], opts({ storeId: "s3" })).quote?.id).toBe("b");
    expect(pickQuote([a, b], opts()).quote?.id).toBe("b");
  });
  it("in strictStore mode uses only the requested store's quotes and never falls back", () => {
    const freshOther = quote({ id: "other", storeId: "s2", observedAt: "2026-12-09" });
    const staleOther = quote({ id: "stale-other", storeId: "s2", observedAt: "2026-10-01" });
    const staleSame = quote({ id: "stale-same", storeId: "s1", observedAt: "2026-10-01" });
    const incompatOther = quote({ id: "inc-other", storeId: "s2", basis: "each", gramsPerUnit: null });
    expect(pickQuote([freshOther], opts({ storeId: "s1", strictStore: true })))
      .toEqual({ quote: null, staleOnly: false, incompatible: false });
    expect(pickQuote([staleOther], opts({ storeId: "s1", strictStore: true })))
      .toEqual({ quote: null, staleOnly: false, incompatible: false });
    expect(pickQuote([incompatOther], opts({ storeId: "s1", strictStore: true })))
      .toEqual({ quote: null, staleOnly: false, incompatible: false });
    expect(pickQuote([freshOther, staleSame], opts({ storeId: "s1", strictStore: true })))
      .toEqual({ quote: null, staleOnly: true, incompatible: false });
    expect(pickQuote([freshOther], opts({ storeId: null, strictStore: true })))
      .toEqual({ quote: null, staleOnly: false, incompatible: false });
  });
  it("uses day 30 and calls day 31 stale", () => {
    expect(pickQuote([quote({ observedAt: "2026-11-11" })], opts()).quote).not.toBeNull();
    const stale = pickQuote([quote({ observedAt: "2026-11-10" })], opts());
    expect(stale.quote).toBeNull();
    expect(stale.staleOnly).toBe(true);
  });
  it("refuses zero, negative, wrong currency, wrong key, no source and incompatible quotes", () => {
    for (const bad of [quote({ amount: 0 }), quote({ amount: -1 }), quote({ currency: "EUR" }),
      quote({ key: "other" }), quote({ source: "" as never }), quote({ gramsPerUnit: null }),
      quote({ basis: "each", gramsPerUnit: null })]) {
      expect(pickQuote([bad], opts()).quote).toBeNull();
    }
    expect(pickQuote([quote({ basis: "each", gramsPerUnit: null })], opts({ itemGrams: 50 })).quote)
      .not.toBeNull();
    expect(pickQuote([quote({ gramsPerUnit: null })], opts({ gramless: true })).quote).not.toBeNull();
  });
  it("breaks ties by createdAt, then lowest id, in any input order", () => {
    const rows = [
      quote({ id: "c", createdAt: "2026-12-10T09:00:00Z" }),
      quote({ id: "b", createdAt: "2026-12-10T11:00:00Z" }),
      quote({ id: "a", createdAt: "2026-12-10T11:00:00Z" }),
    ];
    const orders = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2], [0, 2, 1], [2, 0, 1]];
    for (const order of orders) {
      expect(pickQuote(order.map((i) => rows[i]), opts()).quote?.id).toBe("a");
    }
  });
});

describe("keys and conversions", () => {
  it("keys by identity, else by the normalized full name", () => {
    expect(quoteKeyForLine({ identity: identity("beans"), name: "beans" })).toBe(beansKey);
    expect(quoteKeyForLine({ identity: null, name: "  Broccoli,  Frozen " })).toBe("name:broccoli, frozen");
    expect(quoteKeyForLine({ identity: null, name: "Crème" })).toBe("name:creme");
  });
  it("lists valid units per basis", () => {
    expect(VALID_BASIS_UNITS.package).not.toContain("each");
    expect(VALID_BASIS_UNITS.per_weight).toEqual(["g", "kg", "oz", "lb"]);
    expect(VALID_BASIS_UNITS.each).toEqual(["each"]);
  });
  it("converts mass exactly and volume only through the food's own portion", () => {
    expect(quoteGramsPerUnit({ basis: "per_weight", quantity: 1, unit: "lb" })).toBe(453.59237);
    expect(quoteGramsPerUnit({ basis: "package", quantity: 16, unit: "oz" })).toBeCloseTo(453.59237, 5);
    expect(quoteGramsPerUnit({ basis: "package", quantity: 2, unit: "kg" })).toBe(2000);
    // whole milk: 1 cup = 244 g
    expect(quoteGramsPerUnit({ basis: "package", quantity: 1, unit: "l", foodDbId: "whole-milk" }))
      .toBeCloseTo(244 / 236.5882365 * 1000, 3);
    expect(quoteGramsPerUnit({ basis: "package", quantity: 8, unit: "fl_oz", foodDbId: "olive-oil" }))
      .toBeCloseTo(216, 3);
    expect(quoteGramsPerUnit({ basis: "package", quantity: 1, unit: "l", foodDbId: "banana" })).toBeNull();
    expect(quoteGramsPerUnit({ basis: "package", quantity: 1, unit: "l" })).toBeNull();
    expect(quoteGramsPerUnit({ basis: "each", quantity: 1, unit: "each" })).toBeNull();
    expect(quoteGramsPerUnit({ basis: "per_weight", quantity: 1, unit: "l", foodDbId: "whole-milk" }))
      .toBeNull();
    expect(quoteGramsPerUnit({ basis: "package", quantity: 0, unit: "g" })).toBeNull();
  });
  it("takes item grams from a one-item portion, 1 medium first, never the default flag", () => {
    expect(foodItemGrams("egg-whole-large")).toBe(44); // 1 medium beats 1 large
    expect(foodItemGrams("banana")).toBe(118);
    expect(foodItemGrams("whole-milk")).toBeNull();
    expect(foodItemGrams("no-such-food")).toBeNull();
    expect(foodItemGrams(null)).toBeNull();
  });
});

describe("priceList", () => {
  it("totals package prices and meets the budget on both sides and at equality", () => {
    const lines = [line(), line({ id: "l2", name: "rice", identity: identity("rice"), needGrams: 500 })];
    const quotes = [quote(), quote({ id: "q2", key: identityKey(identity("rice")), amount: 2.5 })];
    // beans: 600 g -> 2 x 3.00; rice: 500 g -> 1 x 2.50
    const s = price(lines, quotes, { budget: 8.5 });
    expect(s).toMatchObject({ requiredLines: 2, pricedLines: 2, unpricedLines: 0,
      knownSubtotal: 8.5, estimatedCheckoutAmount: 8.5, budgetMet: true, overBudgetAtLeast: null });
    expect(price(lines, quotes, { budget: 8.49 }).budgetMet).toBe(false);
    expect(price(lines, quotes, { budget: 9 }).budgetMet).toBe(true);
    expect(price(lines, quotes).budgetMet).toBeNull();
  });
  it("keeps total and verdict null when a plan line is unpriced, with an exact subtotal", () => {
    const s = price([line(), line({ id: "l2", name: "rice", identity: identity("rice") })], [quote()],
      { budget: 100 });
    expect(s).toMatchObject({ pricedLines: 1, unpricedLines: 1, knownSubtotal: 6,
      estimatedCheckoutAmount: null, budgetMet: null, overBudgetAtLeast: null });
    expect(s.unknownReasons[0]).toContain("rice");
  });
  it("keeps total null when a manual line is unpriced", () => {
    const s = price([line(), manual()], [quote()], { budget: 100 });
    expect(s).toMatchObject({ manualLines: 1, requiredLines: 2, unpricedLines: 1, knownSubtotal: 6,
      estimatedCheckoutAmount: null, budgetMet: null });
  });
  it("counts a plan line with unknown grams as required and unpriced", () => {
    const s = price([line({ needGrams: null })], [quote()]);
    expect(s).toMatchObject({ requiredLines: 1, pricedLines: 0, unpricedLines: 1 });
    const est = price([line({ purchaseConversionStatus: "estimated" })], [quote()]);
    expect(est).toMatchObject({ requiredLines: 1, unpricedLines: 1 });
  });
  it("leaves out a line known to need 0 g", () => {
    const s = price([line({ needGrams: 100, confirmedStockGrams: 100 })], []);
    expect(s.requiredLines).toBe(0);
    expect(s.estimatedCheckoutAmount).toBe(0);
  });
  it("uses buyGrams over need less stock", () => {
    const s = price([line({ buyGrams: 1000 })], [quote()]);
    expect(s.knownSubtotal).toBe(6);
    expect(price([line({ needGrams: 600, confirmedStockGrams: 150 })], [quote()]).knownSubtotal).toBe(3);
  });
  it("costs a gram-less manual line at its quote's amount, whatever the basis", () => {
    const key = "name:birthday candles";
    for (const basis of ["package", "per_weight", "each"] as const) {
      const s = price([manual()], [quote({ key, basis, amount: 4.25, gramsPerUnit: null })]);
      expect(s).toMatchObject({ pricedLines: 1, knownSubtotal: 4.25, estimatedCheckoutAmount: 4.25 });
    }
  });
  it("prices a monthly line window by window and refuses it when one window is unpriced", () => {
    const l = line({ needGrams: 1200 });
    const windows = [win("w1", "l1", 600), win("w2", "l1", 600, { windowStartDate: "2026-12-08" })];
    const split = price([l], [quote()], { windows });
    // 2 x 3 per window = 6 each, 12 total; the whole period at once is 3 packages (1200/500 -> 3) = 9
    expect(split.knownSubtotal).toBe(12);
    expect(price([l], [quote()]).knownSubtotal).toBe(9);
    // second window has unknown need
    const partial = price([l], [quote()], { windows: [windows[0], win("w2", "l1", null)] });
    expect(partial.lineCost.l1).toMatchObject({ amount: null, knownAmount: 6 });
    expect(partial.lineCost.l1.windows).toEqual({ w1: { amount: 6, quoteId: "q1" },
      w2: { amount: null, quoteId: null } });
    expect(partial).toMatchObject({ pricedLines: 0, unpricedLines: 1, knownSubtotal: 6,
      estimatedCheckoutAmount: null });
    // a window that needs nothing does not block pricing
    const free = price([l], [quote()], { windows: [windows[0],
      win("w2", "l1", 100, { confirmedStockGrams: 100 })] });
    expect(free.lineCost.l1.amount).toBe(6);
  });
  it("never gives a total or budget verdict when the read was partial", () => {
    const s = price([line()], [quote()], { budget: 100, readComplete: false });
    expect(s).toMatchObject({ readComplete: false, estimatedCheckoutAmount: null, budgetMet: null,
      knownSubtotal: 6 });
  });
  it("sets overBudgetAtLeast only when incomplete and already over", () => {
    const lines = [line(), line({ id: "l2", name: "rice", identity: identity("rice") })];
    expect(price(lines, [quote()], { budget: 5 }).overBudgetAtLeast).toBe(1);
    expect(price(lines, [quote()], { budget: 6 }).overBudgetAtLeast).toBeNull();
    expect(price([line()], [quote()], { budget: 5 }).overBudgetAtLeast).toBeNull(); // complete
    expect(price([line()], [quote()], { budget: 5 }).budgetMet).toBe(false);
  });
  it("prices weight quotes by exact weight", () => {
    const perLb = quote({ basis: "per_weight", amount: 4, quantity: 1, unit: "lb",
      gramsPerUnit: 453.59237 });
    expect(price([line({ needGrams: 226.796185 })], [perLb]).knownSubtotal).toBe(2);
  });
  it("prices each quotes through item weight and refuses without it", () => {
    const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
    const key = identityKey(eggs);
    const each = quote({ key, basis: "each", amount: 0.5, quantity: 1, unit: "each", gramsPerUnit: null });
    // 100 g of 44 g eggs = 3 eggs
    expect(price([line({ identity: eggs, needGrams: 100 })], [each]).knownSubtotal).toBe(1.5);
    const noWeight = identity("rice");
    const refused = price([line({ identity: noWeight, needGrams: 100 })],
      [{ ...each, key: identityKey(noWeight) }]);
    expect(refused.pricedLines).toBe(0);
    expect(refused.unknownReasons[0]).toContain("Priced per item, item weight unknown.");
  });
  it("refuses a volume quote with no volume portion", () => {
    const s = price([line()], [quote({ unit: "l", gramsPerUnit: null })]);
    expect(s.unpricedLines).toBe(1);
    expect(s.unknownReasons[0]).toContain("Priced by volume, weight unknown.");
  });
  it("counts staleLines and uses no stale quote for a total", () => {
    const s = price([line()], [quote({ observedAt: "2026-10-01" })]);
    expect(s).toMatchObject({ staleLines: 1, pricedLines: 0, knownSubtotal: 0 });
    expect(s.lineCost.l1.stale).toBe(true);
  });
  it("counts ticked lines and ticked windows in inCartAmount only", () => {
    const l2 = line({ id: "l2", name: "rice", identity: identity("rice"), checked: true });
    const quotes = [quote(), quote({ id: "q2", key: identityKey(identity("rice")), amount: 2 })];
    expect(price([line(), l2], quotes).inCartAmount).toBe(4);
    const windows = [win("w1", "l1", 600, { checked: true }), win("w2", "l1", 600)];
    expect(price([line({ checked: true })], quotes, { windows }).inCartAmount).toBe(6);
    expect(price([line({ checked: true }), manual({ checked: true })], quotes).inCartAmount).toBe(6);
  });
  it("prices nothing without a currency", () => {
    const s = price([line()], [quote()], { currency: null });
    expect(s).toMatchObject({ currency: null, pricedLines: 0, unpricedLines: 1, knownSubtotal: 0,
      estimatedCheckoutAmount: null });
    expect(s.unknownReasons[0]).toBe("Set a currency to price this list.");
  });
  it("rounds money to cents", () => {
    const third = quote({ basis: "per_weight", amount: 1, gramsPerUnit: 300 });
    expect(price([line({ needGrams: 100 })], [third]).knownSubtotal).toBe(0.33);
  });
  it("in strictStore mode leaves missing lines unpriced, keeps total null, and ignores other-store line assignments", () => {
    const l1 = line({ id: "l1", needGrams: 500, storePlaceId: "s2" });
    const l2 = line({ id: "l2", name: "rice", identity: identity("rice"), needGrams: 500, storePlaceId: "s2" });
    const quotes = [
      quote({ id: "q1-s1", storeId: "s1", amount: 4 }),
      quote({ id: "q1-s2", storeId: "s2", amount: 3 }),
      quote({ id: "q2-s2", key: identityKey(identity("rice")), storeId: "s2", amount: 2 }),
    ];
    const strict = priceList({
      period: { currency: "USD", budgetAmount: 3 },
      lines: [l1, l2],
      windows: [],
      quotes,
      storeId: "s1",
      strictStore: true,
      asOf: ASOF,
      readComplete: true,
    });
    expect(strict).toMatchObject({
      pricedLines: 1, unpricedLines: 1, knownSubtotal: 4,
      estimatedCheckoutAmount: null, budgetMet: null, overBudgetAtLeast: 1,
    });
    expect(strict.lineCost.l2).toEqual({ amount: null, knownAmount: 0, quoteId: null, stale: false });
    // Strict mode with no storeId fails closed rather than mixing line.storePlaceId quotes.
    const noStore = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines: [l1],
      windows: [],
      quotes,
      storeId: null,
      strictStore: true,
      asOf: ASOF,
      readComplete: true,
    });
    expect(noStore).toMatchObject({ pricedLines: 0, unpricedLines: 1, estimatedCheckoutAmount: null });
  });
});

describe("meterWords", () => {
  const lines = [line(), line({ id: "l2", name: "rice", identity: identity("rice") })];
  it("writes every D6 state", () => {
    expect(meterWords(price([line()], [], { currency: null }))).toBe("Set a currency to see prices.");
    expect(meterWords(price(lines, [quote()]))).toBe("Known so far $6.00 · 1 of 2 priced · any store");
    expect(meterWords(price([line()], [quote()], { budget: 10 }))).toBe("$6.00 of $10.00 · Under budget · any store");
    expect(meterWords(price([line()], [quote()], { budget: 4 })))
      .toBe("$6.00 of $4.00 · Over budget by $2.00 · any store");
    expect(meterWords(price(lines, [quote()], { budget: 5 })))
      .toBe("Over budget by at least $1.00 · 1 of 2 priced · any store");
    expect(meterWords(price(lines, [quote()], { budget: 20 })))
      .toBe("Known so far $6.00 of $20.00 · 1 not priced · any store");
  });
  it("never reads a partly read list as the whole list", () => {
    expect(meterWords(price([], [], { readComplete: false })))
      .toBe("Known so far $0.00 · 0 of 0 priced · list not fully read · any store");
    expect(meterWords(price([line()], [quote()], { budget: 5, readComplete: false })))
      .toBe("Over budget by at least $1.00 · 1 of 1 priced · list not fully read · any store");
    expect(meterWords(price([line()], [quote()], { readComplete: false })))
      .toBe("Known so far $6.00 · 1 of 1 priced · list not fully read · any store");
    expect(meterWords(price([line()], [quote()], { budget: 20, readComplete: false })))
      .toBe("Known so far $6.00 of $20.00 · list not fully read · any store");
  });
  it("names the store and the cart in Shop mode", () => {
    const s = price([line({ checked: true })], [quote()]);
    expect(meterWords(s, { shopMode: true, storeName: "Corner Market" }))
      .toBe("Total $6.00 · 1 of 1 priced · at Corner Market · In cart $6.00");
  });
});

describe("recipeServingCost", () => {
  const ctx = { identityFor, currency: "USD", asOf: ASOF };
  const keyOf = (ref: string) => identityKey(identity(ref));
  it("differs per serving and per batch when the package is larger than a batch", () => {
    const r = recipe({ servings: 2, ingredients: [ingredient({ seq: 1, name: "beans", purchaseGrams: 100 })] });
    const cost = recipeServingCost(r, [quote({ key: keyOf("beans"), amount: 5, gramsPerUnit: 500 })], ctx);
    expect(cost).toEqual({ status: "priced", perServing: 0.5, wholePackages: 5,
      pricedIngredients: 1, requiredIngredients: 1 });
  });
  it("rounds one food used twice to packages once", () => {
    const r = recipe({ servings: 1, ingredients: [
      ingredient({ seq: 1, name: "beans", foodRefId: "beans", purchaseGrams: 300 }),
      ingredient({ seq: 2, name: "beans again", foodRefId: "beans", purchaseGrams: 300 }),
    ] });
    const cost = recipeServingCost(r, [quote({ key: keyOf("beans"), amount: 5, gramsPerUnit: 500 })], ctx);
    // 600 g -> 2 packages = 10
    expect(cost.wholePackages).toBe(10);
    const small = recipe({ servings: 1, ingredients: [
      ingredient({ seq: 1, name: "beans", foodRefId: "beans", purchaseGrams: 200 }),
      ingredient({ seq: 2, name: "beans again", foodRefId: "beans", purchaseGrams: 200 }),
    ] });
    const grouped = recipeServingCost(small, [quote({ key: keyOf("beans"), amount: 5, gramsPerUnit: 500 })], ctx);
    expect(grouped.wholePackages).toBe(5); // 400 g -> one package, not two
    expect(grouped.perServing).toBe(4); // 400 g x 5/500
  });
  it("reports partial and unknown, with no numbers", () => {
    const r = recipe({ ingredients: [ingredient({ seq: 1, name: "beans" }), ingredient({ seq: 2, name: "salt" })] });
    const partial = recipeServingCost(r, [quote({ key: keyOf("beans") })], ctx);
    expect(partial).toEqual({ status: "partial", perServing: null, wholePackages: null,
      pricedIngredients: 1, requiredIngredients: 2 });
    expect(recipeServingCost(r, [], ctx)).toMatchObject({ status: "unknown", perServing: null,
      pricedIngredients: 0, requiredIngredients: 2 });
  });
  it("ignores optional ingredients and unknown conversions", () => {
    const r = recipe({ ingredients: [ingredient({ seq: 1, name: "beans" }),
      ingredient({ seq: 2, name: "salt", required: false })] });
    expect(recipeServingCost(r, [quote({ key: keyOf("beans") })], ctx))
      .toMatchObject({ status: "priced", requiredIngredients: 1 });
    const unknown = recipe({ ingredients: [ingredient({ seq: 1, name: "beans",
      purchaseConversionStatus: "unknown", purchaseGrams: null })] });
    expect(recipeServingCost(unknown, [quote({ key: keyOf("beans") })], ctx).status).toBe("unknown");
  });
  it("prices each quotes by item weight", () => {
    const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
    const r = recipe({ servings: 2, ingredients: [ingredient({ seq: 1, name: "eggs", foodRefId: "eggs",
      foodDbId: "egg-whole-large", purchaseGrams: 88 })] });
    const q = quote({ key: identityKey(eggs), basis: "each", amount: 0.5, gramsPerUnit: null, unit: "each" });
    const cost = recipeServingCost(r, [q], { ...ctx, identityFor: () => eggs });
    expect(cost).toMatchObject({ status: "priced", perServing: 0.5, wholePackages: 1 });
  });
});
