// A new account's default foods over many dates: days that differ, and plates a person would put together.
import { describe, expect, it } from "vitest";
import type { Food } from "@/lib/foods";
import { STARTERS, starterChoices, starterFood } from "@/lib/foods/starter";
import { cuisineRanking } from "@/lib/meals/cuisine";
import { planDay } from "@/lib/meals/day";
import { proteinKind } from "@/lib/meals/parts";
import { rankPlates, turn, type Plate } from "@/lib/meals/plate";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { appeal } from "@/lib/meals/templates";
import { datesFrom, makeFood, makeSlots } from "./_helpers";

const TARGET = { kcal: 550, protein: 37.5, carbs: 60, fat: 17.5 };
const SLOTS = makeSlots(["08:00", "11:30", "15:00", "18:30"], TARGET);
const DATES = datesFrom("2027-01-01", 56);
const starters = (ids?: readonly string[]) => STARTERS.filter((s) => (ids ? ids.includes(s.id) : s.default)).map((s) => starterFood(s.id, "eats"));
const plan = (foods: readonly Food[], evidence?: MealEvidence) =>
  DATES.map((date) => planDay(date, SLOTS, foods, undefined, evidence).plates.map((p) => p.plate));
const names = (p: Plate) => p.rows.map((r) => r.food.name);
const veg = (p: Plate) => p.rows.filter((r) => r.part === "veg").map((r) => r.food.name);
const holds = (p: Plate, test: RegExp) => names(p).some((n) => test.test(n));
const rows = (...foods: [string, Parameters<typeof appeal>[1][number]["part"]][]) => foods.map(([name, part]) => ({ food: { name }, part }));

describe("a day of plates from a new account's foods", () => {
  const days = plan(starters()), meals = days.flat();

  it("fills every meal and keeps the day on its calories and protein", () => {
    for (const day of days) {
      const sum = (key: "kcal" | "protein") => day.reduce((s, p) => s + p.macros[key], 0);
      expect([day.length, Math.abs(sum("kcal") - 2200) <= 110, sum("protein") >= 142.5]).toEqual([4, true, true]);
    }
  });

  it("does not repeat a vegetable or a kind of protein within a day while there are others", () => {
    const twice = (list: string[]) => new Set(list).size < list.length;
    expect(days.filter((day) => twice(day.flatMap(veg))).length).toBeLessThanOrEqual(2);
    expect(days.filter((day) => twice(day.map((p) => p.anchorKey!))).length).toBe(0);
    expect(days.filter((day) => twice(day.map((p) => proteinKind(p.anchor!)))).length).toBeLessThanOrEqual(14);
  });

  it("makes far more different meals than days, and no meal takes over", () => {
    const count = new Map<string, number>();
    for (const p of meals) count.set(p.key, (count.get(p.key) ?? 0) + 1);
    expect(count.size).toBeGreaterThan(80);
    expect(days.filter((day, i) => i > 0 && day.some((p) => days[i - 1].some((q) => q.key === p.key))).length).toBe(0);
    expect(Math.max(...count.values())).toBeLessThanOrEqual(meals.length / 8);
  });

  it("puts no cooking oil on a sweet plate, no peanut butter on rice, and gives protein powder its porridge", () => {
    expect(meals.filter((p) => holds(p, /\boil\b/i) && holds(p, /yogurt|whey|oatmeal|banana|blueberries/i))).toEqual([]);
    expect(meals.filter((p) => holds(p, /peanut butter/i) && !holds(p, /oatmeal|banana|yogurt|whey|bread/i))).toEqual([]);
    expect(meals.filter((p) => holds(p, /whey/i) && !holds(p, /oatmeal/i)).length).toBeLessThan(meals.length * 0.03);
  });

  it("puts some fat on a meal when there is one that suits it", () => {
    const dry = (list: readonly Plate[]) => list.filter((p) => p.macros.fat < TARGET.fat * 0.45).length;
    expect(dry(plan(STARTERS.map((s) => starterFood(s.id, "eats"))).flat())).toBe(0);
  });

  it("leads a meat eater's meals with tofu or tempeh now and then, not every fourth meal", () => {
    const soy = (list: readonly Plate[]) => list.filter((p) => proteinKind(p.anchor!) === "tofu").length / list.length;
    expect(soy(meals)).toBeGreaterThan(0);
    expect(soy(meals)).toBeLessThan(0.12);
    const noMeat = plan(starters().filter((f) => !/chicken|turkey/i.test(f.name))).flat();
    expect(soy(noMeat)).toBeGreaterThan(soy(meals));
    const evidence: MealEvidence = { accountId: "acct-soy", computedAt: "2027-01-01T00:00:00.000Z", history: { "tofu, firm": { lunch: 1, dinner: 1 } } };
    expect(soy(plan(starters(), evidence).flat())).toBeGreaterThan(soy(meals));
    const untimed = (own?: MealEvidence) => DATES.flatMap((date) => planDay(date, SLOTS.slice(0, 2).map(({ id, target }) => ({ id, target })), starters(), undefined, own).plates.map((p) => p.plate));
    expect(soy(untimed(evidence))).toBeGreaterThan(soy(untimed()));
    const named = (cuisine: string) => DATES.flatMap((date) => planDay(date, SLOTS, starters(), undefined, undefined, undefined, undefined, undefined, cuisineRanking([cuisine])).plates.map((p) => p.plate));
    expect(soy(named("chinese"))).toBeGreaterThan(2 * soy(meals));
  });
});

