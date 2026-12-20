import { describe, expect, it } from "vitest";
import { dbFood, FOOD_DB, portionsFor, searchFoods } from "@/lib/food-db";

const def = (id: string) => {
  const hit = searchFoods(dbFood(id)!.name, {}, 50).find((row) => row.id === id);
  if (!hit) throw new Error(`${id} not found`);
  return hit.defaultPortion!;
};
describe("food-db W015 defaults and recipes", () => {
  it.each([
    ["egg-yolk", /large/], ["almonds", /oz/], ["m-m-s", /package|box|serving/], ["flour-tortilla", /tortilla/],
    ["pizza-pepperoni", /0\.25 pizza/], ["milk-chocolate", /bar \(1\.55 oz\)/], ["omelet-cheese", /large/],
  ])("%s defaults to %s", (id, re) => { expect(def(id).label).toMatch(re); });
  it.each(["egg-yolk", "almonds", "m-m-s", "flour-tortilla", "pizza-pepperoni", "general-tso-s-chicken",
    "milk-chocolate", "chocolate-chips"])("%s defaults under 700 kcal", (id) => { expect(def(id).kcal!).toBeLessThan(700); });
  it("keeps single consistent defaults, everyday portions, and accurate ramen/oats recipes", () => {
    for (const food of FOOD_DB) {
      const m = food.portions.filter((p) => p.isDefault);
      expect(m.length, food.id).toBe(1);
      expect(portionsFor(food)[0].label, food.id).toBe(m[0].label);
      expect(def(food.id).label, food.id).toBe(m[0].label);
    }
    expect(portionsFor(dbFood("egg-whole-large")!)[0].label).toMatch(/medium|large/);
    expect(portionsFor(dbFood("olive-oil")!)[0].label).toMatch(/tablespoon|tbsp/);
    expect(portionsFor(dbFood("banana")!)[0].label).toMatch(/medium/);
    const ramen = dbFood("ramen-bowl")!; const bowl = def("ramen-bowl");
    expect(ramen.sr).toMatch(/^recipe: .*Soup, ramen noodle.*dry.*Water/);
    expect(ramen.per100g.kcal).toBeGreaterThan(40); expect(ramen.per100g.kcal).toBeLessThan(120);
    expect(bowl.label).toMatch(/bowl/);
    expect(bowl.kcal!).toBeGreaterThan(300); expect(bowl.kcal!).toBeLessThan(500);
    const oats = dbFood("overnight-oats")!;
    expect(oats.sr).toMatch(/^recipe: .*oats.*dry.*Milk/); expect(oats.sr).not.toMatch(/cooked with water/);
    expect(oats.per100g.kcal).toBeGreaterThan(100); expect(oats.per100g.protein).toBeGreaterThan(4);
  });
});
