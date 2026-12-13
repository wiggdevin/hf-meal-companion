import { describe, expect, it } from "vitest";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import { slotIsReplaced, swapBaseMealId } from "@/lib/today/swap-base";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { SlotOverride, Store } from "@/lib/types";

const DATE = "2026-12-13";
const SLOT = "meal-3";
const nutrient = (value: number) => ({ value, status: "known" as const, sourceRevisionId: null });
const selection = {
  id: "s", localDate: DATE, slotId: SLOT, recipeId: "r", recipeRevisionId: "rev", recipeName: "Stew",
  servingFraction: 1, ingredientSnapshot: [], exactFitAvailable: true, approximateFitAvailable: true,
  evidenceIssues: [], planRevision: 1, baselineSwap: null, baselineOverride: null,
  acceptedAt: "2026-12-13T10:00:00Z",
  nutritionSnapshot: { kcal: nutrient(300), protein: nutrient(20), carbs: nutrient(40), fat: nutrient(8) },
} as unknown as AcceptedRecipeSelection;

const store = (override?: SlotOverride): Store => {
  const base = defaultStore();
  return { ...base, days: { ...base.days, [DATE]: { date: DATE, updatedAt: "2026-12-13T11:00:00Z",
    ...(override ? { itemOverrides: { [SLOT]: override } } : {}) } } };
};
const shown = (override?: SlotOverride) =>
  withAcceptedRecipeSelections(store(override), [selection]).days[DATE].itemOverrides?.[SLOT];

const eggs = [{ name: "Eggs", qty: 2, unit: "whole" as const, role: "protein" as const,
  macros: { kcal: 140, protein: 12, carbs: 1, fat: 10 } }];

describe("JA-005: leaving a swapped-in recipe", () => {
  it("offers the way back on a recipe slot that has no override of its own", () => {
    expect(slotIsReplaced(undefined, "recipe:rev")).toBe(true);
    expect(slotIsReplaced(undefined, "gen:plate")).toBe(false);
    expect(slotIsReplaced({ baseMealId: null, components: [], followPlan: true }, "gen:plate")).toBe(false);
    expect(slotIsReplaced({ baseMealId: null, components: eggs }, "gen:plate")).toBe(true);
  });

  it("keeps a plate's own id and drops a recipe's", () => {
    expect(swapBaseMealId("gen:plate")).toBe("gen:plate");
    expect(swapBaseMealId("recipe:rev")).toBeNull();
    expect(swapBaseMealId(undefined)).toBeNull();
  });

  it("a food swap or a reset made after the recipe wins over it", () => {
    expect(shown()?.title).toBe("Stew");
    expect(shown({ baseMealId: null, components: eggs, title: "Eggs", mutationId: "m1" })?.title).toBe("Eggs");
    expect(shown({ baseMealId: null, components: [], followPlan: true, mutationId: "m2" })?.title).toBeUndefined();
  });

  it("foods swapped in after a recipe are not judged as an unchecked recipe", () => {
    const reason = (baseMealId: string | null) => resolveDay(
      store({ baseMealId, components: eggs, title: "Eggs", mutationId: "m1" }), DATE)
      .slots.find((slot) => slot.slot === SLOT)?.ruleMark?.reason ?? null;
    // The raw recipe id is what the swap used to save: the food plate then carried the recipe's mark.
    expect(reason("recipe:rev")).toMatch(/recipe/i);
    expect(reason(swapBaseMealId("recipe:rev")) ?? "").not.toMatch(/recipe/i);
  });
});
