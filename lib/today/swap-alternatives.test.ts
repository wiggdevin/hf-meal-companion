import { describe, expect, it } from "vitest";
import type { Food } from "@/lib/foods";
import type { RecipeRow } from "@/lib/recipes-client";
import { STARTERS, starterFood } from "@/lib/foods/starter";
import { swapAlternatives } from "./swap-alternatives";

const target = { kcal: 685, protein: 45, carbs: 70, fat: 20 };
const make = (id: string, role: Food["role"], perUnit: Food["perUnit"], unit: Food["unit"] = "oz"): Food =>
  ({ id, name: id, role, perUnit, unit, status: "eats", updatedAt: "2026-09-26" });
const foods = Object.fromEntries([
  ...["chicken", "turkey", "salmon", "tofu", "beans", "eggs"].map((id) => [id, make(id, "protein", { protein: 10, carbs: 0, fat: 1 })]),
  ["rice", make("rice", "carb", { protein: 0, carbs: 10, fat: 0 })],
  ["oil", make("oil", "fat", { protein: 0, carbs: 0, fat: 5 })],
]) as Record<string, Food>;
const refs = Object.fromEntries(Object.keys(foods).map((id) =>
  [id, { userRefId: `ref-${id}`, syncedAt: "2026-09-26", status: "eats" as const, note: null }]));
const items = [{ food_ref_id: "ref-chicken", grams: 127.57 }, { food_ref_id: "ref-rice", grams: 198.45 },
  { food_ref_id: "ref-oil", grams: 113.4 }];
const swap = (extra: Partial<Parameters<typeof swapAlternatives>[0]> = {}) =>
  swapAlternatives({ slot: "meal-2", target, foods, ...extra });

