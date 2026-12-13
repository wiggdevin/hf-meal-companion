/** Phase 20 1b B4 (spec D5, D6): what pantry stock saved, and the near-expiry prompt. */
import { describe, expect, it } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { ShoppingLine } from "@/lib/shopping/types";
import { pantryNearExpiry, pantryNeedsReconfirm, pantrySavings } from "@/lib/shopping/value";
import { identity } from "./fixture";

const ASOF = "2026-12-11";
const beansKey = identityKey(identity("beans"));
const quote = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "q1", key: beansKey, storeId: null, storeName: null, basis: "package", amount: 3,
  quantity: 500, unit: "g", gramsPerUnit: 500, currency: "USD", source: "manual",
  observedAt: "2026-12-10", createdAt: "2026-12-10T10:00:00Z", ...over,
});
const line = (over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: "l1", periodId: "p", origin: "plan", name: "beans", identity: identity("beans"),
  category: "core", needGrams: 1200, confirmedStockGrams: 700, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over,
});
const savings = (lines: ShoppingLine[], quotes = [quote()], currency: string | null = "USD") =>
  pantrySavings({ lines, quotes, currency, asOf: ASOF });

describe("pantrySavings (D5)", () => {
  it("is the package-rounded difference: 1200 g needs 3 packs, the 500 g left needs 1", () => {
    expect(savings([line()])).toEqual({ amount: 6, pricedLines: 1, unpricedLines: 0 });
  });

  it("counts an unpriced line and skips lines with no stock or already bought", () => {
    const rice = line({ id: "l2", name: "rice", identity: identity("rice") });
    const s = savings([line(), rice, line({ id: "l3", confirmedStockGrams: 0 }),
      line({ id: "l4", confirmedStockGrams: null }), line({ id: "l5", checked: true })]);
    expect(s).toEqual({ amount: 6, pricedLines: 1, unpricedLines: 1 });
  });

  it("counts a line with unknown need as unpriced", () => {
    expect(savings([line({ needGrams: null })])).toEqual({ amount: 0, pricedLines: 0, unpricedLines: 1 });
  });

  it("is null with no stocked line or no currency", () => {
    expect(savings([line({ confirmedStockGrams: 0 })])).toBeNull();
    expect(savings([line()], [quote()], null)).toBeNull();
  });
});

describe("pantryNearExpiry (D6)", () => {
  const item = (confirmedAt: string, confirmedGrams: number | null = 200) => ({ confirmedAt, confirmedGrams });
  it.each([
    ["2026-12-01", false], // 10 days
    ["2026-11-30", true], // 11 days
    ["2026-11-27", true], // 14 days
    ["2026-11-26", false], // 15 days
  ])("confirmed %s shows the prompt on 2026-12-11: %s", (date, shown) => {
    expect(pantryNearExpiry(item(`${date}T18:00:00Z`), ASOF, "UTC")).toBe(shown);
  });
  it("uses the local date of the confirmation", () => {
    // 2026-12-01T03:00Z is still 2026-11-30 in Denver: 11 days, so the prompt shows.
    expect(pantryNearExpiry(item("2026-12-01T03:00:00Z"), ASOF, "America/Denver")).toBe(true);
    expect(pantryNearExpiry(item("2026-12-01T03:00:00Z"), ASOF, "UTC")).toBe(false);
  });
  it("skips a row used up (0 g) but keeps one with no amount", () => {
    expect(pantryNearExpiry(item("2026-11-30T12:00:00Z", 0), ASOF, "UTC")).toBe(false);
    expect(pantryNearExpiry(item("2026-11-30T12:00:00Z", null), ASOF, "UTC")).toBe(true);
  });
});

describe("pantryNeedsReconfirm (D6 + JD-005)", () => {
  const item = (confirmedAt: string, confirmedGrams: number | null = 200) => ({ confirmedAt, confirmedGrams });
  it.each([
    ["2026-12-01", false], // 10 days
    ["2026-11-30", true], // 11 days
    ["2026-11-27", true], // 14 days
    ["2026-11-26", true], // 15 days
    ["2026-11-11", true], // 30 days
  ])("confirmed %s needs reconfirmation on 2026-12-11: %s", (date, due) => {
    expect(pantryNeedsReconfirm(item(`${date}T18:00:00Z`), ASOF, "UTC")).toBe(due);
  });
  it("uses the local date of the confirmation and skips 0 g rows", () => {
    expect(pantryNeedsReconfirm(item("2026-12-01T03:00:00Z"), ASOF, "America/Denver")).toBe(true);
    expect(pantryNeedsReconfirm(item("2026-12-01T03:00:00Z"), ASOF, "UTC")).toBe(false);
    expect(pantryNeedsReconfirm(item("2026-11-26T12:00:00Z", 0), ASOF, "UTC")).toBe(false);
    expect(pantryNeedsReconfirm(item("2026-11-26T12:00:00Z", null), ASOF, "UTC")).toBe(true);
  });
});
