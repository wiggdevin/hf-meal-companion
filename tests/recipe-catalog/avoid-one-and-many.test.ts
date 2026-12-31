/** "Eggs" on Avoid leaves out egg, and "Strawberry" leaves out strawberries: a name counts for one and for many. */
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { familyForms, sameFamily } from "@/lib/foods/base-name";
import { deriveItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { admitUniverse, avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { loadProfile } from "@/lib/policy/constraints";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { componentRuleMark } from "@/lib/foods/rule-marks";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";
import { shoppingRuleMark, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { Food } from "@/lib/foods";

const ITEMS = UNIVERSE.map(deriveItem).filter((item) => item !== null);
/** What the plan leaves out for this mark, by the name and by the bundled foods, as the server asks it. */
const leftOut = (name: string) => {
  const families = avoidFamilies([name]);
  return admitUniverse(ITEMS, { profile: loadProfile({}), preferenceFlags: [], avoidFamilies: families, avoidDbIds: new Set(avoidFoodDbIds([name, ...families])) }).excluded.map((e) => e.id);
};

describe("an Avoid name", () => {
  it.each([["Eggs", "egg-hard-boiled"], ["Strawberry", "strawberries"], ["Onions", "onion-raw"], ["Bananas", "banana"], ["Carrots", "carrot-raw"], ["Potatoes", "potato-baked-with-skin"], ["Tomatoes", "tomato-raw"],
    ["Mushroom", "portobello-mushroom-grilled"], ["Chickpea", "chickpeas-cooked"], ["Green bean", "green-beans-cooked"], ["Anchovy", "anchovies-canned"], ["Walnut", "walnuts"],
    ["Peaches", "peach"], ["Cookies", "oatmeal-cookie"], ["Brownies", "brownie"], ["Radishes", "radish"], ["Sandwiches", "turkey-sandwich"], ["Squashes", "acorn-squash-baked"],
    ["Yogurts", "yogurt-plain-whole-milk"], ["Sardine", "sardines-canned-in-oil"], ["Tunas", "tuna-canned-in-oil-light"], ["Chocolates", "milk-chocolate"]])("%s leaves out %s", (name, id) => {
    expect(FOOD_DB.some((f) => f.id === id), id).toBe(true); expect(avoidFoodDbIds([name])).toContain(id);
  });
  it("keeps them out of the plan too", () => {
    expect(leftOut("Eggs")).toEqual(expect.arrayContaining(["egg-hard-boiled", "egg-scrambled"])); expect(leftOut("Strawberry")).toEqual(["strawberries"]);
    expect(leftOut("Peach")).toEqual(expect.arrayContaining(["peach", "peaches-canned-in-juice"]));
    expect(leftOut("Eggs")).not.toContain("eggplant-cooked"); expect(leftOut("Pea")).not.toContain("pear");
  });
  it("does not reach a food that is known as another one", () => {
    for (const [name, id] of [["Olives", "olive-oil"], ["Oats", "oat-milk"], ["Potatoes", "sweet-potato-baked"], ["Almonds", "almond-milk-unsweetened"], ["Coconuts", "coconut-oil"], ["Chocolates", "chocolate-milk"]]) {
      expect(FOOD_DB.some((f) => f.id === id), id).toBe(true); expect(avoidFoodDbIds([name]), name).not.toContain(id);
    }
    expect(avoidFoodDbIds(["Greens"])).not.toContain("green-beans-cooked");
  });
  it("still finds what it found as it was written", () => {
    expect(avoidFoodDbIds(["Bread, whole-wheat"])).toEqual(["whole-wheat-bread"]); expect(avoidFoodDbIds(["Olive oil"])).toEqual(["olive-oil"]); expect(avoidFoodDbIds(["", "??"])).toEqual([]);
  });
  it("matches the foods of the account under either name", () => {
    expect(familyForms("egg")).toEqual(["egg", "eggs"]); expect(familyForms("berries")).toEqual(expect.arrayContaining(["berries", "berry"])); expect(familyForms("peaches")).toEqual(expect.arrayContaining(["peaches", "peach"])); expect(familyForms("tomato")).toEqual(["tomato", "tomatoes", "tomatos"]);
    expect(inAvoidFamily(["Egg, whole, raw"], avoidFamilies(["Eggs"]))).toBe(true); expect(inAvoidFamily(["Potatoes, baked"], avoidFamilies(["Potato"]))).toBe(true);
    for (const [mark, food] of [["Peaches", "Peach"], ["Peach", "Peaches"], ["Cookies", "Cookie"], ["Radishes", "Radish"], ["Sandwich", "Sandwiches"], ["Cheeses", "Cheese"], ["Mangos", "Mango"]]) {
      expect(inAvoidFamily([food], avoidFamilies([mark])), `${mark} / ${food}`).toBe(true); expect(sameFamily(mark, food), `${mark} / ${food}`).toBe(true);
    }
    expect(sameFamily("Eggs", "Eggplant")).toBe(false); expect(sameFamily("", "")).toBe(false); expect(sameFamily("Oat milk", "Oats")).toBe(false);
    expect(inAvoidFamily(["Eggplant"], avoidFamilies(["Eggs"]))).toBe(false); expect(inAvoidFamily([null, ""], avoidFamilies(["Eggs"]))).toBe(false);
  });
  it("shows the mark on a meal, a recipe line and a shopping line", () => {
    const foods = { x: { id: "x", name: "Eggs", role: "protein", unit: "whole", perUnit: { protein: 6, carbs: 0, fat: 5 }, status: "avoid", updatedAt: "2026-12-31T00:00:00Z" } as Food };
    expect(componentRuleMark({ name: "Egg" }, foods, undefined)).toMatchObject({ verdict: "blocked", reason: "Egg is on your Avoid list." });
    expect(componentRuleMark({ name: "Eggplant" }, foods, undefined)).toMatchObject({ verdict: "unknown" });
    expect(avoidedLine([{ name: "Rice" }, { name: "Egg, beaten" }], localAvoids(foods))).toBe("Egg, beaten"); expect(avoidedLine([{ name: "Eggplant" }], localAvoids(foods))).toBeUndefined();
    const context: ShoppingRuleContext = { profile: loadProfile({}), avoid: { refIds: new Set(), names: new Set(["eggs"]), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
    expect(shoppingRuleMark({ name: "Egg", identity: null }, context)).toMatchObject({ verdict: "blocked" }); expect(shoppingRuleMark({ name: "Paper towels", identity: null }, context)).toBeNull();
  });
});
