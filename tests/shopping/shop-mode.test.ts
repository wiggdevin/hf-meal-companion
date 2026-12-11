import { describe, expect, it } from "vitest";
import { positiveNumber, priceDraft, quoteIsStale, shopWindow, unitFor } from "@/lib/shopping/shop-mode";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";

const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p", origin: "plan", name: "Oats", identity: null, category: "core",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 0, ...over,
});
const win = (id: string, start: string, end: string, checked = false): ShoppingPurchaseWindow => ({
  id, periodId: "p", lineId: "l1", windowStartDate: start, windowEndDate: end, needGrams: 100,
  confirmedStockGrams: 0, buyGrams: null, checked, note: null, revision: 0,
});
const quote = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "q", key: "name:oats", storeId: null, storeName: null, basis: "package", amount: 4.5,
  quantity: 1000, unit: "g", gramsPerUnit: 1000, currency: "USD", source: "manual",
  observedAt: "2026-12-01T10:00:00Z", createdAt: "2026-12-01T10:00:00Z", ...over,
});

describe("shopWindow (D11: the window a Shop mode tick acts on)", () => {
  const weeks = [win("w1", "2026-12-01", "2026-12-07"), win("w2", "2026-12-08", "2026-12-14"),
    win("w3", "2026-12-15", "2026-12-21")];

  it("is the window holding today", () => {
    expect(shopWindow("l1", weeks, "2026-12-10")?.id).toBe("w2");
  });
  it("is the window holding today even when it is ticked, so a second tap unticks it", () => {
    const ticked = weeks.map((row) => row.id === "w2" ? { ...row, checked: true } : row);
    expect(shopWindow("l1", ticked, "2026-12-10")?.id).toBe("w2");
  });
  it("is the earliest unticked window when none holds today", () => {
    const early = weeks.map((row) => row.id === "w1" ? { ...row, checked: true } : row);
    expect(shopWindow("l1", early, "2026-11-20")?.id).toBe("w2");
  });
  it("is the last window when every window is ticked and none holds today", () => {
    expect(shopWindow("l1", weeks.map((row) => ({ ...row, checked: true })), "2026-12-30")?.id).toBe("w3");
  });
  it("is null for a line with no windows", () => {
    expect(shopWindow("other", weeks, "2026-12-10")).toBeNull();
  });
});

describe("priceDraft (D11: the price row's first values)", () => {
  it("starts from the newest quote for the key and store", () => {
    const draft = priceDraft(line(), "name:oats", [quote({ id: "old", amount: 3 }),
      quote({ id: "new", amount: 5, observedAt: "2026-12-09T10:00:00Z" }),
      quote({ id: "store", amount: 9, storeId: "s1", observedAt: "2026-12-10T10:00:00Z" }),
      quote({ id: "key", key: "name:rice", amount: 7, observedAt: "2026-12-11T10:00:00Z" }),
      quote({ id: "cad", amount: 12, currency: "CAD", observedAt: "2026-12-11T11:00:00Z" })], null, "USD");
    expect(draft).toEqual({ amount: "5", quantity: "1000", unit: "g", basis: "package" });
  });
  it("never prefills a quote in another currency", () => {
    expect(priceDraft(line({ origin: "manual" }), "name:oats", [quote({ amount: 12, currency: "CAD" })], null, "USD"))
      .toEqual({ amount: "", quantity: "1", unit: "each", basis: "each" });
  });
  it("starts a line with known grams as a package in grams, with no amount", () => {
    expect(priceDraft(line({ buyGrams: 452.6 }), "name:oats", [], null, "USD"))
      .toEqual({ amount: "", quantity: "453", unit: "g", basis: "package" });
  });
  it("starts any other line as one item, never a guessed amount", () => {
    expect(priceDraft(line({ origin: "manual" }), "name:oats", [], null, "USD"))
      .toEqual({ amount: "", quantity: "1", unit: "each", basis: "each" });
  });
});

describe("unitFor and positiveNumber", () => {
  it("keeps a unit valid for the basis, else the basis's first", () => {
    expect(unitFor("per_weight", "lb")).toBe("lb");
    expect(unitFor("per_weight", "ml")).toBe("g");
    expect(unitFor("each", "g")).toBe("each");
  });
  it("reads a comma decimal and refuses zero, negatives, words and amounts over 100000", () => {
    expect(positiveNumber("3,49")).toBe(3.49);
    expect(positiveNumber(" 2 ")).toBe(2);
    for (const bad of ["", "0", "-1", "abc", "100001"]) expect(positiveNumber(bad)).toBeNull();
  });
});

describe("quoteIsStale", () => {
  const at = (observedAt: string) => ({ observedAt }) as PriceBookQuote;
  it("counts day 30 and marks day 31 stale (D3)", () => {
    expect(quoteIsStale(at("2026-11-10T23:00:00Z"), "2026-12-10")).toBe(false);
    expect(quoteIsStale(at("2026-11-09T01:00:00Z"), "2026-12-10")).toBe(true);
  });
});
