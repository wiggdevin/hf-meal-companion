import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  store: vi.fn(), eligible: vi.fn(), favorites: vi.fn(), taste: vi.fn(), pantry: vi.fn(), recipes: vi.fn(), constraints: vi.fn(), profiles: vi.fn(),
}));
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), loadStore: mocks.store }));
vi.mock("@/lib/foods/eligible-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: mocks.eligible,
}));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: mocks.favorites }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: mocks.taste }));
vi.mock("@/lib/shopping-client", () => ({ listPantry: mocks.pantry }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: mocks.recipes }));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: mocks.constraints }));
vi.mock("@/lib/profile/instances-client", () => ({ fetchProfileInstances: mocks.profiles }));

import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import type { Food } from "@/lib/foods";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { weekFoods } from "@/lib/shopping/week/foods";
import { dayParts, readWeek, WEEK_DAYS_MAX } from "@/lib/shopping/week/load";
import type { FoodComponent, ResolvedDay, ResolvedSlot, RuleMark, SlotId, Store, StoredDay } from "@/lib/types";
import { F, food } from "@/tests/helpers/meal-foods";
import { TEST_USER } from "@/tests/helpers/account";
import { makeReadyStore } from "@/tests/today/_fixtures";

const [TODAY, TOMORROW] = ["2026-12-07", "2026-12-08"];
const BLOCKED: RuleMark = { verdict: "blocked", reason: "It has peanut, which your rules exclude." };
const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const comp = (name: string, qty = 4, unit: FoodComponent["unit"] = "oz"): FoodComponent =>
  ({ name, qty, unit, role: "protein", macros: { kcal: 100, protein: 20, carbs: 0, fat: 2 } });
const recipe = (lines: [string, number, string][], over: Partial<AcceptedRecipeSelection> = {}) => ({
  id: "sel-1", localDate: TODAY, slotId: "meal-2", recipeId: "bowl", recipeRevisionId: "bowl-v1", recipeName: "Rice bowl", servingFraction: 1,
  ingredientSnapshot: lines.map(([name, quantity, unit], i) => ({ seq: i + 1, name, quantity, unit, foodRefId: null, foodDbId: null,
    foodRevisionId: null, grams: 100, purchaseGrams: null, state: "cooked" })),
  nutritionSnapshot: { kcal: known(500), protein: known(40), carbs: known(45), fat: known(15) },
  exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ruleMark: null,
  ruleMarkEpoch: foodRulesEpoch(), ruleMarkVerdictEpoch: recipeVerdictEpoch(), ruleMarkRulesKey: foodRulesKey({ dietPrefs: null }), ...over,
}) as AcceptedRecipeSelection;
const slotOf = (id: string, components: FoodComponent[], over: Partial<ResolvedSlot> = {}): ResolvedSlot => ({
  slot: id as SlotId, time: "12:00", label: id, components, macros: components[0].macros, eaten: false,
  meal: { id: "gen", name: id, slot: id as SlotId, prepMinutes: 0, tags: [], components, macros: components[0].macros }, ...over,
});
const dayOf = (slots: ResolvedSlot[]) => ({ date: TODAY, slots }) as unknown as ResolvedDay;
const fine = () => null;

let account: AccountHandle;
const holdStore = (foods: Food[], days: Record<string, Partial<StoredDay>> = {}, checked = foods, marks: [string, RuleMark][] = []): Store => {
  const store = makeReadyStore(foods);
  store.days = Object.fromEntries(Object.entries(days).map(([date, day]) => [date, { date, ...day }]));
  mocks.store.mockReturnValue(store);
  mocks.eligible.mockImplementation(async () => new StampedEligibleSet(checked.map((f) => f.id), new Map(marks), foodRulesKey(store.settings), foodRulesEpoch()));
  return store;
};
const mine = (components: FoodComponent[]): Partial<StoredDay> =>
  ({ itemOverrides: { "meal-1": { baseMealId: null, title: "Mine", components } } });
beforeEach(() => {
  vi.resetAllMocks(); unbindAccount(); account = bindAccount(TEST_USER);
  mocks.favorites.mockResolvedValue([]); mocks.pantry.mockResolvedValue([]); mocks.recipes.mockResolvedValue([]);
  mocks.taste.mockResolvedValue({ status: "ok", items: [] });
  holdStore([F.chicken, F.rice, F.broccoli, F.oliveOil, F.eggs]);
});
afterEach(() => unbindAccount());

