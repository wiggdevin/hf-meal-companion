import { describe, expect, it } from "vitest";
import { buildBudgetSummary, formatDelta } from "@/lib/shopping/budget-summary";
import { identityKey } from "@/lib/shopping/aggregate";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { identity } from "./fixture";

const AS_OF = "2026-12-16";
const chickenId = identity("chicken");
const berriesId = identity("berries");
const riceId = identity("rice");
const oilId = identity("olive-oil");

const basePeriod: Pick<ShoppingPeriod, "currency" | "budgetAmount" | "priceMode"> = {
  currency: "USD",
  budgetAmount: 50,
  priceMode: "balanced",
};

function line(id: string, name: string, idObj: ReturnType<typeof identity>, grams = 500): ShoppingLine {
  return {
    id,
    periodId: "p1",
    origin: "plan",
    name,
    identity: idObj,
    category: "core",
    needGrams: grams,
    confirmedStockGrams: null,
    buyGrams: grams,
    packageGrams: null,
    purchaseConversionStatus: "known",
    sources: [],
    pinned: false,
    checked: false,
    note: null,
    revision: 1,
  };
}

function quote(
  id: string,
  idObj: ReturnType<typeof identity>,
  amount: number,
  observedAt = AS_OF,
  storeId = "st1",
): PriceBookQuote {
  return {
    id,
    key: identityKey(idObj),
    storeId,
    storeName: storeId === "st1" ? "Preferred" : "Discount",
    basis: "package",
    amount,
    quantity: 500,
    unit: "g",
    gramsPerUnit: 500,
    currency: "USD",
    source: "manual",
    observedAt,
    createdAt: `${observedAt}T10:00:00Z`,
  };
}

describe("buildBudgetSummary", () => {
  it("computes total, headroom, coverage, three mode deltas, and top 3 cost drivers", () => {
    const lines = [
      line("l1", "Chicken", chickenId),
      line("l2", "Berries", berriesId),
      line("l3", "Rice", riceId),
      line("l4", "Olive oil", oilId),
    ];
    const quotes = [
      // Chicken: newest $14 (balanced/premium), cheaper $10 (save_money)
      quote("q1", chickenId, 14, AS_OF, "st1"),
      quote("q2", chickenId, 10, "2026-12-15", "st2"),
      // Berries: $8
      quote("q3", berriesId, 8, AS_OF, "st1"),
      // Rice: $4
      quote("q4", riceId, 4, AS_OF, "st1"),
      // Olive oil: $12
      quote("q5", oilId, 12, AS_OF, "st1"),
    ];

    const summary = buildBudgetSummary({
      period: basePeriod,
      lines,
      quotes,
      asOf: AS_OF,
      readComplete: true,
    });

    // Balanced total = 14 + 8 + 4 + 12 = $38.00 against $50 target
    expect(summary.estimatedTotal).toBe(38);
    expect(summary.target).toBe(50);
    expect(summary.headroom).toBe(12);
    expect(summary.barState).toBe("under");
    expect(summary.statusLabel).toBe("$12.00 left");
    expect(summary.coverageLabel).toBe("4 of 4 items priced");

    // 3 mode deltas: Save money = $34 (-$4), Balanced = $38 (same), Premium = $38 (same)
    expect(summary.modeDeltas).toHaveLength(3);
    const save = summary.modeDeltas.find((m) => m.mode === "save_money")!;
    const balanced = summary.modeDeltas.find((m) => m.mode === "balanced")!;
    const premium = summary.modeDeltas.find((m) => m.mode === "premium")!;
    expect(save).toMatchObject({ total: 34, delta: -4, same: false });
    expect(formatDelta(save.delta, save.same, "USD")).toBe("−$4.00");
    expect(balanced.same).toBe(true);
    expect(premium.same).toBe(true);
    expect(formatDelta(premium.delta, premium.same, "USD")).toBe("same");

    // Top 3 drivers: Chicken ($14), Olive oil ($12), Berries ($8)
    expect(summary.topDrivers.map((d) => [d.name, d.amount])).toEqual([
      ["Chicken", 14],
      ["Olive oil", 12],
      ["Berries", 8],
    ]);
  });

  it("classifies near (>=90%) and over budget states honestly", () => {
    const lines = [line("l1", "Chicken", chickenId)];
    const quotes = [quote("q1", chickenId, 46)];

    const near = buildBudgetSummary({
      period: { ...basePeriod, budgetAmount: 50 },
      lines,
      quotes,
      asOf: AS_OF,
      readComplete: true,
    });
    expect(near.barState).toBe("near");
    expect(near.statusLabel).toBe("Near budget · $4.00 left");

    const over = buildBudgetSummary({
      period: { ...basePeriod, budgetAmount: 40 },
      lines,
      quotes,
      asOf: AS_OF,
      readComplete: true,
    });
    expect(over.barState).toBe("over");
    expect(over.overBy).toBe(6);
    expect(over.statusLabel).toBe("Over by $6.00");
  });

  it("returns null total and 'Add prices to see your total' when nothing is priced (never $0)", () => {
    const summary = buildBudgetSummary({
      period: basePeriod,
      lines: [line("l1", "Chicken", chickenId)],
      quotes: [],
      asOf: AS_OF,
      readComplete: true,
    });
    expect(summary.estimatedTotal).toBeNull();
    expect(summary.statusLabel).toBe("Add prices to see your total");
    expect(summary.topDrivers).toEqual([]);
  });

  it("prompts 'Set a weekly budget' when target is null", () => {
    const summary = buildBudgetSummary({
      period: { ...basePeriod, budgetAmount: null },
      lines: [line("l1", "Chicken", chickenId)],
      quotes: [quote("q1", chickenId, 14)],
      asOf: AS_OF,
      readComplete: true,
    });
    expect(summary.estimatedTotal).toBe(14);
    expect(summary.target).toBeNull();
    expect(summary.statusLabel).toBe("Set a weekly budget");
  });
});
