import { describe, expect, it } from "vitest";
import { NUTRIENT_CODES } from "./nutrients/codes";
import { gramsPerMl, gramsPerUnit as g, perUnitTo100g as p100 } from "./units";

const LIQUIDS = [
  "Olive oil", "Avocado oil", "Canola oil", "Vegetable oil", "Sesame oil", "Whole milk", "2% milk", "Skim milk",
  "Heavy cream", "Almond milk, unsweetened", "Soy milk, unsweetened", "Oat milk (barista style)", "Coconut milk beverage",
  "Coffee, black", "Espresso", "Tea, black", "Green tea", "Water", "Chicken broth",
];
const NON_LIQUIDS = [
  "Honey tea", "Honey lemon water", "Garlic honey tea", "Milk and honey", "Coffee yogurt", "Roasted peanut oil",
  "Pure maple syrup", "Agave syrup", "Milk chocolate", "Chocolate milk", "Cream cheese", "Honey mustard", "Ice cream, vanilla",
  "Whipped cream", "Cream of wheat", "Sweetened condensed milk", "Evaporated milk", "Sour cream", "Coffee beans",
  "Ground coffee", "Tea biscuit", "Milk thistle tea", "Honey bun", "Water chestnuts", "Orange juice", "Buttermilk",
];

describe("gramsPerUnit and perUnitTo100g", () => {
  it.each<[string, () => void]>([
    ["resolves g and oz without lookup", () => {
      expect(g("Anything at all", "g")).toBe(1);
      expect(g("Anything at all", "oz")).toBeCloseTo(28.3495, 4);
    }],
    ["weighs curated liquids by density (audit N4)", () => {
      ([["Olive oil", 0.92], ["Honey", 1.42], ["Maple syrup", 1.32], ["Syrup, maple", 1.32], ["Heavy cream", 1.0],
        ["Milk, 2%", 1.03], ["Whole milk", 1.03], ["Oat milk", 1.0], ["Water", 1.0]] as const)
        .forEach(([n, d]) => expect(g(n, "ml"), n).toBe(d));
      expect(15 * g("Olive oil", "ml")!).toBeCloseTo(13.8, 1);
      expect(gramsPerMl("  OLIVE   oil ")).toBe(0.92);
    }],
    ["covers every bundled liquid", () => LIQUIDS.forEach((n) => expect(gramsPerMl(n), n).not.toBeNull())],
    ["fails closed for names containing liquids (Grok r7)", () => {
      expect([g("Anything at all", "ml"), g("Grandma's tonic", "ml")]).toEqual([null, null]);
      NON_LIQUIDS.forEach((n) => expect(gramsPerMl(n), n).toBeNull());
    }],
    ["returns null for unknown household foods", () =>
      expect([g("Grandma's stew", "cup"), g("Mystery bar", "whole")]).toEqual([null, null])],
    ["reads cup, tbsp, and whole portions", () => expect([g("White rice, cooked", "cup"), g("Olive oil", "tbsp"),
      g("Eggs, large", "whole"), g("Banana, medium", "whole")]).toEqual([158, 13.5, 50, 118])],
    ["doubles half-cup rows and skips mashed/pureed", () =>
      expect([g("White potato, peeled & boiled", "cup"), g("Sweet potato, peeled & cooked", "cup")]).toEqual([156, 200])],
    ["resolves pouch and missing oils", () => expect([g("Fruit pouch, pear or banana base", "pouch"),
      g("MCT oil", "tbsp"), g("Duck fat", "tbsp")]).toEqual([99, 14, 12.8])],
    ["scales one cup of white rice to per-100 g", () => expect(p100({ protein: 4.3, carbs: 44.5, fat: 0.4 }, 158))
      .toEqual({ protein: 2.7, carbohydrate: 28.2, fat_total: 0.3, energy_kcal: 126 })],
    ["leaves a 100 g unit untouched", () => expect(p100({ protein: 10, carbs: 20, fat: 5 }, 100))
      .toEqual({ protein: 10, carbohydrate: 20, fat_total: 5, energy_kcal: 165 })],
    ["uses only NUTRIENT_CODES keys", () => {
      const keys = Object.keys(p100({ protein: 1, carbs: 1, fat: 1 }, 100)).sort();
      expect(keys).toEqual(["carbohydrate", "energy_kcal", "fat_total", "protein"]);
      keys.forEach((k) => expect(NUTRIENT_CODES).toContain(k));
    }],
    ["refuses non-positive gram weights", () =>
      expect(() => p100({ protein: 1, carbs: 1, fat: 1 }, 0)).toThrow("gramsPerUnit must be greater than zero")],
  ])("%s", (_l, run) => run());
});
