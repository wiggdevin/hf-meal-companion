import { describe, expect, it } from "vitest";
import { AISLES, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import {
  amountText, gramsText, LIKES_MAX, MORE_MAX, usesMetric, weekFoods, weekKey, weekNote,
  type LikedFood, type PlannedPart, type WeekInput,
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

describe("weekFoods: what to buy", () => {
  it("does not tick a food in the kitchen or on the list", () => {
    const got = week({ parts: [part("Eggs, whole, cooked"), part("Oats"), part("Rice")], pantry: ["egg"], listed: ["Rolled oats", "oat"],
      liked: [like("Kale"), like("Tofu"), like("Miso")] });
    expect(Object.fromEntries(got.foods.map((f) => [f.key, [f.inKitchen, f.onList, f.ticked]])))
      .toEqual({ egg: [true, false, false], oat: [false, true, false], rice: [false, false, true] });
    expect(names(week({ parts: [part("Rice")], pantry: ["Kale"], listed: ["Tofu"], liked: [like("Kale"), like("Tofu"), like("Miso")] }).more))
      .toEqual(["Miso"]);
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
