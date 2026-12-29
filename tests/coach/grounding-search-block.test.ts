import { describe, expect, it } from "vitest";
import { groundActions, type CoachActionInput } from "@/lib/coach/actions";
import { refusePlanBlocked } from "@/lib/coach/plan-policy";
import type { FoodHit } from "@/lib/coach/executors";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

// The search also blocks by a diet choice from the setup, which the food's own tags and the profile do not show.
const beef: FoodHit = { foodRefId: "3f1b1a2c-0000-4000-8000-000000000001", name: "Beef jerky", brand: null, kcalPer100g: 410,
  proteinPer100g: 33, carbsPer100g: 30, fatPer100g: 16, prefStatus: null, portionGrams: 28, catalogFoodRevisionId: 7,
  allergenTags: [], rowRead: true, blocked: true };
const ground = (input: object) => groundActions("u1", [input as CoachActionInput], TEST_PROFILE, {
  searchFoods: async () => [beef], newActionId: () => "3f1b1a2c-0000-4000-8000-0000000000a1", knownEntries: async () => new Map(),
});

describe("a food that the search blocks", () => {
  it("stays blocked in a log, and is not put in the plan", async () => {
    const [log] = (await ground({ kind: "log_meal", date: "2027-01-05", slot: "meal-1", items: [{ name: "jerky", grams: 28 }] })).actions;
    expect(log).toMatchObject({ flagged: ["jerky"], items: [{ verdict: "blocked" }] });
    const plan = (await ground({ kind: "add_slot_item", date: "2027-01-05", slot: "meal-1", item: { name: "jerky", grams: 28 } })).actions;
    expect(plan).toMatchObject([{ flagged: ["jerky"], item: { verdict: "blocked" } }]);
    expect(refusePlanBlocked(plan).actions).toEqual([]);
  });

  it("can still be put on Avoid", async () => {
    const { actions, clarifications } = await ground({ kind: "add_to_avoid", name: "jerky" });
    expect(clarifications).toEqual([]);
    expect(actions).toMatchObject([{ kind: "add_to_avoid", foodRefId: beef.foodRefId }]);
  });
});
