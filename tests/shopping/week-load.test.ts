import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  store: vi.fn(), eligible: vi.fn(), favorites: vi.fn(), taste: vi.fn(), pantry: vi.fn(), recipes: vi.fn(), constraints: vi.fn(), profiles: vi.fn(), foodsRead: vi.fn(),
}));
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), loadStore: mocks.store }));
vi.mock("@/lib/foods/eligible-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: mocks.eligible,
}));
vi.mock("@/lib/favorites-client", async (orig) => ({ ...await orig<typeof import("@/lib/favorites-client")>(), listFavorites: mocks.favorites }));
vi.mock("@/lib/sync/client", async (orig) => ({ ...await orig<typeof import("@/lib/sync/client")>(), foodsAreRead: mocks.foodsRead }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: mocks.taste }));
vi.mock("@/lib/shopping-client", () => ({ listPantry: mocks.pantry }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: mocks.recipes }));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: mocks.constraints }));
vi.mock("@/lib/profile/instances-client", () => ({ fetchProfileInstances: mocks.profiles }));

import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, noteFoodRulesChanged, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { writeStoredPrefRefs } from "@/lib/foods/pref-ref-store";
import type { Food } from "@/lib/foods";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { shoppingRuleMark } from "@/lib/shopping/rule-marks";
import { followWeek, isChanged, rememberWeek } from "@/lib/shopping/week/follow";
import { listNote, weekFoods } from "@/lib/shopping/week/foods";
import { quickMeals } from "@/lib/shopping/week/quick-meals";
import { dayParts, readWeek, stampNow, WEEK_DAYS_MAX } from "@/lib/shopping/week/load";
import type { FoodComponent, ResolvedDay, ResolvedSlot, RuleMark, SlotId, Store, StoredDay } from "@/lib/types";
import { F, food } from "@/tests/helpers/meal-foods";
import { TEST_USER } from "@/tests/helpers/account";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { PB_REF, ruleCtx, ruleFacts } from "./_s3_routes";
import { mkLine } from "./_s3_ui";

const [TODAY, TOMORROW] = ["2026-12-07", "2026-12-08"];
const BLOCKED: RuleMark = { verdict: "blocked", reason: "It has peanut, which your rules exclude." };
const UNSURE: RuleMark = { verdict: "unknown", reason: "It has not been checked." };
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
  mocks.taste.mockResolvedValue({ status: "ok", items: [] }); mocks.foodsRead.mockResolvedValue(true);
  holdStore([F.chicken, F.rice, F.broccoli, F.oliveOil, F.eggs]);
});
afterEach(() => unbindAccount());