describe("the foods a new account starts with", () => {
  const ids = STARTERS.filter((s) => s.default).map((s) => s.id);
  it("are ones most kitchens have, with three vegetables for the savoury meals", () => {
    expect(ids).toEqual(expect.arrayContaining(["spinach-cooked", "broccoli-cooked", "green-beans-cooked", "ground-beef-90-10-cooked", "cod-cooked", "whole-wheat-bread", "corn-tortilla"]));
    expect(ids).not.toContain("whey-protein-powder");
  });

  // The list an account gets: the defaults that its food rules allow. With these foods a vegan day of this size
  // comes to at least 130 g of protein, not always to the 142.5 g that is within 5 % of the target. Without eggs the
  // morning has two savoury plates to take turns: spinach is the one starter vegetable that the pair table has with tofu then.
  it.each([
    ["omnivore", [], [], 110, 142.5], ["pescatarian", ["pescatarian"], [], 60, 142.5], ["vegetarian", ["vegetarian"], [], 40, 142.5], ["vegan", ["vegan"], [], 40, 130],
    ["no gluten", [], ["gluten"], 65, 142.5], ["no dairy", [], ["dairy"], 75, 142.5], ["no egg", [], ["egg"], 70, 142.5], ["no soy", [], ["soy"], 75, 142.5], ["no nuts", [], ["peanut", "tree-nut"], 75, 142.5],
  ] as const)("give an account (%s) meals that differ, on target", (_who, flags, avoid, atLeast, protein) => {
    const rules = { conditions: [], notes: null, avoid_allergens: [...avoid], avoid_food_ref_ids: [], banned_categories: [] };
    const choices = starterChoices(flags, rules).filter((s) => s.default);
    const days = plan(choices.map((s) => starterFood(s.id, "eats")));
    expect(days.filter((day) => day.length < 4 || day.reduce((sum, p) => sum + p.macros.protein, 0) < protein)).toEqual([]);
    expect(new Set(days.flat().map((p) => p.key)).size).toBeGreaterThan(atLeast);
    // Before spinach was among them, two meals a day at most could have a vegetable of their own.
    expect(days.filter((day) => new Set(day.flatMap(veg)).size >= 3).length).toBeGreaterThan(days.length / 3);
    const breakfasts = days.map((day) => day[0].key);
    expect(Math.max(...breakfasts.map((key) => breakfasts.filter((k) => k === key).length))).toBeLessThanOrEqual(DATES.length / 2);
  });
});

