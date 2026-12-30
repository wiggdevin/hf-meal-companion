import { describe, expect, it } from "vitest";
import { groundActions, type CoachActionInput } from "@/lib/coach/actions";
import { refusePlanBlocked } from "@/lib/coach/plan-policy";
import type { FoodHit } from "@/lib/coach/executors";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

const row = (n: number, name: string, kcal: number, extra: Partial<FoodHit> = {}): FoodHit => ({
  foodRefId: `3f1b1a2c-0000-4000-8000-00000000000${n}`, name, brand: null, kcalPer100g: kcal, proteinPer100g: 10,
  carbsPer100g: 10, fatPer100g: 10, prefStatus: null, portionGrams: null, catalogFoodRevisionId: n,
  allergenTags: [], rowRead: true, ...extra });
const ground = async (input: object, hits: FoodHit[], profile = TEST_PROFILE) =>
  (await groundActions("u1", [input as CoachActionInput], profile, {
    searchFoods: async (_u, _q, limit) => hits.slice(0, limit), newActionId: () => "3f1b1a2c-0000-4000-8000-0000000000a1",
    knownEntries: async () => new Map(),
  })).actions;

const blockedBeef = row(1, "Beef jerky", 410, { blocked: true });
const turkey = row(2, "Turkey jerky", 300, { portionGrams: 28 });
const add = (name: string) => ({ kind: "add_slot_item", date: "2027-01-05", slot: "meal-1", item: { name } });
const save = (name: string) => ({ kind: "save_recipe", name: "Snack", items: [{ name }] });

describe("one food added without an amount", () => {
  it("keeps a blocked best match that has no portion", async () => {
    const added = await ground(add("jerky"), [blockedBeef, turkey]);
    expect(added).toMatchObject([{ flagged: ["jerky"], item: { foodRefId: blockedBeef.foodRefId, verdict: "blocked" } }]);
    expect(refusePlanBlocked(added).actions).toEqual([]);
    expect(await ground(save("jerky"), [blockedBeef, turkey]))
      .toMatchObject([{ flagged: ["jerky"], items: [{ foodRefId: blockedBeef.foodRefId, verdict: "blocked" }] }]);
  });

  it("takes no catalog portion that is far too much of the food", async () => {
    for (const [name, kcal, portionGrams] of [["Butter, salted", 717, 227], ["Olive oil", 884, 216]] as const) {
      const hits = [row(3, name, kcal, { portionGrams })];
      const [added] = await ground(add("food"), hits), [saved] = await ground(save("food"), hits);
      const items = [added.kind === "add_slot_item" && added.item, saved.kind === "save_recipe" && saved.items[0]];
      for (const item of items) expect(item && item.grams, name).toBeLessThanOrEqual(15);
    }
  });
});

const setMeal = { kind: "set_slot_meal", from: "2027-01-05", through: "2027-01-05", slot: "meal-1", items: [{ name: "jerky" }] };
const planMeals = { kind: "plan_meals", meals: [{ date: "2027-01-05", slot: "meal-1", title: "Jerky", items: [{ name: "jerky" }] }] };

describe("a meal planned without an amount", () => {
  it("never replaces a best match that is blocked or on Avoid", async () => {
    const plain = row(1, "Beef jerky", 410), avoided = { ...TEST_PROFILE, avoid_food_ref_ids: [plain.foodRefId!] };
    const dairy = { ...TEST_PROFILE, avoid_allergens: ["dairy"] };
    const cases: [FoodHit, typeof TEST_PROFILE][] = [[blockedBeef, TEST_PROFILE], [plain, avoided], [{ ...plain, allergenTags: ["dairy"] }, dairy]];
    for (const [first, profile] of cases) {
      for (const input of [setMeal, planMeals]) {
        const actions = await ground(input, [first, turkey], profile);
        expect(actions, input.kind).toMatchObject([{ flagged: ["jerky"] }]);
        expect(refusePlanBlocked(actions).actions, input.kind).toEqual([]);
      }
    }
  });
});

describe("a meal plan without grams and a catalog portion that is far too large", () => {
  const gramsOf = (action: object) => {
    const a = action as { items?: { grams: number; foodRefId: string }[]; meals?: { items: { grams: number; foodRefId: string }[] }[] };
    return (a.items ?? a.meals![0].items)[0];
  };
  it.each([["Butter, salted", 717, 227], ["Olive oil", 884, 216]] as const)("takes a usual serving of %s", async (name, kcal, portionGrams) => {
    const hit = row(3, name, kcal, { portionGrams });
    for (const input of [setMeal, planMeals]) {
      const [planned] = await ground(input, [hit]);
      expect(gramsOf(planned).grams, input.kind).toBeLessThanOrEqual(15);
      expect(gramsOf(planned).foodRefId, input.kind).toBe(hit.foodRefId);
    }
  });
});