describe("dayParts", () => {
  it("skips what is eaten and what has no meal, and keeps each food's own mark", () => {
    const day = dayOf([slotOf("meal-1", [comp("Eggs")], { eaten: true }), slotOf("meal-2", [comp("Oats")], { meal: null }),
      slotOf("meal-3", [comp("Rice"), { ...comp("Peanut butter", 2, "tbsp"), role: "free" }], { componentRuleMarks: [null, BLOCKED] })]);
    expect(dayParts(day, [], fine)).toEqual([
      { mealKey: `${TODAY}:meal-3`, name: "Rice", qty: 4, unit: "oz", role: "protein", mark: null },
      { mealKey: `${TODAY}:meal-3`, name: "Peanut butter", qty: 2, unit: "tbsp", role: null, mark: BLOCKED },
    ]);
  });
  it("gives a recipe's ingredients in the units of the plan, with the recipe's own verdict", () => {
    const row = recipe([["cooked rice", 270, "Grams"], ["olive oil", 1, "tablespoon"], ["lemon", 1, "piece"]]);
    const slot = (mark: RuleMark | null) => slotOf("meal-2", [comp("Rice bowl", 1, "whole")],
      { meal: { id: "recipe:bowl-v1", name: "Rice bowl", slot: "meal-2", prepMinutes: 0, tags: [], components: [], macros: comp("x").macros }, ruleMark: mark });
    const other = recipe([["tofu", 1, "g"]], { localDate: TOMORROW });
    expect(dayParts(dayOf([slot(null)]), [other, row], fine).map((p) => [p.name, p.qty, p.unit, p.mark]))
      .toEqual([["cooked rice", 270, "g", null], ["olive oil", 1, "tbsp", null], ["lemon", 1, "whole", null]]);
    const unsure: RuleMark = { verdict: "unknown", reason: "Checking against your updated food rules." };
    const own = (name: string) => (name === "olive oil" ? BLOCKED : name === "lemon" ? unsure : null);
    expect(dayParts(dayOf([slot(null)]), [row], own).map((p) => p.mark)).toEqual([null, BLOCKED, null]);
    expect(dayParts(dayOf([slot(unsure)]), [row], own).map((p) => [p.mark?.verdict, p.dropped])).toEqual([["unknown", undefined], ["blocked", undefined], ["unknown", undefined]]);
    expect(dayParts(dayOf([slot({ ...BLOCKED })]), [row], own).map((p) => [p.mark?.verdict, p.dropped])).toEqual([["blocked", true], ["blocked", true], ["blocked", true]]);
  });
});

