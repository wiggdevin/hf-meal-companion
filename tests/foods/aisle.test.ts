import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { AISLES, FAMILY_SECTION, SECTION_TABLE, aisleLabel, aisleOf, aisleRank, groupByAisle, walkSections,
  type Aisle } from "@/lib/foods/aisle";
import { kcalPer100Label, NO_NUTRITION_LABEL, per100Base } from "@/lib/foods/display";
import { layoutMealsForDay, planMealsForDay } from "@/lib/foods/layout-plan";
import { SECTION_RUNS } from "@/lib/foods/section-runs.generated";
import SECTIONS from "@/lib/foods/section-table.json";
import { EXTRA_FAMILIES } from "@/lib/meals/data/cuisine";
import { PAIRING_FAMILIES } from "@/lib/meals/data/pairings";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { foodsFromSyncRows } from "@/lib/store";
import type { SlotId } from "@/lib/types";
import { makeFood } from "./_ui_fixtures";

const VALID = new Set<string>(AISLES.map((r) => r.id));
const SAMPLE = "tests/foods/fixtures/section-sample.json";
const SHELVED: [string, Aisle][] = [
  ["butternut-squash-baked", "produce"], ["apple-with-skin", "produce"], ["chicken-breast-roasted", "protein"],
  ["whole-milk", "dairy_eggs"], ["almond-milk-unsweetened", "dairy_eggs"], ["white-rice-cooked", "grains"],
  ["butter", "dairy_eggs"], ["ketchup", "spices_condiments"], ["ice-cream-vanilla", "frozen"], ["white-bread", "bakery"],
  ["bagel-plain", "bakery"], ["flour-tortilla", "bakery"], ["potato-chips", "snacks"], ["pizza-cheese", "frozen"],
  ["pizza-pepperoni", "frozen"], ["french-fries", "frozen"], ["coffee-black", "drinks"], ["lasagna", "frozen"],
  ["cheeseburger-fast-food", "other"], ["egg-whole-large", "dairy_eggs"], ["tuna-canned-in-water-light", "pantry"],
];
describe("lib/foods: aisles, sections, display, and layout", () => {
  it("gives the phone the section table as runs in the order of the foods", () => {
    const table = SECTIONS as Record<string, Aisle>, runs: [Aisle, number][] = [];
    for (const { id } of FOOD_DB) { const last = runs.at(-1); if (last?.[0] === table[id]) last![1]++; else runs[runs.length] = [table[id]!, 1]; }
    expect(SECTION_RUNS, "a food or its section changed: this is the new line for lib/foods/section-runs.generated.ts").toBe(runs.map((run) => run.join(" ")).join(";"));
    expect(SECTION_TABLE).toEqual(table);
  });
  it("lists aisles in shop order and covers every FOOD_DB row and meal family validly", () => {
    expect(AISLES.map((r) => r.id)).toEqual(["produce", "bakery", "protein", "dairy_eggs", "grains", "pantry",
      "spices_condiments", "snacks", "drinks", "frozen", "household", "other"]);
    expect([aisleLabel("protein"), aisleLabel("grains"), aisleLabel("dairy_eggs")])
      .toEqual(["Meat and seafood", "Grains, pasta and cereal", "Dairy and eggs"]);
    for (const row of AISLES) expect(row.label.length).toBeGreaterThan(0);
    expect(aisleRank("produce")).toBeLessThan(aisleRank("other"));
    const ids = FOOD_DB.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(VALID.has(SECTION_TABLE[id]), id).toBe(true);
    expect(Object.keys(SECTION_TABLE).sort()).toEqual([...ids].sort());
    const other = FOOD_DB.filter((r) => SECTION_TABLE[r.id] === "other").length;
    expect(other).toBeLessThanOrEqual(26);
    expect((FOOD_DB.length - other) / FOOD_DB.length).toBeGreaterThanOrEqual(0.95);
    for (const f of [...PAIRING_FAMILIES, ...EXTRA_FAMILIES]) expect(VALID.has(FAMILY_SECTION[f.key]), f.key).toBe(true);
    for (const [id, aisle] of SHELVED) expect([SECTION_TABLE[id], aisleOf({ name: "x", bundledId: id })], id).toEqual([aisle, aisle]);
  });
  it("resolves aisles by name, id precedence, family, household keywords, role fallback, and overrides", () => {
    for (const [input, aisle] of [
      [{ name: "Whole milk" }, "dairy_eggs"], [{ name: "  apple,   WITH skin " }, "produce"],
      [{ name: "Espresso", role: "fat" }, "drinks"], [{ name: "Whole milk", bundledId: "ketchup" }, "spices_condiments"],
      [{ name: "Whole milk", bundledId: "no-such-id" }, "dairy_eggs"], [{ name: "Grilled tofu skewers" }, "produce"],
      [{ name: "Smoked salmon bagel", role: "carb" }, "protein"], [{ name: "Spicy masoor dal mix" }, "pantry"],
      [{ name: "Mystery grain blend", role: "carb" }, "grains"], [{ name: "Mystery spread", role: "fat" }, "pantry"],
      [{ name: "Mystery bar", role: "protein" }, "other"], [{ name: "Mystery thing" }, "other"],
      [{ name: "Mystery thing", role: "unknown" }, "other"], [{ name: "" }, "other"], [{ name: "Broccoli, frozen" }, "other"],
    ] as [Parameters<typeof aisleOf>[0], Aisle][]) expect(aisleOf(input), input.name).toBe(aisle);
    for (const name of ["paper towel", "Paper towels", "Toilet paper", "dish soap", "laundry detergent",
      "aluminum foil", "plastic wrap", "trash bags", "sponges", "napkins"]) expect(aisleOf({ name, role: "fat" }), name).toBe("household");
    const ov = new Map<string, Aisle>([["Whole milk", "drinks"], ["Paper towels", "pantry"], ["Grilled tofu skewers", "frozen"],
      ["Mystery", "bakery"], ["Broccoli, frozen", "frozen"], ["Broccoli, raw", "produce"]]
      .map(([k, v]) => [normalizedNameKey(k), v as Aisle]));
    for (const [input, aisle] of [
      [{ name: "  Whole   MILK " }, "drinks"], [{ name: "Whole milk", bundledId: "whole-milk", role: "protein" }, "drinks"],
      [{ name: "2% milk" }, "dairy_eggs"], [{ name: "Paper towels" }, "pantry"], [{ name: "Grilled tofu skewers" }, "frozen"],
      [{ name: "Mystery", role: "carb" }, "bakery"], [{ name: "Broccoli, frozen" }, "frozen"], [{ name: "Broccoli, raw" }, "produce"],
    ] as [Parameters<typeof aisleOf>[0], Aisle][]) expect(aisleOf(input, ov), input.name).toBe(aisle);
  });
  it("preserves default grouping byte-for-byte, applies walk order, and meets the sample bar", () => {
    const names = ["Coffee, black", "Whole milk", "Apple, with skin", "2% milk", "Butternut squash, baked", "Frozen peas"];
    const aisleFor = (n: string): Aisle => n === "Frozen peas" ? "frozen" : aisleOf({ name: n });
    const before = '[{"aisle":"produce","label":"Produce","items":["Apple, with skin","Butternut squash, baked"]},'
      + '{"aisle":"dairy_eggs","label":"Dairy and eggs","items":["Whole milk","2% milk"]},'
      + '{"aisle":"drinks","label":"Drinks","items":["Coffee, black"]},'
      + '{"aisle":"frozen","label":"Frozen","items":["Frozen peas"]}]';
    for (const ord of [undefined, null, []] as const) expect(JSON.stringify(groupByAisle(names, aisleFor, ord))).toBe(before);
    expect(walkSections()).toBe(AISLES);
    const ordered = groupByAisle(names, aisleFor, ["frozen", "dairy_eggs"]);
    expect([ordered.map((g) => g.aisle), ordered[1].items]).toEqual([["frozen", "dairy_eggs", "produce", "drinks"],
      ["Whole milk", "2% milk"]]);
    expect(groupByAisle(names, aisleFor, ["household", "drinks", "drinks", "deli" as Aisle]).map((g) => g.aisle))
      .toEqual(["drinks", "produce", "dairy_eggs", "frozen"]);
    const all = AISLES.map((r) => r.id);
    expect(walkSections(["drinks", "drinks", "deli" as Aisle]).map((r) => r.id))
      .toEqual(["drinks", ...all.filter((id) => id !== "drinks")]);
    for (const ord of [[...all].reverse(), all.slice(5), ["other" as Aisle]]) {
      expect([...walkSections(ord).map((r) => r.id)].sort()).toEqual([...all].sort());
    }
    if (existsSync(SAMPLE)) {
      const sample = JSON.parse(readFileSync(SAMPLE, "utf8")) as { labels: { id: string; acceptable: string[] }[] };
      expect(sample.labels.filter((r) => r.acceptable.includes(SECTION_TABLE[r.id])).length)
        .toBeGreaterThanOrEqual(Math.min(95, sample.labels.length));
    }
  });
  it("reads a shopper's plain word for a listed food, and guesses nothing when two sections share it", () => {
    for (const name of ["Bananas", "Sweet potatoes", "Carrots", "blueberry", "Tomatoes"]) expect(aisleOf({ name, role: "carb" }), name).toBe("produce");
    expect([aisleOf({ name: "Tuna" }), aisleOf({ name: "Canned tuna" }), aisleOf({ name: "Tuna, yellowfin, cooked" }), aisleOf({ name: "Tuna, canned in water, light" })])
      .toEqual(["protein", "protein", "protein", "pantry"]);
    expect([aisleOf({ name: "Banana bread" }), aisleOf({ name: "Potato chips" }), aisleOf({ name: " " })]).toEqual(["bakery", "snacks", "other"]);
    const own = new Map<string, Aisle>([[normalizedNameKey("Bananas"), "snacks"]]);
    expect([aisleOf({ name: "Bananas" }, own), aisleOf({ name: "Bananas", bundledId: "ketchup" })]).toEqual(["snacks", "spices_condiments"]);
  });
  it("formats kcal/100g labels, sync rows, and distinct-protein meal layouts", () => {
    const zero = { protein: 0, carbs: 0, fat: 0 };
    for (const [over, expected] of [
      [{}, "156 kcal / 100 g"], [{ nutritionUnknown: true }, "156 kcal / 100 g"],
      [{ unit: "ml", name: "Milk", perUnit: { protein: 0.034, carbs: 0.05, fat: 0.01 } }, "43 kcal / 100 ml"],
      [{ unit: "oz", perUnit: { protein: 8.79, carbs: 0, fat: 1.02 } }, "156 kcal / 100 g"],
      [{ name: "Banana", unit: "whole", perUnit: { protein: 1.3, carbs: 27, fat: 0.4 } }, "99 kcal / 100 g"],
      [{ name: "Homemade chili", unit: "cup", perUnit: { protein: 20, carbs: 30, fat: 10 } }, "290 kcal / 1 cup"],
      [{ name: "Honey", perUnit: zero, nutritionUnknown: true }, NO_NUTRITION_LABEL],
      [{ name: "Water", unit: "ml", perUnit: zero }, "0 kcal / 100 ml"], [{ name: "Diet soda", perUnit: zero }, "0 kcal / 100 g"],
    ] as [Partial<Food>, string][]) expect(kcalPer100Label(makeFood(over))).toBe(expected);
    expect(per100Base({ name: "Homemade chili", unit: "cup" })).toEqual({ factor: 1, label: "1 cup" });
    const synced = foodsFromSyncRows([
      { id: "water", name: "Sparkling water", per_100g: { protein: 0, carbohydrate: 0, fat_total: 0, energy_kcal: 0 }, deleted_at: null },
      { id: "blank", name: "Grandma's stew", per_100g: null, deleted_at: null },
      { id: "empty", name: "Mystery jar", per_100g: {}, deleted_at: null },
    ], [], []);
    expect([synced.water.nutritionUnknown, kcalPer100Label(synced.water)]).toEqual([undefined, "0 kcal / 100 g"]);
    expect([synced.blank.nutritionUnknown, kcalPer100Label(synced.blank), kcalPer100Label(synced.empty)])
      .toEqual([true, NO_NUTRITION_LABEL, NO_NUTRITION_LABEL]);
    const per = (id: string, name: string, role: Food["role"]) => makeFood({ id, name, role, unit: "oz", updatedAt: "2026-09-27",
      perUnit: role === "protein" ? { protein: 10, carbs: 0, fat: 1 }
        : role === "carb" ? { protein: 0, carbs: 10, fat: 0 } : { protein: 0, carbs: 0, fat: 10 } });
    const slots = (["meal-1", "meal-2", "meal-3"] as SlotId[]).map((id) =>
      ({ id, target: { kcal: 500, protein: 30, carbs: 50, fat: 18 } }));
    const anchors = (rows: { meal: { components: { role: string; name: string }[] } }[]) =>
      rows.map((r) => r.meal.components.find((p) => p.role === "protein")?.name.toLowerCase());
    const foods = { tofu1: per("tofu1", "Tofu", "protein"), tofu2: per("tofu2", "tofu", "protein"),
      lentils: per("lentils", "Lentils", "protein"), rice: per("rice", "Rice", "carb"), oil: per("oil", "Olive oil", "fat") };
    const names = anchors(layoutMealsForDay("2026-09-27", slots, foods));
    expect([names.length, new Set(names).size, names[0] !== names[1], names[1] !== names[2]]).toEqual([3, 2, true, true]);
    foods.tofu2 = per("tofu2", "Tempeh", "protein");
    expect(new Set(anchors(layoutMealsForDay("2026-09-27", slots, foods))).size).toBe(3);
    const timed = slots.map((slot, i) => ({ ...slot, clock: ["08:00", "12:30", "18:30"][i] }));
    const plan = planMealsForDay("2026-09-27", timed, { tofu: foods.tofu1, rice: foods.rice, oil: foods.oil });
    expect([plan.meals.map((r) => r.slot), plan.shortages]).toEqual([["meal-1", "meal-2", "meal-3"], []]);
  });
});
