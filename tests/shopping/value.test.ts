/** Phase 20 1b B3 (spec D4): cost per 100 g and per 30 g protein from the picked quote's unit price. */
import { describe, expect, it } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import { foodItemGrams, type PriceBookQuote } from "@/lib/shopping/pricing";
import type { IngredientIdentity } from "@/lib/shopping/types";
import { lineValue, recipeProteinValue } from "@/lib/shopping/value";
import { identity } from "./fixture";

const ASOF = "2026-12-11";
const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const oil = { ...identity("oil"), foodDbId: "olive-oil" };
const quote = (over: Partial<PriceBookQuote> = {}): PriceBookQuote => ({
  id: "q1", key: identityKey(eggs), storeId: null, storeName: null, basis: "package", amount: 6,
  quantity: 600, unit: "g", gramsPerUnit: 600, currency: "USD", source: "manual",
  observedAt: "2026-12-10", createdAt: "2026-12-10T10:00:00Z", ...over,
});
const value = (line: { identity: IngredientIdentity | null; name: string }, quotes: PriceBookQuote[],
  currency: string | null = "USD") => lineValue({ line, quotes, currency, asOf: ASOF });

describe("lineValue (D4)", () => {
  it("prices a known line exactly from the unit price", () => {
    // $6 / 600 g = $0.01 per g; eggs carry 12.6 g protein per 100 g.
    const v = value({ identity: eggs, name: "Eggs" }, [quote()]);
    expect(v.per100g).toBeCloseTo(1, 10);
    expect(v.per30gProtein).toBeCloseTo((0.01 * 30) / 0.126, 10);
  });

  it("does not use the package-rounded cost: a bigger cheaper pack reads cheaper", () => {
    const small = value({ identity: eggs, name: "Eggs" }, [quote({ amount: 3, gramsPerUnit: 250 })]);
    const big = value({ identity: eggs, name: "Eggs" }, [quote({ amount: 10, gramsPerUnit: 1000 })]);
    expect(big.per100g!).toBeLessThan(small.per100g!);
  });

  it("prices an each quote through the food's item weight", () => {
    const each = quote({ basis: "each", unit: "each", quantity: 1, amount: 0.5, gramsPerUnit: null });
    const grams = foodItemGrams("egg-whole-large")!;
    expect(value({ identity: eggs, name: "Eggs" }, [each]).per100g).toBeCloseTo((0.5 / grams) * 100, 10);
  });

  it.each([
    ["no quote", { identity: eggs, name: "Eggs" }, [] as PriceBookQuote[], "USD"],
    ["a stale quote only", { identity: eggs, name: "Eggs" }, [quote({ observedAt: "2026-10-01" })], "USD"],
    ["no grams basis", { identity: eggs, name: "Eggs" }, [quote({ unit: "l", gramsPerUnit: null })], "USD"],
    ["each with no item weight", { identity: identity("rice"), name: "Rice" },
      [quote({ key: identityKey(identity("rice")), basis: "each", unit: "each", gramsPerUnit: null })], "USD"],
    ["another currency", { identity: eggs, name: "Eggs" }, [quote({ currency: "EUR" })], "USD"],
    ["no list currency", { identity: eggs, name: "Eggs" }, [quote()], null],
  ] as const)("shows — for both with %s", (_name, line, quotes, currency) => {
    expect(value(line, [...quotes], currency)).toEqual({ per100g: null, per30gProtein: null });
  });

  it.each([
    ["no food id", { identity: identity("beans"), name: "Beans" }, identityKey(identity("beans"))],
    ["a manual name-keyed line", { identity: null, name: "Eggs" }, "name:eggs"],
    ["zero protein", { identity: oil, name: "Oil" }, identityKey(oil)],
  ] as const)("shows per 100 g and — per 30 g protein with %s", (_name, line, key) => {
    const v = value(line, [quote({ key })]);
    expect(v.per100g).toBeCloseTo(1, 10);
    expect(v.per30gProtein).toBeNull();
  });
});

describe("recipeProteinValue (D4)", () => {
  it("is per serving ÷ protein × 30 for a fully priced recipe", () => {
    expect(recipeProteinValue({ status: "priced", perServing: 2 }, 40)).toBeCloseTo(1.5, 10);
  });
  it.each([
    ["no cost", undefined, 40],
    ["a partial cost", { status: "partial", perServing: null }, 40],
    ["an unknown cost", { status: "unknown", perServing: null }, 40],
    ["no protein", { status: "priced", perServing: 2 }, null],
    ["zero protein", { status: "priced", perServing: 2 }, 0],
  ] as const)("is null with %s", (_name, cost, protein) => {
    expect(recipeProteinValue(cost, protein)).toBeNull();
  });
});
