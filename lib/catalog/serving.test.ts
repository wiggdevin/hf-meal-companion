import { afterEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { dbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import {
  bundledFoodNamed, forgetPortions, portionForName, portionPill, rememberPortion, rowServingLine, servingLine,
  servingOf, servingOfDbFood, servingOfFood,
} from "./serving";

afterEach(() => { forgetPortions(); unbindAccount(); });
const TBSP = { id: "p1", label: "1 tbsp", grams: 14, kcal: 126 };
const EMPTY = { portions: [], defaultPortion: null, kcalPer100g: null, per100g: null };
const mkFood = (over: Partial<Food> = {}): Food => ({
  id: "x", name: "Ghee", role: "fat", unit: "tbsp", perUnit: { protein: 0, carbs: 0, fat: 14 },
  status: "eats", updatedAt: "", ...over,
}) as Food;
const ghee = mkFood({ id: "ghee", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 1 } });
const milk = mkFood({ id: "milk", name: "Oat milk", role: "carb", unit: "ml", perUnit: { protein: 0.01, carbs: 0.07, fat: 0.015 } });
describe("catalog servings", () => {
  it.each([
    ["search hit portions/default/100g", () => {
      const s = servingOf({ defaultPortion: TBSP, portions: [TBSP, { id: null, label: "100 g", grams: 100, kcal: 900 }],
        kcalPer100g: 900, per100g: { kcal: 900, protein: 0, carbs: 0, fat: 100 } });
      expect(s).toMatchObject({ defaultPortion: TBSP, kcalPer100g: 900 });
      expect(s.portions.map((p) => p.label)).toEqual(["1 tbsp", "100 g"]);
    }],
    ["detail names, ignores legacy shapes", () => {
      const s = servingOf({ portions: [{ id: 7, description: "1 tbsp", gramWeight: 14, isDefault: true }],
        per100g: { energy_kcal: { amount: 900, unit: "kcal" } }, servingPortions: [TBSP],
        simplePer100g: { kcal: 900, protein: 0, carbs: 0, fat: 100 }, defaultPortion: TBSP });
      expect(s).toMatchObject({ portions: [TBSP], kcalPer100g: 900 });
      expect(servingOf({ portions: [{ id: 7, description: "1 tbsp", gramWeight: 14 }] }).portions).toEqual([]);
    }],
    ["missing/malformed fields as absent", () => {
      expect(servingOf(undefined)).toEqual(EMPTY);
      expect(servingOf({ defaultPortion: { label: "", grams: -1 }, kcalPer100g: Number.NaN, portions: "x" })).toEqual(EMPTY);
    }],
  ])("servingOf: %s", (_n, fn) => fn());
  it.each([
    ["default portion", { defaultPortion: TBSP, kcalPer100g: 900 }, "1 tbsp (14 g) · 126 kcal"],
    ["shortens unit", { defaultPortion: { id: null, label: "1 tablespoon", grams: 13.5, kcal: 119 } }, "1 tbsp (14 g) · 119 kcal"],
    ["omits repeated weight", { defaultPortion: { id: null, label: "1 bar (40 g)", grams: 40, kcal: 180 } }, "1 bar (40 g) · 180 kcal"],
    ["derives kcal", { defaultPortion: { id: null, label: "1 tsp", grams: 4.5, kcal: null }, kcalPer100g: 884 }, "1 tsp (4.5 g) · 40 kcal"],
    ["falls back to 100 g", { defaultPortion: null, kcalPer100g: 900 }, "100 g · 900 kcal"],
  ])("servingLine: %s", (_n, input, want) => {
    expect(servingLine(servingOf(input))).toBe(want);
    if (_n === "shortens unit") expect(portionPill({ label: "2 teaspoons", grams: 9, kcal: 80 })).toBe("2 tsp · 9 g · 80 kcal");
    if (_n === "falls back to 100 g") expect(servingLine(servingOf({}))).toBeNull();
  });
  it.each([
    ["bundled foods ending in 100 g", () => {
      const pb = servingOfDbFood(dbFood("peanut-butter")!);
      expect(servingLine(pb)).toBe("2 tbsp (32 g) · 191 kcal");
      expect(pb.portions.at(-1)).toMatchObject({ label: "100 g", grams: 100, id: null });
    }],
    ["user foods by unit", () => {
      expect(servingLine(servingOfFood(mkFood()))).toMatch(/^1 tbsp( \(\d+(\.\d)? g\))? · 126 kcal$/);
      expect(servingLine(servingOfFood(mkFood({ unit: "g", perUnit: { protein: 0.31, carbs: 0, fat: 0.036 } })))).toBe("100 g · 156 kcal");
      expect(servingLine(servingOfFood(mkFood({ perUnit: { protein: 0, carbs: 0, fat: 0 }, nutritionUnknown: true })))).toBeNull();
    }],
    ["millilitre foods per 100 ml", () => {
      const s = servingOfFood(milk);
      expect([servingLine(s), portionPill(s.portions[0])]).toEqual(["100 ml · 46 kcal", "100 ml · 46 kcal"]);
      expect(s.portions).toEqual([{ id: null, label: "100 ml", grams: 100, kcal: 46 }]);
      expect(rowServingLine({ offline: true, offlineSource: "mine", offlineFoodId: "milk" }, { milk })).toBe("100 ml · 46 kcal");
    }],
    ["portionPill format", () => expect([TBSP, { label: "100 g", grams: 100, kcal: 900 }, { label: "1 cup", grams: 240, kcal: null }]
      .map(portionPill)).toEqual(["1 tbsp · 14 g · 126 kcal", "100 g · 900 kcal", "1 cup · 240 g"])],
    ["portionForName session then bundled", () => {
      expect(portionForName("Olive oil")).toMatchObject({ label: "1 tablespoon", grams: 13.5 });
      rememberPortion("Olive oil", { label: "1 tsp", grams: 4.5 });
      expect(portionForName("olive OIL")).toMatchObject({ label: "1 tsp", grams: 4.5 });
      expect([portionForName("Something nobody bundled"), bundledFoodNamed("Peanut butter")?.id]).toEqual([null, "peanut-butter"]);
    }],
    ["portionForName ignores 100 g tail", () => {
      rememberPortion("Rice", { label: "100 g", grams: 100 });
      expect(portionForName("Rice", () => undefined)).toBeNull();
    }],
    ["portionForName isolates accounts", () => {
      const [a, b] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
      bindAccount(a); rememberPortion("Ghee", { label: "1 tsp", grams: 5 });
      expect(portionForName("Ghee", () => undefined)).toMatchObject({ label: "1 tsp" });
      bindAccount(b); expect(portionForName("Ghee", () => undefined)).toBeNull();
      rememberPortion("Ghee", { label: "1 tbsp", grams: 14 }); unbindAccount(); bindAccount(b);
      expect(portionForName("Ghee", () => undefined)).toBeNull();
    }],
  ])("%s", (_n, fn) => fn());
  it.each([
    ["row's own fields", { offline: false, defaultPortion: TBSP, kcalPer100g: 900 } as never, "1 tbsp (14 g) · 126 kcal"],
    ["offline bundled/user", { offline: true, offlineSource: "db", offlineFoodId: "peanut-butter" } as never, "2 tbsp (32 g) · 191 kcal"],
    ["null when data absent", { offline: false } as never, null],
  ])("rowServingLine: %s", (_n, row, want) => {
    expect(rowServingLine(row, { ghee })).toBe(want);
    if (_n === "offline bundled/user")
      expect(rowServingLine({ offline: true, offlineSource: "mine", offlineFoodId: "ghee" }, { ghee })).toBe("100 g · 900 kcal");
    if (_n === "null when data absent") expect(rowServingLine({ offline: true, offlineSource: "db", offlineFoodId: "missing" })).toBeNull();
  });
});
