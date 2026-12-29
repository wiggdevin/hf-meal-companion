/** A ban on onion and garlic or on beans reads the ingredient list, not only the name and the stored categories. */
import { expect, it } from "vitest";
import { evaluatePolicy, type PolicyEvidence } from "@/lib/policy/constraints";

const verdict = (banned: string, ingredientsText: string, category: string[] | null = [], foodName = "Synthetic sauce") =>
  evaluatePolicy(
    { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [banned], conditions: [] },
    { foodRefId: "f", foodName, allergenTags: [], category, onEatsList: false, onAvoidList: false, ingredientsText } as PolicyEvidence,
  );

it.each([
  ["beans", "Water, soybeans, garlic, salt."],
  ["beans", "Sauce (soybean oil, black beans)."],
  ["beans", "Water, black beans in vegetable oil (soybean), salt."],
  ["beans", "Chili (water, vanilla, pinto beans)."],
  ["beans", "Water, black beans in soybean oil."],
  ["beans", "Water, yellow split\npeas, salt."],
  ["beans", "Water, pinto beans with green beans, salt."],
  ["onion_garlic", "Water, garlic, salt."],
  ["onion_garlic", "Seasoning (garlic, salt)."],
  ["onion_garlic", "Water, onion and garlic powder."],
  ["onion_garlic", `${"Water, ".repeat(60)}shallots.`],
])("blocks a %s ban on: %s", (banned, list) => {
  expect(verdict(banned, list)).toMatchObject({ verdict: "blocked", reason: `category:${banned}` });
  expect(verdict(banned, list, null)).toMatchObject({ verdict: "blocked", reason: `category:${banned}` });
});

// Held on the safe side: the reader does not judge "no ..." and takes a bean gum for a bean, as a food's name does.
// An oil written in a form that the reader does not know is held too.
it.each([["beans", "Cream, locust bean gum."], ["onion_garlic", "Tomato. Contains no onion or garlic."],
  ["beans", "Water, vegetable oil (soybean, canola and/or sunflower oil)."], ["beans", "Soybean, canola oil."]])("holds a %s ban on: %s", (banned, list) => {
  expect(verdict(banned, list).verdict).toBe("blocked");
});

it.each([
  ["beans", "Water, soybean oil, salt."],
  ["beans", "Cocoa, soy lecithin, vanilla bean."],
  ["beans", "Water, vegetable oil (soybean, canola), salt."],
  ["beans", "Water, soybean and/or canola oil, salt."],
  ["onion_garlic", "Water, salt, natural flavors."],
  // The category leaves powder out, as it does for a food's name. Low FODMAP holds it.
  ["onion_garlic", "Water, garlic powder."],
  ["simple_sugars", "Water, honey, salt."],
  ["raw_leafy_greens", "Water, spinach, salt."],
])("does not add a %s ban for: %s", (banned, list) => {
  expect(verdict(banned, list).verdict).toBe("allowed");
});
