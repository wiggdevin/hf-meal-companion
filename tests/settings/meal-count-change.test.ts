import { describe, expect, it } from "vitest";
import { describeMealCountChange, formatImpactItem, formatMealList, previewDateRange } from "@/lib/settings/meal-count-change";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { defaultStore } from "@/lib/store";
import type { FoodComponent, Store } from "@/lib/types";

const TODAY = "2026-10-05";
const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const chicken: FoodComponent = { name: "Grilled chicken", qty: 6, unit: "oz", role: "protein",
  macros: { kcal: 280, protein: 52, carbs: 0, fat: 6 } };
const makeStore = (mealsPerDay: number | null, mutate?: (store: Store) => void): Store => {
  const store = defaultStore(); store.settings.mealsPerDay = mealsPerDay; mutate?.(store); return store;
};
const sel = (localDate: string, slotId: string, recipeName: string): AcceptedRecipeSelection => ({
  id: `sel-${localDate}-${slotId}`, localDate, slotId, recipeId: "r-1", recipeRevisionId: "rev-1",
  recipeName, servingFraction: 1, ingredientSnapshot: [],
  nutritionSnapshot: { kcal: known(500), protein: known(40), carbs: known(45), fat: known(16) },
  exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
});
const meal = (title: string) => ({ baseMealId: null, title, components: [chicken] });

describe("describeMealCountChange", () => {
  it("computes the 7-day preview window and resolves added meals with shift and overrides", () => {
    expect(previewDateRange(TODAY)).toEqual({ start: "2026-10-05", end: "2026-10-11" });
    const plain = describeMealCountChange(makeStore(3), 5, TODAY);
    expect([plain.direction, plain.keptTimesShift]).toEqual(["increase", true]);
    expect(plain.addedMeals).toEqual([
      { slot: "meal-4", label: "Meal 4", time: "16:30", clock: "4:30 pm" },
      { slot: "meal-5", label: "Meal 5", time: "19:30", clock: "7:30 pm" },
    ]);
    expect(formatMealList(plain.addedMeals)).toBe("Meal 4 (4:30 pm) and Meal 5 (7:30 pm)");
    const shifted = describeMealCountChange(
      makeStore(3, (s) => { s.settings.shiftMinutes = 30; s.settings.slotTimes = { "meal-4": "17:15" }; }), 5, TODAY,
    );
    expect(shifted.addedMeals).toEqual([
      { slot: "meal-4", label: "Meal 4", time: "17:45", clock: "5:45 pm" },
      { slot: "meal-5", label: "Meal 5", time: "20:00", clock: "8:00 pm" },
    ]);
  });
  it("derives the current count from activeTargetProfile when mealsPerDay is null", () => {
    const store = makeStore(null, (s) => {
      s.settings.activeTargetProfile = { revision: 1,
        training: { kcal: 2800, protein: 170, carbs: 340, fat: 80 }, rest: { kcal: 2400, protein: 170, carbs: 240, fat: 80 } };
    });
    const summary = describeMealCountChange(store, 3, TODAY);
    expect([summary.currentCount, summary.direction, summary.removedMeals.map((m) => m.slot)])
      .toEqual([5, "decrease", ["meal-4", "meal-5"]]);
  });
  it("reports truthfully from resolveDay what stays visible vs hidden in removed slots", () => {
    const store = makeStore(5, (s) => {
      s.days[TODAY] = { date: TODAY, eaten: { "meal-4": "2026-10-05T16:30:00Z" }, itemOverrides: { "meal-4": meal("Turkey wrap") } };
      s.days["2026-10-06"] = { date: "2026-10-06", itemOverrides: { "meal-5": meal("Cottage cheese bowl") } };
      s.days["2026-10-07"] = { date: "2026-10-07",
        itemOverrides: { "meal-4": { baseMealId: null, components: [], time: "20:00" } }, notes: { "meal-5": "Keep it light" } };
      s.days["2026-10-04"] = { date: "2026-10-04", itemOverrides: { "meal-4": meal("Yesterday bowl") } };
      s.days["2026-10-12"] = { date: "2026-10-12", itemOverrides: { "meal-4": meal("Next week bowl") } };
    });
    const summary = describeMealCountChange(store, 3, TODAY,
      [sel("2026-10-11", "meal-4", "Lentil soup"), sel("2026-10-12", "meal-4", "Day eight dish")]);
    const expected = [
      [{ date: TODAY, dayLabel: "Today", slot: "meal-4", slotLabel: "Meal 4", kind: "eaten", dish: "Turkey wrap", staysVisible: true },
        "Today — Meal 4: Turkey wrap (already eaten, stays)"],
      [{ date: "2026-10-06", dayLabel: "Tomorrow", slot: "meal-5", slotLabel: "Meal 5", kind: "edited",
        dish: "Cottage cheese bowl", staysVisible: true }, "Tomorrow — Meal 5: Cottage cheese bowl (edited meal, stays on that day)"],
      [{ date: "2026-10-07", dayLabel: "Wednesday", slot: "meal-4", slotLabel: "Meal 4", kind: "time",
        dish: "Custom time (8:00 pm)", staysVisible: false }, "Wednesday — Meal 4: Custom time (8:00 pm) (hidden, not deleted)"],
      [{ date: "2026-10-07", dayLabel: "Wednesday", slot: "meal-5", slotLabel: "Meal 5", kind: "note",
        dish: "Saved note", staysVisible: false }, "Wednesday — Meal 5: Saved note (hidden, not deleted)"],
      [{ date: "2026-10-11", dayLabel: "Sunday", slot: "meal-4", slotLabel: "Meal 4", kind: "placed",
        dish: "Lentil soup", staysVisible: true }, "Sunday — Meal 4: Lentil soup (placed dish, stays on that day)"],
    ] as const;
    expect([summary.hasHiddenOnlyItems, summary.affectedItems]).toEqual([true, expected.map(([row]) => row)]);
    const lines = summary.affectedItems.map(formatImpactItem);
    expect(lines).toEqual(expected.map(([, line]) => line));
    for (const line of lines) expect(line).not.toMatch(/\b(kcal|calori\w*|protein|carbs?|fat|macros?)\b/i);
  });
  it("ignores explicitly cleared or removed empty slots", () => {
    const store = makeStore(5, (s) => {
      s.days["2026-10-06"] = { date: "2026-10-06", itemOverrides: {
        "meal-4": { baseMealId: null, components: [], cleared: true },
        "meal-5": { baseMealId: null, components: [], removed: true } } };
    });
    const summary = describeMealCountChange(store, 3, TODAY);
    expect([summary.affectedItems, summary.hasHiddenOnlyItems]).toEqual([[], false]);
  });
});
