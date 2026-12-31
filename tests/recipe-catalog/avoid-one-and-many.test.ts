/** "Eggs" on Avoid leaves out egg, and "Strawberry" leaves out strawberries: a name counts for one and for many. */
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { familyForms } from "@/lib/foods/base-name";
import { deriveItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { admitUniverse, avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { loadProfile } from "@/lib/policy/constraints";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";

const ITEMS = UNIVERSE.map(deriveItem).filter((item) => item !== null);
/** What the plan leaves out for this mark, by the name and by the bundled foods, as the server asks it. */
const leftOut = (name: string) => {
  const families = avoidFamilies([name]);
  return admitUniverse(ITEMS, { profile: loadProfile({}), preferenceFlags: [], avoidFamilies: families, avoidDbIds: new Set(avoidFoodDbIds([name, ...families])) }).excluded.map((e) => e.id);
};

describe("an Avoid name", () => {
  it.each([["Eggs", "egg-hard-boiled"], ["Strawberry", "strawberries"], ["Onions", "onion-raw"], ["Bananas", "banana"], ["Carrots", "carrot-raw"], ["Potatoes", "potato-baked-with-skin"], ["Tomatoes", "tomato-raw"],
    ["Mushroom", "portobello-mushroom-grilled"], ["Chickpea", "chickpeas-cooked"], ["Green bean", "green-beans-cooked"], ["Anchovy", "anchovies-canned"], ["Walnut", "walnuts"]])("%s leaves out %s", (name, id) => {
    expect(FOOD_DB.some((f) => f.id === id), id).toBe(true); expect(avoidFoodDbIds([name])).toContain(id);
  });
  it("keeps them out of the plan too", () => {
    expect(leftOut("Eggs")).toEqual(expect.arrayContaining(["egg-hard-boiled", "egg-scrambled"])); expect(leftOut("Strawberry")).toEqual(["strawberries"]);
    expect(leftOut("Eggs")).not.toContain("eggplant-cooked"); expect(leftOut("Pea")).not.toContain("pear");
  });
  it("does not reach a food that is known as another one", () => {
    for (const [name, id] of [["Olives", "olive-oil"], ["Oats", "oat-milk"], ["Potatoes", "sweet-potato-baked"]]) {
      expect(FOOD_DB.some((f) => f.id === id), id).toBe(true); expect(avoidFoodDbIds([name]), name).not.toContain(id);
    }
    expect(avoidFoodDbIds(["Greens"])).not.toContain("green-beans-cooked");
  });
  it("still finds what it found as it was written", () => {
    expect(avoidFoodDbIds(["Bread, whole-wheat"])).toEqual(["whole-wheat-bread"]); expect(avoidFoodDbIds(["Olive oil"])).toEqual(["olive-oil"]); expect(avoidFoodDbIds(["", "??"])).toEqual([]);
  });
  it("matches the foods of the account under either name", () => {
    expect(familyForms("egg")).toEqual(["egg", "eggs"]); expect(familyForms("berries")).toEqual(["berries", "berry"]); expect(familyForms("tomato")).toEqual(["tomato", "tomatoes", "tomatos"]);
    expect(inAvoidFamily(["Egg, whole, raw"], avoidFamilies(["Eggs"]))).toBe(true); expect(inAvoidFamily(["Potatoes, baked"], avoidFamilies(["Potato"]))).toBe(true);
    expect(inAvoidFamily(["Eggplant"], avoidFamilies(["Eggs"]))).toBe(false); expect(inAvoidFamily([null, ""], avoidFamilies(["Eggs"]))).toBe(false);
  });
});