describe("account-owned swap alternatives", () => {
  it.each<[string, () => void]>([
    ["offers >= 5 proteins within 10% of target", () => {
      const opts = swap({ slot: "meal-4" });
      expect([opts.length >= 5, new Set(opts.slice(0, 5).map((r) => r.proteinKey)).size]).toEqual([true, 5]);
      for (const r of opts) {
        expect(Math.abs(r.macros.kcal - target.kcal)).toBeLessThanOrEqual(target.kcal * 0.1);
        expect(r.components.length).toBeGreaterThan(0);
      }
    }],
    ["offers nothing when required snapshot is unusable (O2, D2)", () => {
      expect(swap({ slot: "meal-4" })).not.toEqual([]);
      expect(swap({ slot: "meal-4", evidence: null })).toEqual([]);
    }],
    ["includes recipes and saved meals only when all refs belong to Eats", () => {
      const recipe = { id: "one", name: "My recipe", servings: 1, items,
        nutrients_per_serving: {}, yield_grams: null, rev: 1 } as RecipeRow;
      const savedMeals = [{ id: "two", name: "My saved meal", items },
        { id: "unsafe", name: "Unknown ingredient", items: [{ food_ref_id: "another-account-ref", grams: 100 }] }];
      const ns = swap({ refs, recipes: [recipe], savedMeals }).map((r) => r.name);
      expect([ns.includes("My recipe"), ns.includes("My saved meal"), ns.includes("Unknown ingredient")]).toEqual([true, true, false]);
    }],
    ["ranks slot's saved meals first as Your usual and refuses blocked ingredients", () => {
      const savedMeals = [{ id: "other", name: "From elsewhere", items },
        { id: "here", name: "My usual lunch", items: items.map((i) => ({ ...i, grams: i.grams * 1.02 })) },
        { id: "blocked", name: "Blocked", items: [...items, { food_ref_id: "ref-gone", grams: 50 }] }];
      const opts = swap({ refs, savedMeals, savedSlots: { here: "meal-2", blocked: "meal-2", other: "meal-3" } });
      expect([opts[0].id, opts[0].source, opts.find((r) => r.id === "saved:other")?.source,
        opts.some((r) => r.name === "Blocked"), swap({ refs, savedMeals }).some((r) => r.source === "Your usual")])
        .toEqual(["saved:here", "Your usual", "Saved meal", false, false]);
    }],
    ["omits saved meal containing liquid of unknown density", () => {
      const ns = swap({
        foods: { ...foods, tonic: make("tonic", "carb", { protein: 0, carbs: 0.1, fat: 0 }, "ml") },
        refs: { ...refs, tonic: { userRefId: "ref-tonic", syncedAt: "2026-09-26", status: "eats" as const, note: null } },
        savedMeals: [{ id: "ok", name: "Known weights", items },
          { id: "tonic", name: "With tonic", items: [...items, { food_ref_id: "ref-tonic", grams: 250 }] }],
      }).map((r) => r.name);
      expect([ns.includes("Known weights"), ns.includes("With tonic")]).toEqual([true, false]);
    }],
    ["never borrows Avoid foods or options for missing target", () => {
      const opts = swap({ slot: "meal-1", foods: { ...foods, chicken: { ...foods.chicken, status: "avoid" } } });
      expect([opts.some((r) => r.proteinKey === "chicken"), swap({ slot: "meal-1", target: { ...target, kcal: 0 } })])
        .toEqual([false, []]);
    }],
    ["offers every main food, also when two of them make a dish with one name", () => {
      const pool = Object.fromEntries(([["lean", "Ground beef 90/10", 1], ["rich", "Ground beef 80/20", 2]] as const).map(([id, name, fat]) => [id, { ...make(id, "protein", { protein: 10, carbs: 0, fat }), name }]));
      const opts = swap({ foods: { ...pool, rice: { ...foods.rice, name: "White rice" }, oil: { ...foods.oil, name: "Olive oil" } } });
      expect([...new Set(opts.map((r) => r.proteinKey))].sort()).toEqual(["lean", "rich"]);
      expect(new Set(opts.map((r) => r.name)).size).toBe(opts.length);
    }],
    ["says which main food it is when two of them have one menu word", () => {
      for (const [a, b, said] of [["Ground beef", "Ground beef, lean", /\(lean\)$/], ["Chicken thigh without skin, roasted", "Chicken thigh with skin, roasted", /\(with(?:out)? skin\)$/]] as const) {
        const pool = Object.fromEntries([a, b].map((name, i) => [`main-${i}`, { ...make(`main-${i}`, "protein", { protein: 10, carbs: 0, fat: 1 + i / 5 }), name }]));
        const names = swap({ foods: { ...pool, rice: { ...foods.rice, name: "White rice" }, oil: { ...foods.oil, name: "Olive oil" } } }).map((r) => [r.proteinKey, r.name]);
        expect([new Set(names.map(([key]) => key)).size, new Set(names.map(([, name]) => name)).size, names.some(([, name]) => said.test(name))], names.join(" / ")).toEqual([2, names.length, true]);
      }
    }],
    ["never shows one title twice: whole eggs with egg whites are eggs, whichever leads the plate", () => {
      const meatless = STARTERS.filter((s) => s.default && !/chicken|turkey|beef|salmon|tuna|cod|shrimp/.test(s.id)).map((s) => starterFood(s.id, "eats"));
      for (const date of ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]) {
        const names = swap({ foods: Object.fromEntries(meatless.map((f) => [f.id, f])), clock: "08:00", date }).map((r) => r.name);
        expect([names.length, new Set(names).size], names.join(" / ")).toEqual([8, 8]);
      }
    }],
    ["deduplicates visually identical meals from duplicate Eats rows", () => {
      const opts = swap({ slot: "meal-1", foods: { ...foods, "tofu-copy": { ...foods.tofu, id: "tofu-copy" } } });
      const vis = opts.map((r) => [r.name, ...(["kcal", "protein", "carbs", "fat"] as const)
        .map((k) => Math.round(r.macros[k]))].join("|"));
      expect([opts.length >= 5, new Set(vis).size]).toEqual([true, opts.length]);
    }],
  ])("%s", (_n, fn) => fn());
});
