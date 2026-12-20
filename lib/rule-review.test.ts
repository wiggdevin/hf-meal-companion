import { describe, expect, it } from "vitest";
import { applyRuleChoices, reviewStatus } from "./rule-review";

const row = { avoid_allergens: ["gluten", "soy", "dairy"], banned_categories: ["beans", "simple_sugars", "personally_avoided"] };
describe("historical food-rule provenance", () => {
  it("keeps stored review marker authoritative even if candidate arrays change", () => {
    expect(reviewStatus(true, null, row)).toEqual({ required: true,
      candidateAllergens: ["gluten", "dairy"], candidateCategories: ["beans", "simple_sugars"] });
    expect([reviewStatus(false, null, row).required, reviewStatus(true, "2026-09-26T00:00:00Z", row).required,
      reviewStatus(true, null, { avoid_allergens: ["soy"], banned_categories: ["personally_avoided"] }).required])
      .toEqual([false, false, true]);
  });

  it("keeps chosen candidates and leaves unrelated authored rules untouched", () => {
    const status = reviewStatus(true, null, row);
    const p = { allergens: { gluten: "keep" as const, dairy: "remove" as const }, categories: { beans: "remove" as const } };
    expect(() => applyRuleChoices(row, status, p)).toThrow(/every rule/i);
    expect(applyRuleChoices(row, status, { ...p, categories: { beans: "remove", simple_sugars: "keep" } }))
      .toEqual({ avoid_allergens: ["gluten", "soy"], banned_categories: ["simple_sugars", "personally_avoided"] });
  });
});
