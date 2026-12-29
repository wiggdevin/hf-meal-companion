/** A ban on onion and garlic holds their powder, granule, salt and flavour forms too. */
import { expect, it } from "vitest";
import { evaluatePolicy, type PolicyEvidence } from "@/lib/policy/constraints";

const verdict = (foodName: string, ingredientsText: string | null = null, category: string[] | null = [], banned = "onion_garlic") =>
  evaluatePolicy(
    { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [banned], conditions: [] },
    { foodRefId: "f", foodName, allergenTags: [], category, onEatsList: false, onAvoidList: false, ingredientsText } as PolicyEvidence,
  ).verdict;

it.each([
  "Garlic powder", "Onion powder", "Garlic salt", "Spices, garlic powder", "Garlic, granulated", "Onion granules",
  "Onion flavoured crisps", "Snacks, corn-based, extruded, onion-flavor", "Crackers with garlic flavouring", "Sea salt and chive crackers",
  "Unflavored garlic powder", "Unflavoured onion powder", "Garlic Granule Seasoning", "Onion granule blend",
  "GarlicPowder (dried garlic)", "Organic OnionPowder", "Nonflavored garlic powder", "Garlic granulate", "Garlic salts",
])("blocks the food named: %s", (name) => {
  expect(verdict(name)).toBe("blocked");
  expect(verdict(name, null, null)).toBe("blocked");
});

it.each([
  "Water, garlic powder.", "Salt, onion powder.", "Granulated onion, salt.", "Spices (dehydrated garlic granules).",
  "Paprika, garlic salt.", "Water, natural garlic flavor.", "Water, onion flavouring.",
  "Salt, unflavored garlic powder.", "Water, onion granule.",
])("blocks the list: %s", (list) => {
  expect(verdict("Synthetic blend", list)).toBe("blocked");
});

it.each(["Water, salt, natural flavors.", "Chili powder, salt."])("keeps the verdict for the list: %s", (list) => {
  expect(verdict("Synthetic blend", list)).toBe("allowed");
});

it("still holds a joined powder spelling under low FODMAP", () => {
  expect(evaluatePolicy(
    { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] },
    { foodRefId: "f", foodName: "GarlicPowder (dried garlic)", allergenTags: [], category: [], onEatsList: false, onAvoidList: false,
      preferenceFlags: ["low_fodmap"] } as PolicyEvidence,
  ).verdict).toBe("blocked");
});

it("leaves a ban on beans as it was", () => {
  expect(verdict("Synthetic blend", "Water, black bean flavor.", [], "beans")).toBe("blocked");
  expect(verdict("Garlic powder", null, [], "beans")).toBe("allowed");
});
