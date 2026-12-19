// Phase 18 W3 / D13: optional `foodKey` on generated components is wire-stable.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Food } from "@/lib/foods";
import { componentFoodKey, parseFoodKey } from "@/lib/meals/food-key";
import { sizePlate } from "@/lib/meals/size";
import { consumedRecipeSnapshotSchema, itemOverridesSchema, planDayFields, planDayProjectionSchema }
  from "@/lib/sync/plan-days-schema";
import { makeFood } from "./_helpers";
const food = (id: string, extra: Partial<Food> = {}) =>
  makeFood(id, "Chicken breast", "protein", { protein: 8, carbs: 0, fat: 1 }, { unit: "oz", ...extra });
const comp = { name: "Chicken breast", qty: 4, unit: "oz", role: "protein",
  macros: { kcal: 160, protein: 32, carbs: 0, fat: 4 } } as const;
const parseO = (c: Record<string, unknown>) =>
  itemOverridesSchema.parse({ "meal-2": { baseMealId: null, components: [c] } })["meal-2"]!.components[0];
describe("foodKey wire stability (D13)", () => {
  it("keys, sizes, parses only known shapes, stays wire-compatible, and leaves consumed recipe strict", () => {
    const own = "0b9c2f7e-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
    for (const [id, extra, exp] of [[own, { catalogFoodId: 901 }, `food:${own}`], ["catalog:77", {}, "catalog:77"],
      ["banana", {}, "food:banana"], ["", { catalogFoodId: 5 }, "catalog:5"], ["", {}, undefined],
      ["Not An Id!", {}, undefined]] as [string, Partial<Food>, string | undefined][]) {
      expect(componentFoodKey(food(id, extra))).toBe(exp);
    }
    expect([sizePlate([{ food: food("own-1", { catalogFoodId: 901 }), part: "anchor" }],
      { kcal: 300, protein: 30, carbs: 0, fat: 5 })?.every((r) => r.component.foodKey === "food:own-1"),
    parseFoodKey("catalog:901"), parseFoodKey("food:own-1")])
      .toEqual([true, { kind: "catalog", catalogFoodId: 901 }, { kind: "food", id: "own-1" }]);
    for (const bad of [undefined, null, 7, "", "catalog:-1", "catalog:abc", "catalog:0", "food:", "food:Own Food",
      "food:../x", "u:banana", "x".repeat(200)]) expect(parseFoodKey(bad)).toBeNull();
    const proj = planDayProjectionSchema.parse({ item_overrides: { "meal-2": { baseMealId: "gen", components: [comp] } } });
    const amt = z.number().finite().nonnegative();
    const preW3 = z.object({ name: z.string().min(1), qty: amt,
      unit: z.enum(["oz", "cup", "tbsp", "tsp", "whole", "pouch", "can", "g", "ml"]),
      role: z.enum(["protein", "carb", "fat", "free"]), macros: z.object({ kcal: amt, protein: amt, carbs: amt, fat: amt }) });
    for (const foodKey of ["", 7, "catalog:abc", "food:Not An Id", "x".repeat(200)]) {
      expect(parseO({ ...comp, foodKey })).toEqual({ ...comp, foodKeyInvalid: true });
    }
    const once = itemOverridesSchema.parse({ "meal-2": { baseMealId: null, components: [{ ...comp, foodKey: "catalog:abc" }] } });
    expect([planDayFields(proj).itemOverrides?.["meal-2"]?.components[0], parseO({ ...comp, foodKey: "catalog:901" }).foodKey,
      preW3.parse({ ...comp, foodKey: "catalog:901" }),
      itemOverridesSchema.parse(JSON.parse(JSON.stringify(once)))["meal-2"]!.components[0],
      parseO({ ...comp, foodKey: "catalog:901", foodKeyInvalid: true }),
      consumedRecipeSnapshotSchema.safeParse({ baseMealId: "recipe:abcdefgh", title: "Bowl", components: [{ name: "Bowl",
        qty: 1, unit: "whole", role: "free", macros: { kcal: 1, protein: 0, carbs: 0, fat: 0 }, foodKey: "catalog:1" }] }).success])
      .toEqual([comp, "catalog:901", comp, { ...comp, foodKeyInvalid: true }, { ...comp, foodKeyInvalid: true }, false]);
  });
});
