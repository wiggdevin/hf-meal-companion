import { describe, expect, it } from "vitest";
import { AISLES, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import {
  amountText, gramsText, LIKES_MAX, MORE_MAX, noteOf, usesMetric, weekFoods, weekKey, weekNote,
  type HomeStock, type LikedFood, type PlannedPart, type WeekInput,
} from "@/lib/shopping/week/foods";
import type { RuleMark } from "@/lib/types";

const BLOCKED: RuleMark = { verdict: "blocked", reason: "Your rules exclude it." };
const UNKNOWN: RuleMark = { verdict: "unknown", reason: "Not checked yet." };
const part = (name: string, over: Partial<PlannedPart> = {}): PlannedPart =>
  ({ mealKey: "2026-12-07:meal-1", name, qty: 4, unit: "oz", role: null, mark: null, ...over });
const like = (name: string, over: Partial<LikedFood> = {}): LikedFood =>
  ({ name, why: "favorite", role: null, mark: null, ...over });
const week = (over: Partial<WeekInput>) => weekFoods({
  parts: [], liked: [], avoid: [], pantry: [], listed: [], people: 1, metric: false, ...over,
});
const home = (name: string, over: Partial<HomeStock> = {}): HomeStock => ({ name, grams: null, fresh: true, cooked: false, ...over });
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

describe("weekKey", () => {
  it.each([
    [["Chicken breast, roasted", "cooked chicken breast", "Chicken breasts", " CHICKEN  breast, raw "]],
    [["Eggs, whole, cooked", "Egg", "hard-boiled eggs"]],
    [["Black beans, cooked", "black bean"]],
    [["Crème fraîche", "creme fraiche"]],
  ])("gives one key to %j", (spellings) => {
    expect(new Set(spellings.map(weekKey)).size).toBe(1);
  });
  it("gives one key to plurals in -oes and -ies", () => {
    expect(["Sweet potatoes", "Tomatoes", "Blueberries"].map(weekKey)).toEqual(["Sweet potato, baked", "Tomato", "Blueberry"].map(weekKey));
  });
  it("keeps different foods apart", () => {
    const foods = ["Milk, whole", "Milk, oat", "Milk", "Egg", "Egg white", "Baked beans", "Beans", "Potato", "Sweet potato", "White rice", "Brown rice", "Butter", "Peanut butter", "Asparagus"];
    expect(new Set(foods.map(weekKey)).size).toBe(foods.length);
  });
});

describe("amounts", () => {
  it("adds up meals, people, ounces and grams, and rounds up to what a shop sells", () => {
    const chicken = [part("Chicken breast, roasted", { qty: 8 }), part("Chicken breast, roasted", { qty: 226.8, unit: "g", mealKey: "b" })];
    expect([amountText(chicken, 1, false), amountText(chicken, 3, false), amountText(chicken, 1, true), amountText(chicken, 3, true)])
      .toEqual(["About 1 lb cooked", "About 3 lb cooked", "About 460 g cooked", "About 1.4 kg cooked"]);
    const text = (qty: number, unit: string, people = 1, metric = false) => amountText([part("Food", { qty, unit })], people, metric);
    expect([text(1, "whole", 3), text(0.5, "whole"), text(1, "can"), text(0.6, "can", 2), text(0.7, "cup", 2), text(1, "tbsp"),
      text(250, "ml"), text(250, "ml", 1, true), text(500, "ml", 3)])
      .toEqual(["About 3", "About 1", "About 1 can", "About 2 cans", "About 1.5 cups", "About 1 tbsp", "About 9 fl oz", "About 250 ml", "About 1.5 L"]);
    expect(amountText([part("Milk", { qty: 1, unit: "cup" }), part("Milk", { qty: 2, unit: "whole" })], 1, false)).toBe("About 1 cup + 2");
    for (const [qty, unit] of [[0, "oz"], [-1, "oz"], [Number.NaN, "oz"], [2, ""]] as const) expect(text(qty, unit)).toBeNull();
    expect([gramsText(1000, true), gramsText(500, false)]).toEqual(["1 kg", "1.2 lb"]);
  });
  it("says cooked when the plan weighs the food after cooking, and only then", () => {
    for (const name of ["Rice, white, cooked", "cooked rice", "Broccoli, steamed", "Beef liver, pan-fried", "roasted chicken breast"]) {
      expect(amountText([part(name)], 1, false), name).toBe("About 4 oz cooked");
    }
    expect([amountText([part("Rolled oats, dry")], 1, false), amountText([part("Egg, hard-boiled", { qty: 2, unit: "whole" })], 1, false)])
      .toEqual(["About 4 oz", "About 2"]);
  });
  it.each(["Onion, sautéed", "Squid, fried", "Fried chicken breast"])("says cooked for %s too", (name) => {
    expect(amountText([part(name)], 1, false)).toBe("About 4 oz cooked");
  });
  it("never adds a raw amount to a cooked one", () => {
    const mixed = [part("Chicken breast, roasted", { qty: 20 }), part("Chicken breast", { qty: 8 }), part("cooked chicken breast", { qty: 4 })];
    expect([amountText(mixed, 1, false), amountText(mixed, 2, true)]).toEqual(["About 1.5 lb cooked + 8 oz", "About 1.4 kg cooked + 460 g"]);
    expect(amountText([part("Rice", { cooked: true }), part("Rice")], 1, false)).toBe("About 4 oz cooked + 4 oz");
    expect(amountText([part("Eggs", { qty: 2, unit: "whole", cooked: true }), part("Eggs", { qty: 1, unit: "whole" })], 1, false)).toBe("About 3");
  });
  it("counts each meal once and writes the same words on the line", () => {
    const [rice] = week({ people: 2, parts: [part("Rice, white, cooked"), part("cooked rice, white"), part("Rice, white, cooked", { mealKey: "b" })] }).foods;
    expect([rice.meals, weekNote(rice)]).toEqual([2, "About 1.5 lb cooked · 2 meals"]);
    expect([weekNote({ amount: "About 3", meals: 1 }), weekNote({ amount: null, meals: 0 })]).toEqual(["About 3 · 1 meal", null]);
  });
  it("reads weights the way the country does", () => {
    expect([usesMetric({ countryCode: "US", weightUnit: "kg" }), usesMetric({ countryCode: "GB", weightUnit: "lb" }),
      usesMetric({ countryCode: null, weightUnit: "kg" }), usesMetric({ countryCode: null })]).toEqual([false, true, true, false]);
  });
});

it("never says that a little is nothing", () =>
  expect([amountText([{ name: "salt", qty: 0.2, unit: "g" }], 1, false), amountText([{ name: "salt", qty: 0.1, unit: "g" }], 1, true), amountText([{ name: "oil", qty: 0.001, unit: "tsp" }], 1, false)])
    .toEqual(["About 1 oz", "About 10 g", "About 0.5 tsp"]));

describe("the meals that a row is for", () => {
  const of = (localDate: string, slotId: string, ingredientSeq = 1) => ({ localDate, slotId, recipeId: null, recipeRevisionId: null, ingredientSeq });
  const at = (slotId: string, name: string, qty: number, unit: string, over: Partial<PlannedPart> = {}) => part(name, { mealKey: `2026-12-07:${slotId}`, of: of("2026-12-07", slotId), qty, unit, ...over });
  it("keeps the exact amount of each meal, for everybody who eats, and gives the row's own note back", () => {
    const parts = [at("meal-1", "rice, cooked", 100, "g"), at("meal-2", "rice, cooked", 3.3, "oz"), at("meal-2", "rice, cooked", 0.3, "cup", { of: of("2026-12-07", "meal-2", 2) })];
    for (const [people, metric] of [[1, false], [3, true]] as const) {
      const [rice] = week({ parts, people, metric }).foods;
      expect(rice.sources.map((s) => [s.slotId, s.amount])).toEqual([["meal-1", { qty: 100 * people, unit: "g", cooked: true }], ["meal-2", { qty: 3.3 * people, unit: "oz", cooked: true }], ["meal-2", { qty: 0.3 * people, unit: "cup", cooked: true }]]);
      expect([noteOf(rice.sources, metric), rice.meals]).toEqual([weekNote(rice), 2]);
    }
  });
  it("says nothing of its meals when one of them is not known, or does not say how much", () => {
    expect(week({ parts: [at("meal-1", "rice", 4, "oz"), part("rice")] }).foods[0].sources).toEqual([]);
    const [salt] = week({ parts: [at("meal-1", "salt", 4, "g"), at("meal-2", "salt", 0, "g")] }).foods;
    expect([salt.sources.map((s) => s.amount), noteOf(salt.sources, false), noteOf([], false)]).toEqual([[{ qty: 4, unit: "g" }, undefined], null, null]);
  });
});

describe("weekFoods: food rules", () => {
  it("never shows a food on Avoid, in the plan or in the likes, by any spelling", () => {
    const got = week({
      avoid: ["Peanut butter, creamy", "Shrimp", "Mushrooms"],
      parts: [part("Peanut butter"), part("cooked shrimp"), part("Shrimps, grilled"), part("Oats")],
      liked: [like("Mushroom, raw", { why: "starred" }), like("PEANUT  BUTTER"), like("Kale", { why: "often" })],
    });
    expect([names(got.foods), names(got.more), got.leftOut]).toEqual([["Oats"], ["Kale"], 3]);
    const likesOnly = week({ avoid: ["Tofu, firm"], liked: [like("Tofu"), like("Tofu, firm", { why: "starter" })] });
    expect([likesOnly.foods, likesOnly.more, likesOnly.from]).toEqual([[], [], "none"]);
  });
  it("reads Avoid in one number as Avoid in the other, for potatoes and berries too", () => {
    const got = week({ avoid: ["Potatoes", "Strawberry"], parts: [part("Potato, baked"), part("Rice")], liked: [like("Strawberries")] });
    expect([names(got.foods), names(got.more), got.leftOut]).toEqual([["Rice"], [], 2]);
  });
  it("leaves a blocked food out and counts it once", () => {
    const got = week({
      parts: [part("Bread, whole wheat"), part("Bread, whole wheat", { mealKey: "b", mark: BLOCKED }), part("Rice")],
      liked: [like("Breads"), like("Cheese", { mark: BLOCKED })],
    });
    expect([names(got.foods), names(got.more), got.leftOut]).toEqual([["Rice"], [], 2]);
  });
  it("reads Avoid as the whole family, and a rule as the one food it names", () => {
    const avoided = week({ avoid: ["Milk, whole"], parts: [part("Milk, oat"), part("Rice")] });
    expect([names(avoided.foods), avoided.leftOut]).toEqual([["Rice"], 1]);
    const ruled = week({ parts: [part("Milk, whole", { mark: BLOCKED }), part("Milk, oat"), part("Rice")] });
    expect([names(ruled.foods).sort(), ruled.leftOut]).toEqual([["Milk, oat", "Rice"], 1]);
  });
  it("buys nothing for a blocked recipe, but keeps what another meal needs or the person likes", () => {
    const got = week({ parts: [part("Tahini", { dropped: true, mark: BLOCKED }), part("Rice", { dropped: true, mark: BLOCKED }),
      part("Kale", { dropped: true, mark: BLOCKED }), part("Rice", { mealKey: "b" })], liked: [like("Kale")] });
    expect([names(got.foods), names(got.more), got.leftOut, got.foods[0].meals]).toEqual([["Rice"], ["Kale"], 1, 1]);
  });
  it("shows a food it could not check with its mark, and never ticks it", () => {
    const got = week({ parts: [part("Tahini"), part("Tahini", { mealKey: "b", mark: UNKNOWN }), part("Rice")], liked: [like("Miso", { mark: UNKNOWN })] });
    expect(got.foods.map((f) => [f.name, f.mark, f.ticked])).toEqual(expect.arrayContaining([["Tahini", UNKNOWN, false], ["Rice", null, true]]));
    expect(got.more.map((f) => [f.name, f.mark, f.ticked])).toEqual([["Miso", UNKNOWN, false]]);
    expect(week({ liked: [like("Miso", { mark: UNKNOWN })] }).foods[0]).toMatchObject({ mark: UNKNOWN, ticked: false });
  });
});

describe("weekFoods: the record a line keeps", () => {
  const ref = (foodRefId: string) => ({ foodRefId, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased" as const, variantKey: "as_purchased" });
  const nameOnly = (variantKey: string) => ({ ...ref("x"), foodRefId: null, variantKey }), key = (id: { foodRefId: string | null; foodDbId?: string | null; variantKey: string }) => id.foodRefId ?? id.foodDbId ?? id.variantKey;
  it("is the food's own, and for a marked food the one its mark came from", () => {
    const got = week({
      parts: [part("Tahini", { identity: ref("fine") }), part("tahini", { identity: ref("unsure"), mark: UNKNOWN }), part("Rice"), part("Rice", { identity: ref("rice") }), part("Oats")],
      liked: [like("Miso", { identity: ref("miso"), mark: UNKNOWN }), like("Kale", { identity: { ...ref("x"), foodRefId: null, foodDbId: "kale-raw" } })],
    });
    expect(Object.fromEntries([...got.foods, ...got.more].map((f) => [f.name, key(f.identity)])))
      .toEqual({ Tahini: "unsure", Rice: "rice", Oats: "offered:oats", Miso: "miso", Kale: "kale-raw" });
  });
  it("is only a name for a food that has a mark and no record, so the list goes on saying that it was not checked", () => {
    const got = week({ parts: [part("Tahini", { mark: UNKNOWN }), part("tahini", { identity: ref("fine") })],
      liked: [like("Miso", { mark: UNKNOWN, identity: { ...ref("x"), foodRefId: null, foodDbId: "miso" } })] });
    expect(Object.fromEntries([...got.foods, ...got.more].map((f) => [f.name, f.identity]))).toEqual({ Tahini: nameOnly("tahini"), Miso: nameOnly("miso") });
  });
});

describe("weekFoods: what to buy", () => {
  it("does not tick a food in the kitchen or on the list", () => {
    const got = week({ parts: [part("Eggs, whole, cooked"), part("Oats"), part("Rice")], pantry: [home("egg")], listed: ["Rolled oats", "oat"],
      liked: [like("Kale"), like("Tofu"), like("Miso")] });
    expect(Object.fromEntries(got.foods.map((f) => [f.key, [f.inKitchen, f.onList, f.ticked]])))
      .toEqual({ egg: [true, false, false], oat: [false, true, false], rice: [false, false, true] });
    expect(names(week({ parts: [part("Rice")], pantry: [home("Kale")], listed: ["Tofu"], liked: [like("Kale"), like("Tofu"), like("Miso")] }).more))
      .toEqual(["Miso"]);
  });
  it("counts the kitchen only when it is known to be enough, and says when it is not", () => {
    const got = (stock: Partial<HomeStock>, over: Partial<PlannedPart> = {}, people = 1, metric = true) => {
      const [food] = week({ parts: [part("Chicken breast", { grams: 500, ...over })], pantry: [home("Chicken breast", stock)], people, metric }).foods;
      return [food.ticked, food.kitchen];
    };
    expect(got({ grams: 500 })).toEqual([false, "In your kitchen"]);
    expect(got({ grams: 500 }, {}, 2)).toEqual([true, "You have 500 g"]);
    expect(got({ grams: 60 })).toEqual([true, "You have 60 g"]);
    expect(got({ grams: 5000, fresh: false })).toEqual([true, "Check your kitchen"]);
    // Nobody said how much is there, or nobody knows what the meals weigh: the person is asked to look.
    expect(got({ grams: null })).toEqual([false, "In your kitchen, check how much"]);
    expect(got({ grams: 200 }, { grams: undefined }, 1, false)).toEqual([false, "You have 8 oz, check if it is enough"]);
    // Raw at home, cooked in the plan: 400 g of raw rice may be enough for 900 g of cooked rice, 100 g of raw chicken never is.
    expect(got({ grams: 400 }, { grams: 900, cooked: true })).toEqual([false, "You have 400 g, check if it is enough"]);
    expect(got({ grams: 900 }, { grams: 900, cooked: true })).toEqual([false, "You have 900 g, check if it is enough"]);
    expect(got({ grams: 100 }, { grams: 900, cooked: true })).toEqual([true, "You have 100 g"]);
    expect(got({ grams: 900, cooked: true }, { grams: 900, cooked: true })).toEqual([false, "In your kitchen"]);
  });
  it("adds up what is fresh at home, and offers no liked food that is there", () => {
    const rice = (pantry: HomeStock[]) => { const [f] = week({ metric: true, parts: [part("Rice", { grams: 500 })], pantry }).foods; return [f.ticked, f.kitchen]; };
    expect(rice([home("Rice", { grams: 300 }), home("rice", { grams: 200 })])).toEqual([false, "In your kitchen"]);
    expect(rice([home("Rice", { grams: 300 }), home("Rice", { grams: 900, fresh: false })])).toEqual([true, "You have 300 g"]);
    expect(rice([home("Rice", { grams: 100 }), home("Rice")])).toEqual([false, "In your kitchen, check how much"]);
    const liked = week({ parts: [part("Rice")], pantry: [home("Kale", { grams: 10 }), home("Miso", { fresh: false })], liked: [like("Kale"), like("Miso")] });
    expect(liked.more.map((f) => [f.name, f.kitchen])).toEqual([["Miso", "Check your kitchen"]]);
  });
  it("uses likes only without a plan, and starters only when there is nothing else", () => {
    const liked = [like("Kale", { why: "starred" }), like("Banana", { why: "starter" }), like("Rice", { why: "often" })];
    const planned = week({ parts: [part("Rice")], liked });
    expect([planned.from, names(planned.foods), planned.more.map((f) => [f.name, f.ticked])]).toEqual(["plan", ["Rice"], [["Kale", false]]]);
    const likes = week({ liked });
    expect([likes.from, names(likes.foods).sort(), likes.foods.every((f) => f.ticked && f.amount === null)]).toEqual(["likes", ["Kale", "Rice"], true]);
    const starters = week({ liked: [liked[1]] });
    expect([starters.from, names(starters.foods), week({}).from]).toEqual(["starters", ["Banana"], "none"]);
  });
  it("keeps the likes short: a week to cook with, then a few more to add", () => {
    const got = week({ liked: Array.from({ length: 40 }, (_, i) => like(`Food number ${i}`)) });
    expect([got.foods.length, got.more.length, got.more.some((f) => f.ticked)]).toEqual([LIKES_MAX, MORE_MAX, false]);
    expect(new Set([...got.foods, ...got.more].map((f) => f.key)).size).toBe(LIKES_MAX + MORE_MAX);
  });
  it("never lists tap water", () => {
    const got = week({ parts: [part("Water", { unit: "ml" }), part("cold water"), part("Coconut water")], liked: [like("tap water")] });
    expect([names(got.foods), got.more, got.leftOut]).toEqual([["Coconut water"], [], 0]);
  });
  it("goes in shop order and follows the person's own aisles", () => {
    const parts = ["Olive oil", "Whole milk", "Salmon, wild sockeye, cooked", "Banana", "White bread"].map((n) => part(n));
    const foods = week({ parts }).foods, ranks = foods.map((f) => aisleRank(f.aisle));
    expect([names(foods)[0], ranks]).toEqual(["Banana", [...ranks].sort((a, b) => a - b)]);
    const last = AISLES.at(-1)!.id, overrides = new Map<string, Aisle>([[normalizedNameKey("Banana"), last]]);
    expect(week({ parts, overrides }).foods.at(-1)).toMatchObject({ name: "Banana", aisle: last });
  });
});