describe("dayParts", () => {
  it("skips what is eaten and what has no meal, and keeps each food's own mark", () => {
    const day = dayOf([slotOf("meal-1", [comp("Eggs")], { eaten: true }), slotOf("meal-2", [comp("Oats")], { meal: null }),
      slotOf("meal-3", [comp("Rice"), { ...comp("Peanut butter", 2, "tbsp"), role: "free" }], { componentRuleMarks: [null, BLOCKED] })]);
    const of = (ingredientSeq: number) => ({ localDate: TODAY, slotId: "meal-3", recipeId: null, recipeRevisionId: null, ingredientSeq });
    expect(dayParts(day, [], fine)).toEqual([
      { mealKey: `${TODAY}:meal-3`, of: of(1), name: "Rice", qty: 4, unit: "oz", role: "protein", mark: null, grams: 113.398 },
      { mealKey: `${TODAY}:meal-3`, of: of(2), name: "Peanut butter", qty: 2, unit: "tbsp", role: null, mark: BLOCKED, grams: 32 },
    ]);
  });
  it("keeps a recipe line's own record, its weight, and whether it is weighed cooked", () => {
    const row = recipe([["cooked rice", 270, "g"], ["lemon", 1, "piece"]]);
    Object.assign(row.ingredientSnapshot[0], { foodRefId: "ref-rice", foodRevisionId: 7, grams: 270 });
    Object.assign(row.ingredientSnapshot[1], { foodDbId: "lemon-raw", grams: null, state: "raw" });
    const slot = slotOf("meal-2", [comp("Rice bowl", 1, "whole")],
      { meal: { id: "recipe:bowl-v1", name: "Rice bowl", slot: "meal-2", prepMinutes: 0, tags: [], components: [], macros: comp("x").macros }, ruleMark: null });
    expect(dayParts(dayOf([slot]), [row], fine).map((p) => p.of)).toEqual(row.ingredientSnapshot.map((line) =>
      ({ localDate: TODAY, slotId: "meal-2", recipeId: row.recipeId, recipeRevisionId: row.recipeRevisionId, ingredientSeq: line.seq })));
    expect(dayParts(dayOf([slot]), [row], fine).map((p) => [p.identity, p.grams, p.cooked])).toEqual([
      [{ foodRefId: "ref-rice", foodDbId: null, catalogFoodRevisionId: 7, purchaseState: "as_purchased", variantKey: "as_purchased" }, 270, true],
      [{ foodRefId: null, foodDbId: "lemon-raw", catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "as_purchased" }, undefined, undefined]]);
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
  it("can read a gated account’s own Today meals without requesting or proposing shared recipes", async () => {
    const week = await readWeek(account, TODAY, "today-only");
    const parts = await week.parts(2);
    expect(quickMeals(parts)).toHaveLength(6);
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every((p) => p.of?.recipeId === null && !p.mark)).toBe(true);
    expect(await week.holds()).toBe(true);
    expect(await week.propose(7)).toBeNull();
    for (const call of [mocks.recipes, mocks.pantry, mocks.taste, mocks.favorites]) expect(call).not.toHaveBeenCalled();
    mocks.eligible.mockRejectedValue(new Error("offline"));
    await expect(readWeek(account, TODAY, "today-only")).rejects.toThrow("offline");
  });
  it("keeps an unknown component out of cooking ideas even when the shared catalog is off", async () => {
    holdStore([F.eggs, F.rice], { [TODAY]: mine([comp("Halibut"), comp(F.rice.name)]) });
    const parts = await (await readWeek(account, TODAY, "today-only")).parts(1);
    expect(parts.find((p) => p.name === "Halibut")?.mark?.verdict).toBe("unknown");
    expect(quickMeals(parts).some((m) => m.slot === "Meal 1")).toBe(false);
  });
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
    const at = (name: string, confirmedGrams: number | null, day: string, purchaseState = "raw") => ({ name, confirmedGrams, confirmedAt: `${day}T12:00:00Z`, identity: { purchaseState } });
    mocks.pantry.mockResolvedValue([at("Rice", null, TODAY), at("Oats", 0, TODAY), at("Eggs", 120, "2026-11-01"), at("Beans", 300, "2026-12-01", "cooked")]);
    const week = await readWeek(account, TODAY);
    expect(week.liked.slice(0, 3).map((f) => [f.name, f.why, f.role, f.mark?.verdict ?? null])).toEqual([
      ["Chicken breast, roasted", "starred", "protein", null], ["Shrimp", "often", null, "blocked"], ["Kefir", "often", null, "unknown"]]);
    expect(Object.fromEntries(week.liked.slice(3).map((f) => [f.name, f.mark?.verdict ?? null])))
      .toEqual({ "Chicken breast, roasted": null, "Peanut butter": "blocked", "Tofu, firm": "unknown" });
    expect([week.avoid, week.today]).toEqual([["shrimp"], TODAY]);
    expect(week.pantry).toEqual([{ name: "Rice", grams: null, fresh: true, cooked: false }, { name: "Eggs", grams: 120, fresh: false, cooked: false },
      { name: "Beans", grams: 300, fresh: true, cooked: true }]);
  });
  it("keeps the account's record of each food, the one its mark is about when it has two, and a starred food's own", async () => {
    const pb = food("pb", "Peanut butter", "fat", [25, 20, 50]), tofu = F.tofu, own = (foodRefId: string) => expect.objectContaining({ foodRefId, foodDbId: null });
    const store = holdStore([F.chicken, pb, tofu], { [TODAY]: mine([comp("Chicken breast, roasted"), comp("Halibut")]) }, [F.chicken], [["pb", UNSURE]]);
    writeStoredPrefRefs(TEST_USER, Object.fromEntries([[F.chicken.id, "chicken"], ["pb", "pb-own"]].map(([id, ref]) =>
      [id, { userRefId: ref, ...(id === "pb" ? { catalogRefId: "pb-shop" } : {}), syncedAt: TODAY, status: "eats", note: null }])));
    mocks.eligible.mockImplementation(async () => { const set = new StampedEligibleSet([F.chicken.id], new Map([["pb", UNSURE]]), foodRulesKey(store.settings), foodRulesEpoch());
      set.markedRefs = new Map([["pb", "pb-shop"]]); return set; });
    mocks.favorites.mockResolvedValue([{ kind: "food", name: "Kefir", foodRefId: "kefir-star" }]);
    const week = await readWeek(account, TODAY), of = Object.fromEntries(week.liked.map((f) => [f.name, f.identity]));
    expect(of).toEqual({ Kefir: own("kefir-star"), "Chicken breast, roasted": own("chicken"), "Peanut butter": own("pb-shop"), "Tofu, firm": undefined });
    // The star in My foods is on the own record, which nothing holds against. The list still gets the one that could not be checked.
    mocks.favorites.mockResolvedValue([{ kind: "food", name: "Peanut butter", foodRefId: "pb-own" }]);
    const [star] = (await readWeek(account, TODAY)).liked; expect([star.name, star.why, star.mark?.verdict, star.identity]).toEqual(["Peanut butter", "starred", "unknown", own("pb-shop")]);
    // It is not a favorite any more, so nothing checks it. Its own copy has only a name; the shop's record can hold the ingredients.
    const plain = { ...pb, status: "neutral" as const }; holdStore([F.chicken, plain], { [TODAY]: mine([comp("Peanut butter")]) }, [F.chicken]);
    const loose = await readWeek(account, TODAY); expect([loose.liked[0].mark?.verdict, loose.liked[0].identity, (await loose.parts(1))[0].identity]).toEqual(["unknown", own("pb-shop"), own("pb-shop")]);
    expect((await week.parts(1)).slice(0, 2).map((p) => [p.name, p.identity])).toEqual([["Chicken breast, roasted", own("chicken")], ["Halibut", undefined]]);
  });
  it("stops standing on its verdicts when the rules, the Avoid list or a verdict changed, and when it is too old", async () => {
    const store = holdStore([F.chicken, F.rice]), week = await readWeek(account, TODAY);
    expect([await week.holds(), await week.holds()]).toEqual([true, true]);
    mocks.store.mockReturnValue({ ...store, foods: { ...store.foods, [F.rice.id]: { ...F.rice, status: "avoid" } } }); expect(await week.holds()).toBe(false);
    holdStore([F.chicken, F.rice], {}, [F.chicken], [[F.rice.id, UNSURE]]); expect(await week.holds()).toBe(false);
    holdStore([F.chicken, F.rice]); expect(await week.holds()).toBe(true);
    mocks.eligible.mockRejectedValueOnce(new Error("offline")); await expect(week.holds()).rejects.toThrow("offline");
    noteFoodRulesChanged(); holdStore([F.chicken, F.rice]);
    expect(await week.holds()).toBe(false);
    // The rules moved again and again while it read: nothing is offered. Once is no reason to stop.
    const moving = (times: number) => { let left = times; const { store: s, eligible } = { store: holdStore([F.chicken, F.rice]), eligible: mocks.eligible.getMockImplementation()! }; void s;
      mocks.pantry.mockImplementation(async () => { if (left-- > 0) noteFoodRulesChanged(); return []; }); mocks.eligible.mockImplementation(async () => { const set = await eligible(); await Promise.resolve(); return set; }); };
    moving(1); expect((await (await readWeek(account, TODAY)).parts(3)).length).toBeGreaterThan(0);
    moving(9); await expect(readWeek(account, TODAY).then((w) => w.parts(3))).rejects.toThrow("rules changed just now");
    await expect(week.parts(3)).rejects.toThrow("rules changed just now");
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
  it("marks a starred product that only has the name of a checked food, and not the checked food's own star", async () => {
    // An account that avoids peanut. Its "Granola" was checked. The granola it scanned and starred is another product, with peanut in it.
    const granola = food("gr", "Granola", "carb", [3, 20, 6]), oats = food("oats", "Oatmeal", "carb", [5, 27, 3]), OWN = "11111111-1111-4111-8111-111111111111";
    holdStore([granola, oats]);
    writeStoredPrefRefs(TEST_USER, { gr: { userRefId: OWN, syncedAt: TODAY, status: "eats", note: null }, oats: { userRefId: "oats-own", catalogRefId: "oats-shop", syncedAt: TODAY, status: "eats", note: null } });
    const starred = async (...stars: [string, string][]) => {
      mocks.favorites.mockResolvedValue(stars.map(([name, foodRefId]) => ({ kind: "food", name, foodRefId })));
      const { liked } = await readWeek(account, TODAY), shown = weekFoods({ parts: [], liked, avoid: [], pantry: [], listed: [], people: 1, metric: false });
      return shown.foods.map((f) => [f.name, f.mark?.verdict ?? null, f.ticked, f.identity.foodRefId]);
    };
    const [scanned, ...rest] = await starred(["Granola", PB_REF]);
    expect([scanned, rest]).toEqual([["Granola", "unknown", false, PB_REF], [["Oatmeal", null, true, "oats-own"]]]);
    expect(await starred(["Granola", OWN], ["Oatmeal", "oats-shop"])).toEqual([["Granola", null, true, OWN], ["Oatmeal", null, true, "oats-shop"]]);
    // Another phone made these stars and kept their names. A food of the account has its name here too, a scanned product has none.
    expect(await starred(["Saved food", OWN], ["Saved food", PB_REF])).toEqual([["Granola", null, true, OWN], ["Oatmeal", null, true, "oats-own"]]);
    // The list line keeps the product's own record, and that is what the food rules read.
    const line = { origin: "manual" as const, purchaseConversionStatus: "unknown" as const, name: "Granola", identity: { foodRefId: PB_REF, foodDbId: null, catalogFoodRevisionId: 7, purchaseState: "as_purchased" as const, variantKey: "as_purchased" } };
    expect(shoppingRuleMark(line, ruleCtx({ avoid_allergens: ["peanut"] }, { byIdentity: { [`ref:${PB_REF}`]: ruleFacts({ foodName: "Granola", allergenTags: ["peanut"] }) } }))?.verdict).toBe("blocked");
  });
  it("waits for the phone's own foods, which are empty right after the app starts, and offers nothing when they were not read", async () => {
    const shrimp: Food = { ...food("shrimp", "Shrimp", "protein", [6, 0, 0]), status: "avoid" }; holdStore([]);
    mocks.taste.mockResolvedValue({ status: "ok", items: [{ name: "Shrimp" }], signals: [] });
    mocks.foodsRead.mockImplementation(async () => { holdStore([F.chicken, shrimp], {}, [F.chicken]); return true; });
    const week = await readWeek(account, TODAY); expect([week.avoid, week.liked.map((f) => f.name).includes("Chicken breast, roasted")]).toEqual([["shrimp"], true]);
    mocks.foodsRead.mockResolvedValue(false); await expect(readWeek(account, TODAY)).rejects.toThrow("Your foods could not be read.");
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
    expect([[...new Set(today.map((p) => p.mealKey))], [...week.eaten]]).toEqual([[`${TODAY}:meal-1`, `${TODAY}:meal-2`], [`${TODAY}:meal-3`]]);
    expect(today.map((p) => [p.name, p.unit, p.mark?.verdict ?? null])).toEqual([
      ["Halibut", "oz", "unknown"], ["Eggs, whole, cooked", "oz", null], ["cooked lentils", "g", null], ["cumin", "tsp", null]]);
    const two = await week.parts(2);
    expect([two.slice(0, today.length), new Set(two.map((p) => p.mealKey.slice(0, 10)))]).toEqual([today, new Set([TODAY, TOMORROW])]);
    expect(two.slice(today.length).length).toBeGreaterThan(0);
    const most = await week.parts(99);
    expect(new Set(most.map((p) => p.mealKey.slice(0, 10))).size).toBe(WEEK_DAYS_MAX);
    expect(await week.parts(0)).toEqual(today);
  });
  it("does not count as sure without a food rule check, and a day without targets or checked foods moves no list", async () => {
    const own = [F.chicken, F.rice, F.broccoli, F.oliveOil, F.eggs], store = holdStore(own), week = await readWeek(account, TODAY), parts = await week.parts(2);
    const memory = rememberWeek(parts, 1, TOMORROW), foods = weekFoods({ parts, liked: [], avoid: [], pantry: [], listed: [], people: 1, metric: false }).foods;
    const rows = foods.map((f) => mkLine({ id: f.name, name: f.name, note: listNote(f, false), sources: f.sources }));
    const change = async () => { const now = await readWeek(account, TODAY), its = await now.parts(2); return { sure: now.sure, ...followWeek({ parts: its, avoid: [], pantry: [], metric: false, rows, memory, eaten: now.eaten, people: 1, today: TODAY }) }; };
    expect([week.sure, rows.length > 2, isChanged(await change())]).toEqual([true, true, false]);
    store.settings.activeTargetProfile = null as unknown as Store["settings"]["activeTargetProfile"]; store.settings.targetHistory = [];
    expect(await change().then((now) => [isChanged(now), now.sure])).toEqual([false, false]);
    // One meal of their own on such a day is no reason to think that the others went.
    const day = { [TODAY]: mine([comp("Chicken breast")]) }, alone = holdStore(own, day);
    alone.settings.activeTargetProfile = null as unknown as Store["settings"]["activeTargetProfile"]; alone.settings.targetHistory = [];
    expect((await change()).sure).toBe(false);
    holdStore(own, day); expect((await change()).sure).toBe(true);
    holdStore(own).settings.ruleReviewReady = false; expect((await change()).sure).toBe(false);
    holdStore(own, {}, []); expect((await change()).sure).toBe(false);
  });
  it("gives the stamp of the meals it read, and the same one without planning them", async () => {
    const week = await readWeek(account, TODAY); await week.parts(1);
    expect(week.stamp()).toBe(await stampNow(account, TODAY));
    mocks.recipes.mockResolvedValue([recipe([["cumin", 1, "teaspoon"]])]);
    expect(await stampNow(account, TODAY)).not.toBe(week.stamp());
    mocks.foodsRead.mockResolvedValue(false); await expect(stampNow(account, TODAY)).rejects.toThrow("Your foods could not be read.");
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
