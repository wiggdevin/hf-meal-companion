import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { AISLES, FAMILY_SECTION, SECTION_TABLE, aisleOf, type Aisle } from "@/lib/foods/aisle";
import { EXTRA_FAMILIES } from "@/lib/meals/data/cuisine";
import { PAIRING_FAMILIES } from "@/lib/meals/data/pairings";
import { normalizedNameKey } from "@/lib/shopping/name-key";

const VALID = new Set<string>(AISLES.map((row) => row.id));

describe("curated section table", () => {
  it("gives every FOOD_DB id exactly one valid section, and nothing else", () => {
    const ids = FOOD_DB.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(VALID.has(SECTION_TABLE[id]), id).toBe(true);
    expect(Object.keys(SECTION_TABLE).sort()).toEqual([...ids].sort());
  });

  it("puts at least 95 % of rows outside other, and at most 26 in other", () => {
    const other = FOOD_DB.filter((row) => SECTION_TABLE[row.id] === "other").length;
    expect(other).toBeLessThanOrEqual(26);
    expect((FOOD_DB.length - other) / FOOD_DB.length).toBeGreaterThanOrEqual(0.95);
  });

  it("shelves a few items as bought", () => {
    const cases: [string, Aisle][] = [
      ["chicken-breast-roasted", "protein"], ["white-rice-cooked", "grains"], ["bagel-plain", "bakery"],
      ["flour-tortilla", "bakery"], ["ketchup", "spices_condiments"], ["potato-chips", "snacks"],
      ["ice-cream-vanilla", "frozen"], ["pizza-pepperoni", "frozen"], ["french-fries", "frozen"],
      ["cheeseburger-fast-food", "other"], ["egg-whole-large", "dairy_eggs"], ["tuna-canned-in-water-light", "pantry"],
    ];
    for (const [id, section] of cases) expect(SECTION_TABLE[id], id).toBe(section);
  });
});

describe("rules after the table", () => {
  it("knows the household keywords", () => {
    for (const name of ["paper towel", "Toilet paper", "dish soap", "laundry detergent", "aluminum foil",
      "plastic wrap", "trash bags", "sponges", "napkins"]) {
      expect(aisleOf({ name }), name).toBe("household");
    }
  });

  it("covers every meal family with a valid section", () => {
    for (const family of [...PAIRING_FAMILIES, ...EXTRA_FAMILIES]) {
      expect(VALID.has(FAMILY_SECTION[family.key]), family.key).toBe(true);
    }
  });

  it("falls back by role: carb grains, fat pantry, protein other", () => {
    expect(aisleOf({ name: "Mystery thing", role: "carb" })).toBe("grains");
    expect(aisleOf({ name: "Mystery thing", role: "fat" })).toBe("pantry");
    expect(aisleOf({ name: "Mystery thing", role: "protein" })).toBe("other");
    expect(aisleOf({ name: "Mystery thing" })).toBe("other");
  });

  it("lets an override beat every default", () => {
    const key = normalizedNameKey("Whole milk");
    const overrides = new Map<string, Aisle>([[key, "snacks"], [normalizedNameKey("Paper towels"), "pantry"],
      [normalizedNameKey("Grilled tofu skewers"), "frozen"], [normalizedNameKey("Mystery"), "bakery"]]);
    expect(aisleOf({ name: "Whole milk", bundledId: "whole-milk", role: "protein" }, overrides)).toBe("snacks");
    expect(aisleOf({ name: "Paper towels" }, overrides)).toBe("pantry");
    expect(aisleOf({ name: "Grilled tofu skewers" }, overrides)).toBe("frozen");
    expect(aisleOf({ name: "Mystery", role: "carb" }, overrides)).toBe("bakery");
  });

  it("keeps separate overrides for Broccoli, frozen and Broccoli, raw", () => {
    const overrides = new Map<string, Aisle>([
      [normalizedNameKey("Broccoli, frozen"), "frozen"], [normalizedNameKey("Broccoli, raw"), "produce"]]);
    expect(aisleOf({ name: "Broccoli, frozen" }, overrides)).toBe("frozen");
    expect(aisleOf({ name: "Broccoli, raw" }, overrides)).toBe("produce");
    expect(aisleOf({ name: "Broccoli, frozen" })).toBe("other");
  });
});

const SAMPLE = "tests/foods/fixtures/section-sample.json";
describe("independent section sample", () => {
  it.skipIf(!existsSync(SAMPLE))("agrees with the table on at least 95 of 100 rows", () => {
    const sample = JSON.parse(readFileSync(SAMPLE, "utf8")) as
      { labels: { id: string; name: string; acceptable: string[] }[] };
    const misses = sample.labels.filter((row) => !row.acceptable.includes(SECTION_TABLE[row.id]));
    if (misses.length) console.log("sample disagreements", misses.map((m) => `${m.id}: ${SECTION_TABLE[m.id]} vs ${m.acceptable}`));
    expect(sample.labels.length - misses.length).toBeGreaterThanOrEqual(Math.min(95, sample.labels.length));
  });
});