describe("what a person does eat", () => {
  it("still brings lentils to breakfast for a person who has them then", () => {
    const pool = [...starters(["lentils-cooked", "egg-whole-large", "greek-yogurt-plain-nonfat", "spinach-cooked", "banana", "almonds"]),
      makeFood("roti", "Chapati (roti)", "carb", { protein: 0.1, carbs: 0.46, fat: 0.07 }), makeFood("ghee", "Ghee", "fat", { protein: 0, carbs: 0, fat: 1 })];
    const lead = (own?: MealEvidence) => DATES.filter((date) => planDay(date, makeSlots(["08:00"], TARGET), pool, undefined, own).plates[0].plate.anchorKey === "lentils, cooked").length;
    expect(lead({ accountId: "acct-dal", computedAt: "2027-01-01T00:00:00.000Z", history: { "lentils, cooked": { breakfast: 1 } } })).toBeGreaterThan(DATES.length / 8);
    expect(lead()).toBe(0);
  });
});

describe("few foods", () => {
  it("does not serve one day for ever while a short list has two of each side", () => {
    const pool = starters(["chicken-breast-roasted", "salmon-wild-sockeye-cooked", "white-rice-cooked", "brown-rice-cooked", "broccoli-cooked", "green-beans-cooked", "olive-oil"]);
    const days = DATES.map((date) => planDay(date, makeSlots(["12:30", "19:00"], TARGET), pool).plates.map((p) => p.plate.key).join());
    expect(days.filter((day, i) => day === days[i - 1])).toEqual([]);
  });

  it("still gets every meal from a plate that nobody would choose first", () => {
    const only = starters(["whey-protein-powder", "blueberries", "almonds"]);
    expect(rankPlates({ date: DATES[0], slot: "meal-3", occasion: "snack", target: TARGET, foods: only }).plates.length).toBeGreaterThan(0);
    const oily = [makeFood("egg", "Egg white", "protein", { protein: 0.11, carbs: 0.01, fat: 0 }),
      makeFood("rice", "White rice, cooked", "carb", { protein: 0.027, carbs: 0.28, fat: 0.003 }),
      makeFood("pb", "Peanut butter", "fat", { protein: 0.22, carbs: 0.22, fat: 0.5 })];
    expect(planDay(DATES[0], SLOTS, oily).plates.length).toBe(4);
  });

  it("changes the side and never drops it", () => {
    const pool = starters(["chicken-breast-roasted", "salmon-wild-sockeye-cooked", "white-rice-cooked", "broccoli-cooked", "olive-oil", "egg-whole-large", "oatmeal-cooked"]);
    for (const day of plan(pool)) for (const p of day) if (p.template === "main") expect(p.rows.map((r) => r.part)).toContain("veg");
  });
});