describe("readWeek", () => {
  it("throws when the food rules cannot be read", async () => {
    mocks.eligible.mockRejectedValue(new Error("Couldn’t check your food rules. Try again."));
    await expect(readWeek(account, TODAY)).rejects.toThrow("food rules");
  });
  it("fails the plan when the recipes cannot be read, and reads them again on the next try", async () => {
    const week = await readWeek(account, TODAY);
    mocks.recipes.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
    await expect(week.parts(1)).rejects.toThrow("offline");
    expect((await week.parts(1)).length).toBeGreaterThan(0);
    await week.parts(3);
    expect(mocks.recipes.mock.calls).toEqual([[TODAY, "2026-12-20"], [TODAY, "2026-12-20"]]);
  });
  it("reads likes with today's rules, the Avoid list, and only pantry food that is still there", async () => {
    const pb = food("pb", "Peanut butter", "fat", [25, 20, 50]), shrimp: Food = { ...food("shrimp", "Shrimp, cooked", "protein", [24, 0, 0]), status: "avoid" };
    holdStore([F.chicken, pb, F.tofu, shrimp], {}, [F.chicken], [["pb", BLOCKED]]);
    mocks.favorites.mockResolvedValue([{ kind: "food", name: "Chicken breast, roasted" }, { kind: "recipe", name: "Soup" }, { kind: "food", name: " " }]);
    mocks.taste.mockResolvedValue({ status: "ok", items: [{ name: "Shrimp" }, { name: "Kefir" }] });
    mocks.pantry.mockResolvedValue([{ name: "Rice", confirmedGrams: null }, { name: "Oats", confirmedGrams: 0 }, { name: "Eggs", confirmedGrams: 120 }]);
    const week = await readWeek(account, TODAY);
    expect(week.liked.slice(0, 3).map((f) => [f.name, f.why, f.role, f.mark?.verdict ?? null])).toEqual([
      ["Chicken breast, roasted", "starred", "protein", null], ["Shrimp", "often", null, "blocked"], ["Kefir", "often", null, "unknown"]]);
    expect(Object.fromEntries(week.liked.slice(3).map((f) => [f.name, f.mark?.verdict ?? null])))
      .toEqual({ "Chicken breast, roasted": null, "Peanut butter": "blocked", "Tofu, firm": "unknown" });
    expect([week.avoid, week.pantry, week.today]).toEqual([["shrimp"], ["Rice", "Eggs"], TODAY]);
  });
  it("marks a starred food that was not checked itself, also when another food of its family was", async () => {
    const oat = food("oat", "Milk, oat", "carb", [1, 7, 2]), bar = food("bar", "Granola bar", "carb", [3, 20, 6]);
    holdStore([oat, bar, F.chicken]);
    mocks.favorites.mockResolvedValue(["Granola bar, soft, peanut butter", "Milk, whole", "Milk, oat", "Chicken breast"].map((name) => ({ kind: "food", name })));
    const week = await readWeek(account, TODAY), shown = weekFoods({ parts: [], liked: week.liked, avoid: [], pantry: [], listed: [], people: 1, metric: false });
    expect(week.liked.slice(0, 4).map((f) => f.mark?.verdict ?? null)).toEqual(["unknown", "unknown", null, null]);
    expect(Object.fromEntries(shown.foods.map((f) => [f.name, f.ticked]))).toEqual({ "Granola bar, soft, peanut butter": false, "Milk, whole": false,
      "Milk, oat": true, "Chicken breast": true, "Granola bar": true });
  });
  it("still opens without stars, taste or pantry, but never for another account", async () => {
    mocks.favorites.mockRejectedValue(new Error("no store")); mocks.pantry.mockRejectedValue(new Error("503"));
    mocks.taste.mockResolvedValue({ status: "unavailable" });
    const week = await readWeek(account, TODAY);
    expect([week.pantry, week.liked.every((f) => f.why === "favorite")]).toEqual([[], true]);
    mocks.pantry.mockRejectedValue(new AccountChanged());
    await expect(readWeek(account, TODAY)).rejects.toBeInstanceOf(AccountChanged);
    mocks.pantry.mockImplementation(async () => { bindAccount("22222222-2222-4222-8222-222222222222"); return []; });
    await expect(readWeek(account, TODAY)).rejects.toBeInstanceOf(AccountChanged);
    account = bindAccount(TEST_USER); mocks.pantry.mockResolvedValue([]);
    const open = await readWeek(account, TODAY); unbindAccount();
    await expect(open.parts(1)).rejects.toBeInstanceOf(AccountChanged);
  });
  it("reads the person's own days: what is eaten is left out, a recipe gives its ingredients, a saved food is checked", async () => {
    holdStore([F.chicken, F.rice, F.broccoli, F.oliveOil, F.eggs], {
      [TODAY]: { ...mine([comp("Halibut"), comp("Eggs, whole, cooked")]), eaten: { "meal-3": `${TODAY}T18:00:00Z` } },
    });
    mocks.recipes.mockResolvedValue([recipe([["cooked lentils", 200, "g"], ["cumin", 1, "teaspoon"]])]);
    const week = await readWeek(account, TODAY), today = await week.parts(1);
    expect([...new Set(today.map((p) => p.mealKey))]).toEqual([`${TODAY}:meal-1`, `${TODAY}:meal-2`]);
    expect(today.map((p) => [p.name, p.unit, p.mark?.verdict ?? null])).toEqual([
      ["Halibut", "oz", "unknown"], ["Eggs, whole, cooked", "oz", null], ["cooked lentils", "g", null], ["cumin", "tsp", null]]);
    const two = await week.parts(2);
    expect([two.slice(0, today.length), new Set(two.map((p) => p.mealKey.slice(0, 10)))]).toEqual([today, new Set([TODAY, TOMORROW])]);
    expect(two.slice(today.length).length).toBeGreaterThan(0);
    const most = await week.parts(99);
    expect(new Set(most.map((p) => p.mealKey.slice(0, 10))).size).toBe(WEEK_DAYS_MAX);
    expect(await week.parts(0)).toEqual(today);
  });
  it("offers starters only to an account with no likes and no plan, and only ones its rules allow", async () => {
    await readWeek(account, TODAY);
    expect(mocks.constraints).not.toHaveBeenCalled();
    const store = holdStore([]); store.settings.dietPrefs = { flags: ["vegan"] } as Store["settings"]["dietPrefs"];
    mocks.constraints.mockResolvedValue({ rev: 1, profile: { avoid_allergens: ["soy"], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null } });
    mocks.profiles.mockResolvedValue({ instances: [] });
    const week = await readWeek(account, TODAY);
    const shown = weekFoods({ parts: await week.parts(7), liked: week.liked, avoid: ["Banana"], pantry: [], listed: [], people: 1, metric: false });
    const names = [...shown.foods, ...shown.more].map((f) => f.name);
    expect([week.liked.every((f) => f.why === "starter"), shown.from, names.includes("Quinoa")]).toEqual([true, "starters", true]);
    for (const name of names) expect(name).not.toMatch(/chicken|turkey|salmon|tuna|egg|yogurt|whey|tofu|tempeh|edamame|banana/i);
    mocks.constraints.mockResolvedValue(null);
    expect((await readWeek(account, TODAY)).liked).toEqual([]);
  });
});
