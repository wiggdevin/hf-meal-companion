import { describe, expect, it } from "vitest";
import { applyAvoidOffer, bannedReason, composeMeal as cm, foodToAvoid, noteSuggestsAvoid, rotationPool, type Food } from "./foods";

const food = (id: string, role: Food["role"], extra?: Partial<Food>): Food => ({
  id, name: id, role, unit: "g", status: "eats", updatedAt: "2026-09-20T12:00:00Z",
  perUnit: role === "protein" ? { protein: 0.25, carbs: 0, fat: 0.04 }
    : role === "carb" ? { protein: 0.02, carbs: 0.28, fat: 0 } : { protein: 0, carbs: 0, fat: 0.2 }, ...extra,
});
const kcalOf = (m: ReturnType<typeof cm>) => m.components.reduce((s, c) => s + c.macros.kcal, 0);
const roles = (m: ReturnType<typeof cm>) => m.components.map((c) => c.role);
const qty = (m: ReturnType<typeof cm>, r: string) => m.components.find((c) => c.role === r)?.qty;
const picks = (fat: Food) => ({ protein: food("protein", "protein"), carb: food("carb", "carb"), fat });
const tbspOil = food("oil", "fat", { unit: "tbsp", perUnit: { protein: 0, carbs: 0, fat: 14 } });
const chicken = food("chicken", "protein", { unit: "oz", perUnit: { protein: 6, carbs: 0, fat: 0.5 } });
const bread = food("bread", "carb", { unit: "whole", perUnit: { protein: 2, carbs: 10, fat: 0 } });

describe("account-owned foods", () => {
  it("has no code-level dietary blacklist", () =>
    expect([bannedReason("Any named food"), bannedReason(" ")]).toEqual([null, "Enter a food name."]));
  it("returns no rotation candidate when any macro role is absent", () => expect(rotationPool(
    "rest", "meal-1", { kcal: 600, protein: 40, carbs: 60, fat: 20 }, { protein: food("protein", "protein"), carb: food("carb", "carb") },
  )).toEqual([]));
  it("composes only the selected account foods", () => expect(
    roles(cm("meal-1", { kcal: 600, protein: 40, carbs: 60, fat: 20 }, picks(food("fat", "fat")))),
  ).toEqual(["protein", "carb", "fat"]));
  it("serves a small positive fat need at the smallest step when calories allow", () =>
    expect([9, 11].map((fat) => qty(cm("meal-1", { kcal: 600, protein: 40, carbs: 60, fat }, picks(tbspOil)), "fat"))).toEqual([0.5, 0.5]));
  it("leaves a sliver of fat off only when the step breaks calorie tolerance", () =>
    expect(roles(cm("meal-1", { kcal: 470, protein: 40, carbs: 60, fat: 7 }, picks(tbspOil)))).toEqual(["protein", "carb"]));
  it.each([
    ["drops oil when even one step exceeds 10% (145 kcal probe)", 145, 4.6, 5, ["protein", "carb"], undefined, 145 * 1.1],
    ["steps oil down until it fits", 200, 10, 8, ["protein", "carb", "fat"], 0.5, 220],
  ])("fat tolerance: %s", (_l, kcal, fat, oilFat, expRoles, fatQty, maxKcal) => {
    const oil = food("oil", "fat", { unit: "oz", perUnit: { protein: 0, carbs: 0, fat: oilFat } });
    const meal = cm("meal-1", { kcal, protein: 20, carbs: 10, fat }, { protein: chicken, carb: bread, fat: oil });
    expect([roles(meal), fatQty === undefined ? true : qty(meal, "fat") === fatQty]).toEqual([expRoles, true]);
    expect(kcalOf(meal)).toBeLessThanOrEqual(maxKcal);
  });
  it("never omits a small positive protein or carb need", () => {
    const tuna = food("tuna", "protein", { unit: "oz", perUnit: { protein: 40, carbs: 0, fat: 1 } });
    const oats = food("oats", "carb", { unit: "cup", perUnit: { protein: 5, carbs: 100, fat: 3 } });
    const meal = cm("meal-1", { kcal: 100, protein: 6, carbs: 10, fat: 0 }, { protein: tuna, carb: oats, fat: food("fat", "fat") });
    expect([qty(meal, "protein"), qty(meal, "carb")]).toEqual([0.5, 0.25]);
  });
  it("moves a food to Avoid without deleting its note", () => {
    const orig = food("food", "carb", { note: "did not work" });
    expect([foodToAvoid(orig), applyAvoidOffer(orig)])
      .toEqual([expect.objectContaining({ status: "avoid", note: "did not work" }), expect.objectContaining({ status: "avoid" })]);
  });
  it("recognizes a bounded problem note", () =>
    expect([noteSuggestsAvoid("felt bloated later"), noteSuggestsAvoid("painting the kitchen")]).toEqual([true, false]));
});
