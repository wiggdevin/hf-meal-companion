import { describe, expect, it } from "vitest";
import { identityKey, packageBuyGrams, packageCount } from "@/lib/shopping/aggregate";
import { costOfNet, foodItemGrams, priceList, quoteGramsPerUnit } from "@/lib/shopping/pricing";
import { purchaseMassGrams } from "@/lib/shopping/purchase-mass";
import {
  SYNTHETIC_AS_OF,
  syntheticIdentity,
  syntheticLine,
  syntheticQuote,
} from "../fixtures/jados-shopping/basket-fixture";

describe("JADOS shopping: unit & package conversion and pack rounding", () => {
  it("converts mass units exactly and volume units only via food density", () => {
    expect(quoteGramsPerUnit({ basis: "package", quantity: 1, unit: "kg" })).toBe(1000);
    expect(quoteGramsPerUnit({ basis: "package", quantity: 16, unit: "oz" })).toBeCloseTo(453.59237, 5);
    expect(quoteGramsPerUnit({ basis: "per_weight", quantity: 2, unit: "lb" })).toBeCloseTo(907.18474, 5);

    // Olive oil has a 1 cup = 216 g portion in FOOD_DB (8 fl oz = 1 cup).
    expect(quoteGramsPerUnit({ basis: "package", quantity: 8, unit: "fl_oz", foodDbId: "olive-oil" }))
      .toBeCloseTo(216, 3);
    // Whole milk has 1 cup = 244 g; 1 L scales through that density.
    expect(quoteGramsPerUnit({ basis: "package", quantity: 1, unit: "l", foodDbId: "whole-milk" }))
      .toBeCloseTo((244 / 236.5882365) * 1000, 3);

    // Foods without a plain volume portion cannot invent density for volume quotes.
    expect(quoteGramsPerUnit({ basis: "package", quantity: 1, unit: "l", foodDbId: "apple-with-skin" })).toBeNull();
    expect(quoteGramsPerUnit({ basis: "package", quantity: 500, unit: "ml" })).toBeNull();
  });

  it("rounds purchasable packages up to whole packs with sub-milligram tolerance at exact multiples", () => {
    expect(packageCount(0, 500)).toBe(0);
    expect(packageBuyGrams(0, 500)).toBe(0);
    expect(packageCount(500, 500)).toBe(1);
    expect(packageCount(500.0004, 500)).toBe(1);
    expect(packageCount(500.002, 500)).toBe(2);
    expect(packageCount(501, 500)).toBe(2);
    expect(packageBuyGrams(501, 500)).toBe(1000);
    // Exact half-up mass scaling matches SQL numeric(x, 4).
    expect(purchaseMassGrams(100, 1, 3)).toBe(33.3333);
    expect(purchaseMassGrams(100, 2, 3)).toBe(66.6667);
  });

  it("JD-001 treats a sub-milligram net as rounding residue and buys nothing (audit A018)", () => {
    // Reviewed 2026-12-12: a net under 1 mg is decimal residue, not a need. Buying a package for it
    // over-buys and charges a full unit.
    expect(packageCount(0.0005, 50)).toBe(0);
    expect(packageBuyGrams(0.0005, 50)).toBe(0);
    const quote = syntheticQuote({ basis: "package", amount: 5, quantity: 50, unit: "g", gramsPerUnit: 50 });
    expect(costOfNet(0.0005, quote, null)).toBe(0);
  });

  it("JD-001 regression: a confirmed stock from three 1-serving batches does not buy a package after a 2+1 split", () => {
    // 100 g over 3 servings eaten as 3 x 1 serving = 3 x 33.3333 = 99.9999 g; the person confirms that
    // as stock. Re-planned as 2 + 1 servings = 66.6667 + 33.3333 = 100.0000 g. Net 0.0001 g.
    const stock = 3 * 33.3333;
    const need = 66.6667 + 33.3333;
    const net = Math.round((need - stock) * 10_000) / 10_000;
    expect(net).toBeGreaterThan(0);
    expect(net).toBeLessThan(0.001);
    expect(packageBuyGrams(net, 500)).toBe(0);
  });
});

describe("JADOS shopping: loose produce pricing", () => {
  it("prices loose produce by exact weight without whole-package rounding", () => {
    const carrotsId = syntheticIdentity("ref-carrots", { foodDbId: "carrot-raw" });
    const line = syntheticLine({
      id: "l-carrots",
      name: "Carrots",
      identity: carrotsId,
      needGrams: 226.7962, // 0.5 lb
    });
    const perLb = syntheticQuote({
      id: "q-carrots-lb",
      key: identityKey(carrotsId),
      basis: "per_weight",
      amount: 1.98,
      quantity: 1,
      unit: "lb",
      gramsPerUnit: 453.59237,
    });
    const summary = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines: [line],
      windows: [],
      quotes: [perLb],
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(summary.pricedLines).toBe(1);
    expect(summary.knownSubtotal).toBe(0.99);
    expect(summary.estimatedCheckoutAmount).toBe(0.99);
  });

  it("prices countable loose produce by whole pieces via medium item weight", () => {
    // Bananas (118 g), red bell peppers (119 g), onions (110 g), apples (169 g) have "1 medium" portions.
    expect(foodItemGrams("banana")).toBe(118);
    expect(foodItemGrams("bell-pepper-red")).toBe(119);
    expect(foodItemGrams("onion-raw")).toBe(110);
    expect(foodItemGrams("apple-with-skin")).toBe(169);

    const bananaId = syntheticIdentity("ref-banana", { foodDbId: "banana" });
    // 250 g of bananas -> ceil(250 / 118) = 3 whole bananas @ $0.35 each = $1.05
    const line = syntheticLine({ id: "l-banana", name: "Bananas", identity: bananaId, needGrams: 250 });
    const eachQuote = syntheticQuote({
      id: "q-banana-each",
      key: identityKey(bananaId),
      basis: "each",
      amount: 0.35,
      quantity: 1,
      unit: "each",
      gramsPerUnit: null,
    });
    const summary = priceList({
      period: { currency: "USD", budgetAmount: null },
      lines: [line],
      windows: [],
      quotes: [eachQuote],
      asOf: SYNTHETIC_AS_OF,
      readComplete: true,
    });
    expect(summary.pricedLines).toBe(1);
    expect(summary.estimatedCheckoutAmount).toBe(1.05);
  });

  it.fails("JD-008 resolves single-item weights for loose produce labeled as fruit/named item in FOOD_DB", () => {
    // FOOD_DB holds '1 avocado, NS as to Florida or California' (201 g), '1 cucumber (8-1/4")' (301 g),
    // '1 fruit (2-1/8" dia)' for lemon (58 g) and '1 fruit (2" dia)' for lime (67 g),
    // but foodItemGrams ONE_ITEM regex misses all four so per-item pricing fails closed.
    expect(foodItemGrams("avocado")).toBe(201);
    expect(foodItemGrams("cucumber")).toBe(301);
    expect(foodItemGrams("lemon")).toBe(58);
    expect(foodItemGrams("lime")).toBe(67);
  });
});