describe("whose turn it is", () => {
  it("starts at each of n foods once before it starts at one twice, and never at one two days running", () => {
    for (let n = 1; n <= 24; n += 1) for (const from of [-n, 0, 20_000 * n]) {
      expect(new Set(Array.from({ length: n }, (_, i) => turn(from + i, n))).size).toBe(n);
      if (n > 1) for (let i = 0; i < 3 * n; i += 1) expect(turn(from + i, n)).not.toBe(turn(from + i + 1, n));
    }
  });

  it("lowers a plate whose foods fight each other and leaves a good one alone", () => {
    const good = [appeal("main", rows(["Chicken breast", "anchor"], ["White rice", "starch"], ["Broccoli", "veg"], ["Olive oil", "fat"])),
      appeal("breakfast", rows(["Greek yogurt", "anchor"], ["Oatmeal, cooked", "starch"], ["Blueberries", "fruit"], ["Almonds", "fat"])),
      appeal("breakfast", rows(["Whey protein powder", "anchor"], ["Oatmeal, cooked", "starch"], ["Banana", "fruit"], ["Peanut butter", "fat"])),
      appeal("breakfast", rows(["Egg, whole, large", "anchor"], ["Whole wheat bread", "starch"], ["Spinach, cooked", "veg"], ["Avocado", "fat"])),
      appeal("snack", rows(["Apple, with skin", "fruit"], ["Peanut butter", "fat"])),
      appeal("snack", rows(["Whey protein powder", "anchor"], ["Banana", "fruit"], ["Peanut butter", "fat"])),
      appeal("main", rows(["Chicken thigh", "anchor"], ["White rice", "starch"], ["Bok choy", "veg"], ["Peanut oil", "fat"])),
      appeal("main", rows(["Tofu, firm", "anchor"], ["White rice", "starch"], ["Edamame, cooked", "veg"], ["Peanuts", "fat"])),
      appeal("main", rows(["Lentils, cooked", "anchor"], ["Chickpea pasta", "starch"], ["Spinach", "veg"], ["Olive oil", "fat"])),
      appeal("main", rows(["Cottage cheese", "anchor"], ["Potato, baked", "starch"], ["Green beans", "veg"], ["Olive oil", "fat"])),
      appeal("breakfast", rows(["Egg, whole, large", "anchor"], ["Rice porridge, cooked", "starch"], ["Bok choy", "veg"], ["Sesame oil", "fat"])),
      appeal("breakfast", rows(["Egg, whole, large", "anchor"], ["Oat bread, toasted", "starch"], ["Spinach", "veg"], ["Avocado", "fat"])),
      appeal("breakfast", rows(["Greek yogurt", "anchor"], ["Pita", "starch"], ["Cucumber", "veg"], ["Olive oil", "fat"])),
      appeal("breakfast", rows(["Paneer (Indian cottage cheese)", "anchor"], ["Paratha", "starch"], ["Ghee", "fat"], ["Tomato", "veg"])),
      appeal("breakfast", rows(["Lentils, cooked", "anchor"], ["Roti", "starch"], ["Spinach", "veg"], ["Ghee", "fat"]), true)];
    expect(good).toEqual(good.map(() => 1));
    const bad = [appeal("breakfast", rows(["Egg, whole, large", "anchor"], ["Blueberries", "fruit"], ["Olive oil", "fat"])),
      appeal("main", rows(["Tempeh", "anchor"], ["Brown rice, cooked", "starch"], ["Broccoli", "veg"], ["Peanut butter", "fat"])),
      appeal("snack", rows(["Whey protein powder", "anchor"], ["Blueberries", "fruit"], ["Almonds", "fat"])),
      appeal("snack", rows(["Chicken breast", "anchor"], ["Avocado oil", "fat"])),
      appeal("main", rows(["Egg white", "anchor"], ["White rice", "starch"], ["Broccoli", "veg"])),
      appeal("breakfast", rows(["Greek yogurt", "anchor"], ["Oatmeal, cooked", "starch"], ["Blueberries", "fruit"], ["Avocado", "fat"])),
      appeal("snack", rows(["Edamame, cooked", "anchor"], ["Blueberries", "fruit"])),
      appeal("snack", rows(["Edamame, cooked", "anchor"], ["Lentils, cooked", "starch"])),
      appeal("main", rows(["Greek yogurt", "anchor"], ["Brown rice, cooked", "starch"], ["Almonds", "fat"])),
      appeal("breakfast", rows(["Lentils, cooked", "anchor"], ["Roti", "starch"], ["Spinach", "veg"], ["Ghee", "fat"])),
      appeal("breakfast", rows(["Tofu, firm", "anchor"], ["Potato, baked", "starch"], ["Edamame, cooked", "veg"]))];
    for (const factor of bad) { expect(factor).toBeGreaterThan(0); expect(factor).toBeLessThan(0.75); }
  });
});
