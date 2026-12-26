/** Diners per meal (JD-009): every place that takes a plan allows 1 to 30 at each known meal, and nothing else. */
import { describe, expect, it } from "vitest";
import type { ShoppingDraft } from "@/lib/shopping/contracts";
import { shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { periodDraft, periodPatch } from "@/lib/shopping/validation";
import { BASE_DRAFT } from "./_s1_fixtures";

const valid: ShoppingDraft = { ...BASE_DRAFT, mealCoverage: ["breakfast", "dinner"], budgetAmount: null, currency: null, locale: null };
type MealPeople = Record<string, number>;
const accepted = (mealPeople: MealPeople) => [
  shoppingPreviewBody.safeParse({ draft: { ...valid, mealPeople }, basket: [] }).success,
  periodDraft.safeParse({ ...valid, mealPeople }).success, periodPatch.safeParse({ mealPeople }).success,
];

describe("diners for each meal", () => {
  it("may be left out, set for one meal, and taken away", () => {
    expect([shoppingPreviewBody.safeParse({ draft: valid, basket: [] }).success, periodPatch.safeParse({ mealPeople: null }).success]).toEqual([true, true]);
    const fine: MealPeople[] = [{ dinner: 4, breakfast: 2 }, { "meal-3": 4 }, { dinner: 1 }, { dinner: 30 }];
    expect(fine.flatMap(accepted)).not.toContain(false);
  });
  it.each<MealPeople>([{ dinner: 0 }, { dinner: -1 }, { dinner: 31 }, { dinner: 2.5 }, { brunch: 2 }])("refuses %o", (bad) => {
    expect(accepted(bad)).toEqual([false, false, false]);
  });
});
