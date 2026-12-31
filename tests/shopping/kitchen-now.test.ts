/** The kitchen as the server reads it: saved rows, ticked lines, and the meals that were eaten. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const rules = vi.hoisted(() => ({ context: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_client: unknown, _user: string, items: MarkableItem[]) => withShoppingRuleMarks(items, rules.context as ShoppingRuleContext) }));
import { boughtFood, eatenFood, kitchenNow, markedKitchen, removeBought } from "@/lib/server/at-home";
import { addTypedStock } from "@/lib/server/kitchen-add";
import { nameIdentity } from "@/lib/shopping/ingredient-identity";
import { withShoppingRuleMarks, type MarkableItem, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { DbRow, QueryState } from "@/tests/server/_helpers";
import { expectHttpError, makeFakeSupabase, repeatUuid } from "@/tests/server/_helpers";
import { ruleCtx } from "./_s3_routes";

const [ME, OTHER, LIST, OLD] = ["a", "b", "c", "d"].map(repeatUuid), NOW = new Date("2026-12-10T20:00:00Z");
const macros = { kcal: 1, protein: 1, carbs: 1, fat: 1 };
const line = (name: string, over: DbRow = {}): DbRow => ({ id: `line ${name}`, user_id: ME, period_id: LIST, name, note: null, need_grams: null, buy_grams: null, checked: true,
  checked_at: "2026-12-08T10:00:00Z", updated_at: "2026-12-08T10:00:00Z", deleted_at: null, identity: null, rev: 2, ...over });
const stock = (name: string, grams: number | null, over: DbRow = {}): DbRow => ({ id: `row ${name}`, user_id: ME, name, identity: nameIdentity(name), confirmed_grams: grams, confirmed_at: "2026-12-07T10:00:00Z", rev: 1, source: "manual", deleted_at: null, ...over });
const period = (over: DbRow = {}): DbRow => ({ id: LIST, user_id: ME, start_date: "2026-12-07", end_date: "2026-12-13", timezone: "UTC", people: 1, meal_people: null, updated_at: "2026-12-07T10:00:00Z", deleted_at: null, ...over });
const meal = (slot: string, components: DbRow[], over: DbRow = {}): DbRow => ({ user_id: ME, local_date: "2026-12-09", item_overrides: { [slot]: { baseMealId: "m", followPlan: true, components: components.map((c) => ({ role: "protein", macros, ...c })) } },
  eaten_slots: { [slot]: { eaten_at: "2026-12-09T18:00:00Z", changed_at: "2026-12-09T18:00:00Z" } }, ...over });
let tables: Record<string, DbRow[]>;
const db = (onQuery?: (s: QueryState) => { data: null; error: { message: string } } | undefined) => makeFakeSupabase(tables, { onQuery });
const kitchen = async (client = db()) => (await kitchenNow(client, ME, NOW)).map((i) => [i.name, i.confirmedGrams, ...(i.bought ? ["bought"] : []), ...(i.unsure ? ["unsure"] : [])]);
beforeEach(() => { tables = { shopping_pantry: [], shopping_lines: [], shopping_periods: [period()], plan_days: [], log_entries: [], user_settings: [{ user_id: ME, time_zone: "America/Chicago" }], recipe_plan_selections: [], food_refs: [] }; });

describe("what a ticked line put in the bag", () => {
  const food = (name: string, note: string | null = null, grams: number | null = null) => { const f = boughtFood({ name, note, grams }); return f && [f.name, f.grams === null ? null : Math.round(f.grams)]; };
  it("reads the line's weight, then the words of its name, then its note", () => {
    expect([food("Chicken breast", "About 1 lb · 2 meals", 900), food("2 lb chicken"), food("Chicken breast", "About 1 lb · 2 meals"), food("Salmon", "About 12 oz · 1 meal")])
      .toEqual([["Chicken breast", 900], ["Chicken", 907], ["Chicken breast", 454], ["Salmon", 340]]);
  });
  it("buys more raw chicken than what is weighed cooked", () => expect(food("Chicken breast", "About 14 oz cooked · 1 meal")?.[1]).toBeGreaterThan(480));
  it("knows the food without its weight when nobody can weigh what it says", () => {
    expect([food("Olive oil", "the green one"), food("Rice"), food("Couscous", "About 2 cups cooked · 1 meal")]).toEqual([["Olive oil", null], ["Rice", null], ["Couscous", null]]);
  });
  it("keeps a name with an amount between its brackets whole", () => expect(food("Tortillas (corn, 12 ct)")?.[0]).toBe("Tortillas (corn, 12 ct)"));
  it("puts no soap in the kitchen", () => expect([food("Dish soap"), food("Paper towels")]).toEqual([null, null]));
});

it("knows what was cooked, and what it weighed in the shop", () => {
  expect([eatenFood("Rice", 100, "").cooked, eatenFood("Chicken breast, roasted", 100, "").cooked, eatenFood("Rice cakes", 100, "").cooked, eatenFood("Apple", 100, "").cooked]).toEqual([true, true, false, false]);
  expect(eatenFood("Chicken breast, roasted", 100, "").share).toBeGreaterThan(1);
  expect(eatenFood("Rice", 100, "").share).toBeLessThan(0.5);
});

describe("the kitchen now", () => {
  it("adds what this account ticked, also when it left the list, and nothing of another account", async () => {
    tables.shopping_pantry = [stock("Eggs", 100), stock("Butter", 50, { deleted_at: "2026-12-01T10:00:00Z" }), stock("Ham", 9, { user_id: OTHER })];
    tables.shopping_lines = [line("Eggs", { buy_grams: 600 }), line("Rice", { buy_grams: 1000, deleted_at: "2026-12-09T10:00:00Z", updated_at: "2026-12-09T10:00:00Z" }),
      line("Kale", { checked: false }), line("Soap"), line("Beef", { user_id: OTHER, buy_grams: 500 })];
    expect(await kitchen()).toEqual([["Eggs", 700], ["Rice", 1000, "bought"]]);
    expect((await kitchenNow(db(), ME, NOW)).every((i) => i.userId === ME)).toBe(true);
  });
  it("takes the time of the last change where a tick has none, and does not guess for a line that was cleared", async () => {
    const before = { checked_at: undefined, buy_grams: 500 };
    tables.shopping_lines = [line("Rice", before), line("Beef", { ...before, deleted_at: "2026-12-09T10:00:00Z", updated_at: "2026-12-09T10:00:00Z" })];
    expect(await kitchen()).toEqual([["Beef", null, "bought", "unsure"], ["Rice", 500, "bought"]]);
  });
  it("is sure of a shop until its list ends, and for a week when the list was over already", async () => {
    tables.shopping_periods = [period({ end_date: "2026-12-09" }), period({ id: OLD, start_date: "2026-11-24", end_date: "2026-11-30" })];
    tables.shopping_lines = [line("Rice", { buy_grams: 500, checked_at: "2026-12-06T10:00:00Z" }), line("Beef", { buy_grams: 500, period_id: OLD }),
      // Bought on the last day: it is not gone the next morning.
      line("Kale", { buy_grams: 200, checked_at: "2026-12-09T22:00:00Z" })];
    expect(await kitchen()).toEqual([["Beef", 500, "bought"], ["Kale", 200, "bought"], ["Rice", null, "bought", "unsure"]]);
  });
  it("takes out what was eaten from the plan, for everybody who eats from this list, and as the shop weighs it", async () => {
    tables.shopping_periods = [period({ people: 2 })];
    tables.shopping_lines = [line("Rice", { buy_grams: 1000 }), line("Apples", { buy_grams: 1000 })];
    tables.plan_days = [meal("meal-1", [{ name: "Apple", qty: 100, unit: "g" }, { name: "Rice", qty: 300, unit: "g" }])];
    const [apples, rice] = await kitchen();
    expect(apples).toEqual(["Apples", 800, "bought"]);
    expect(rice[1]).toBeGreaterThan(700); expect(rice[1]).toBeLessThan(1000);
    tables.plan_days[0].eaten_slots = {};
    expect(await kitchen()).toEqual([["Apples", 1000, "bought"], ["Rice", 1000, "bought"]]);
  });
  it("counts what a line of a plan still had to buy, and nothing when the kitchen had enough", async () => {
    tables.shopping_pantry = [stock("Rice", 700), stock("Oats", 700)];
    tables.shopping_lines = [line("Rice", { need_grams: 1000, confirmed_stock_grams: 700 }), line("Oats", { need_grams: 500, confirmed_stock_grams: 700, buy_grams: 0, note: "About 1 lb" })];
    expect(await kitchen()).toEqual([["Oats", 700], ["Rice", 1000]]);
  });
  it("still knows how many ate together when that list is deleted", async () => {
    tables.shopping_periods = [period({ people: 4, deleted_at: "2026-12-10T10:00:00Z" })]; tables.shopping_pantry = [stock("Apples", 1000)];
    tables.plan_days = [meal("meal-1", [{ name: "Apple", qty: 200, unit: "g" }])];
    expect(await kitchen()).toEqual([["Apples", 200]]);
  });
  it("puts a meal that is ticked off a day late on its own day, before the food that was bought since", async () => {
    tables.shopping_lines = [line("Apples", { buy_grams: 1000, checked_at: "2026-12-10T15:00:00Z" })];
    tables.plan_days = [meal("meal-1", [{ name: "Apple", qty: 200, unit: "g" }], { eaten_slots: { "meal-1": { eaten_at: "2026-12-10T18:00:00Z", changed_at: "2026-12-10T18:00:00Z" } } })];
    expect(await kitchen()).toEqual([["Apples", 1000, "bought"]]);
    tables.plan_days[0].local_date = "2026-12-10";
    expect(await kitchen()).toEqual([["Apples", 800, "bought"]]);
  });
  it("takes out what was logged, once, and what a planned recipe used", async () => {
    tables.shopping_lines = [line("Beef", { buy_grams: 1000 }), line("Onion", { buy_grams: 500 }), line("Tofu", { buy_grams: 500 })];
    tables.food_refs = [{ id: "f", catalog_food_id: null, user_food_id: "u", user_foods: { name: "Tofu" } }];
    tables.log_entries = [{ id: "e", user_id: ME, local_date: "2026-12-09", slot: "meal-1", eaten_at: "2026-12-09T12:00:00Z", deleted_at: null, log_items: [{ food_ref_id: "f", grams: 200 }] },
      { id: "x", user_id: ME, local_date: "2026-12-09", slot: "meal-3", eaten_at: "2026-12-09T12:00:00Z", deleted_at: "2026-12-09T13:00:00Z", log_items: [{ food_ref_id: "f", grams: 200 }] }];
    const recipe = { baseMealId: "recipe:rev-1", title: "Stew", components: [{ name: "Stew", qty: 0.5, unit: "whole", role: "free", macros }] };
    // The meal of the first slot is in the log, so only the log counts for it.
    tables.plan_days = [meal("meal-1", [{ name: "Tofu", qty: 200, unit: "g" }], { eaten_slots: { "meal-1": { eaten_at: "2026-12-09T12:00:00Z", changed_at: "2026-12-09T12:00:00Z" }, "meal-2": { eaten_at: "2026-12-09T18:00:00Z", changed_at: "2026-12-09T18:00:00Z", consumed: recipe } } })];
    tables.recipe_plan_selections = [{ user_id: ME, local_date: "2026-12-09", slot_id: "meal-2", recipe_revision_id: "rev-1", serving_fraction: 0.25,
      ingredient_snapshot: [{ name: "beef, cubed", grams: 80, purchaseGrams: 100, state: "cooked" }, { name: "onion", grams: 50, purchaseGrams: null, state: "raw" }] }];
    expect(await kitchen()).toEqual([["Beef", 800, "bought"], ["Onion", 400, "bought"], ["Tofu", 300, "bought"]]);
  });
  it("falls back to what the person saved, and says so, when a read fails", async () => {
    const say = vi.spyOn(console, "error").mockImplementation(() => {});
    // Of an old amount nobody knows what is left, also now.
    tables.shopping_pantry = [stock("Eggs", 100), stock("Oats", 400, { confirmed_at: "2026-11-01T10:00:00Z" })]; tables.shopping_lines = [line("Eggs", { buy_grams: 600 })];
    for (const table of ["shopping_lines", "shopping_periods", "plan_days", "log_entries"]) {
      say.mockClear();
      expect(await kitchen(db((s) => (s.table === table ? { data: null, error: { message: "down" } } : undefined))), table).toEqual([["Eggs", 100], ["Oats", null]]);
      expect(say).toHaveBeenCalled();
    }
    say.mockRestore();
  });
  it("does not let the page wait for a slow read", async () => {
    const say = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      tables.shopping_pantry = [stock("Eggs", 100)]; tables.shopping_lines = [line("Eggs", { buy_grams: 600 })];
      const real = db(), never = { then: () => undefined } as unknown, slow: unknown = new Proxy({}, { get: (_, key) => (key === "then" ? (never as { then: unknown }).then : () => slow) });
      const read = kitchenNow({ ...real, from: (table: string) => (table === "plan_days" ? slow : real.from(table)) } as typeof real, ME, NOW);
      await vi.advanceTimersByTimeAsync(2_600);
      expect((await read).map((i) => i.confirmedGrams)).toEqual([100]);
    } finally { vi.useRealTimers(); say.mockRestore(); }
  });
});

describe("the marks of the food rules", () => {
  const marks = async () => (await markedKitchen(db(), ME, NOW)).map((i) => [i.name, i.ruleMark?.verdict ?? null]);
  const REF = repeatUuid("f"), record = { foodRefId: REF, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "as_purchased" };
  beforeEach(() => { rules.context = ruleCtx({ avoid_allergens: ["peanut"] }); });
  it("stay with a food from the list: what the recipe called it, and that nobody could check it", async () => {
    const offered = { origin: "manual", purchase_conversion_status: "estimated" };
    tables.shopping_lines = [line("Nut butter", { sources: [{ ingredientName: "Peanut butter" }] }), line("Protein bar", { ...offered, identity: { ...record, foodRefId: null, variantKey: "protein bar" } }), line("Apples")];
    expect(await marks()).toEqual([["Apples", null], ["Nut butter", "blocked"], ["Protein bar", "unknown"]]);
  });
  it("say that nobody could check it when the lists cannot be read, and stay when only the meals cannot", async () => {
    const say = vi.spyOn(console, "error").mockImplementation(() => {});
    tables.shopping_pantry = [stock("Nut butter", 300)]; tables.shopping_lines = [line("Nut butter", { sources: [{ ingredientName: "Peanut butter" }] })];
    const without = async (table: string) => (await markedKitchen(db((s) => (s.table === table ? { data: null, error: { message: "down" } } : undefined)), ME, NOW)).map((i) => i.ruleMark?.verdict);
    expect([await without("plan_days"), await without("shopping_lines")]).toEqual([["blocked"], ["unknown"]]);
    say.mockRestore();
  });
  it("are not taken from another kind of the food", async () => {
    tables.shopping_pantry = [stock("Granola, plain", 300)];
    tables.shopping_lines = [line("Granola", { checked_at: "2026-12-06T10:00:00Z", sources: [{ ingredientName: "Peanut granola" }] })];
    expect(await marks()).toEqual([["Granola, plain", null]]);
  });
  it("are the worst of all that stands in one row", async () => {
    tables.shopping_pantry = [stock("Granola", 300)];
    expect(await marks()).toEqual([["Granola", null]]);
    tables.shopping_lines = [line("Granola", { buy_grams: 300, origin: "manual", identity: record, sources: [{ ingredientName: "Peanut granola" }] }), line("Granola", { id: "two", buy_grams: 300 })];
    expect(await marks()).toEqual([["Granola", "blocked"]]);
    expect(await kitchen()).toEqual([["Granola", 900]]);
  });
});

describe("a food that only a list knows", () => {
  beforeEach(() => { tables.shopping_lines = [line("Rice", { buy_grams: 1000 })]; });
  it("goes out for good, and leaves its tick on the list", async () => {
    await removeBought(db(), ME, "line Rice", repeatUuid("e"));
    expect([tables.shopping_lines[0].checked, tables.shopping_pantry]).toEqual([true, [expect.objectContaining({ user_id: ME, name: "Rice", confirmed_grams: 0, deleted_at: expect.any(String) })]]);
    // It was taken out on the day of the test's clock, not of this test.
    tables.shopping_pantry[0].deleted_at = "2026-12-10T12:00:00Z";
    expect(await kitchen()).toEqual([]);
    await expectHttpError(removeBought(db(), OTHER, "line Rice", repeatUuid("e")), 404);
  });
  it("gets a row of its own when they type about it, and what they said counts from there", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    try {
      const { written, failed } = await addTypedStock(db((s) => {
        if (s.op === "insert") Object.assign(s.payload as DbRow, { id: "new", confirmed_at: "2026-12-10T19:00:00Z", rev: 1, deleted_at: null });
        return undefined;
      }), ME, ["500 g rice"], repeatUuid("e"));
      expect([failed, written.map((i) => [i.id, i.name, i.confirmedGrams])]).toEqual([[], [["new", "Rice", 500]]]);
    } finally { vi.useRealTimers(); }
    expect(await kitchen()).toEqual([["Rice", 500]]);
  });
});
