import { describe, expect, it } from "vitest";
import { mineAsDb } from "@/lib/food-db";
import type { Food, FoodUnit } from "@/lib/foods";
import { per100Base, unitGrams } from "@/lib/foods/display";
import { per100gFor } from "@/lib/foods/prefs-client";
import { STARTERS, starterFood } from "@/lib/foods/starter";
import { accountUnitGrams, firstRealWeight } from "@/lib/foods/unit-grams";
import { unitGramsOf } from "@/lib/log/picked-commit";
import { gramsOf } from "@/lib/meals/parts";
import { perUnitTo100g } from "@/lib/units";
import { makeFood } from "./_client_helpers";

const own = (name: string, unit: FoodUnit, perUnit: Food["perUnit"] = { protein: 5, carbs: 10, fat: 2 }): Food =>
  makeFood({ id: name, name, unit, perUnit, updatedAt: "2026-10-05T00:00:00.000Z" });
const foods: Food[] = [
  ...STARTERS.map((item) => starterFood(item.id, "eats")),
  own("Avocado", "whole"), own("Peanut butter", "tsp"), own("Olive oil", "ml"), own("Milk, whole", "ml"),
  own("Grandma's stew", "cup"), own("Grandma's tonic", "ml"), own("Mystery bar", "whole"),
];
describe("accountUnitGrams and per100gFor", () => {
  it.each(foods.map((f) => [f.name, f.unit, f] as const))("%s (%s)", (_n, _u, food) => {
    const g = accountUnitGrams(food);
    expect([per100gFor(food), gramsOf(food), unitGramsOf(food)]).toEqual([g === null ? {} : perUnitTo100g(food.perUnit, g), g, g]);
    if (food.unit !== "g" && food.unit !== "ml") expect(unitGrams(food)).toBe(g);
    if (food.unit === "ml") expect(per100Base(food).label).toBe("100 ml");
    const db = mineAsDb(food);
    if (g === null) expect(db.servingOnly).toBe(true); else expect(db.portions[0].grams).toBe(g);
  });
  it("checks starter precedence, liquid densities, and broken weights", () => {
    expect(accountUnitGrams({ name: "Greek yogurt, plain nonfat", unit: "cup" })).toBe(245);
    expect(accountUnitGrams({ name: "Banana", unit: "whole" })).toBe(118);
    const banana = starterFood("banana", "eats");
    expect(mineAsDb(banana).per100g.carbs).toBeCloseTo(per100gFor(banana).carbohydrate!, 1);
    expect(per100gFor(own("Grandma's tonic", "ml", { protein: 0, carbs: 0.1, fat: 0 }))).toEqual({});
    expect(per100gFor(own("Olive oil", "ml", { protein: 0, carbs: 0, fat: 0.92 })))
      .toEqual({ protein: 0, carbohydrate: 0, fat_total: 100, energy_kcal: 900 });
    expect([firstRealWeight(0, 81), firstRealWeight(Number.NaN, null, -3, 118),
      firstRealWeight(null, undefined, 0), firstRealWeight(118, 81)]).toEqual([81, 118, null, 118]);
  });
});
