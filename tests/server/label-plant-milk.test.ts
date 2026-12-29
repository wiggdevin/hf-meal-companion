/** A photographed label is read with the same allergen words as every other food. */
import { expect, it } from "vitest";
import { allergenTagsFromIngredients } from "@/lib/capture/propose";
import type { LabelNutrients } from "@/lib/ai/schemas";
import { groundItem, labelFoodOf } from "@/lib/server/capture";
import { rowsClient } from "./_ports_helpers";

const read = async (allergen: string, ingredientsText: string) => {
  const profile = { avoid_allergens: [allergen], avoid_food_ref_ids: [], banned_categories: [] };
  const label = { name: "Synthetic bar", servingGrams: 40, per100g: { energy_kcal: 400 }, ingredientsText } as LabelNutrients;
  const none = (async () => ({ hits: [], queryClass: "generic", catalogVersion: "v1", autoResolve: null })) as never;
  const res = await groundItem(rowsClient({}, async () => ({ data: "ref-1", error: null })), "u1",
    { label: label.name, grams: 40, qty: 1, unit: "whole", confidence: 0.9 }, label, profile, none);
  const card = labelFoodOf(label, profile, res.storedEvidence, res.checkedAllergens, res.allergenTags);
  return [res.verdict.verdict, card?.allergenWarnings?.find((w) => w.allergen === allergen)?.outcome, card?.allergenTags];
};

const BLOCKED = ["blocked", "present"], CLEARED = ["allowed", "absent", []], OPEN = ["unverified", "unknown", []];

it.each([
  ["dairy", "Cocoa butter, sugar, salt.", CLEARED],
  ["dairy", "Cocoa mass, sugar, cocoa butter.", OPEN],
  ["dairy", "Coconut milk, rice, salt.", CLEARED],
  ["dairy", "Water, rice milk, salt.", CLEARED],
  ["dairy", "Rice, coconut milk (coconut extract 60%, water), salt.", OPEN],
  ["dairy", "Rice, sauce (water, coconut milk), salt.", OPEN],
  ["dairy", "Sugar, cream of tartar, salt.", OPEN],
  ["dairy", "Sugar, cocoa processed with alkali, coconut milk, salt.", OPEN],
  ["gluten", "Gluten-free oats, honey.", OPEN],
  ["gluten", "Non-GMO, gluten free oats, honey.", OPEN],
  ["gluten", "Rice, salt. Unsuitable for vegans, suitable for gluten-free diets.", OPEN],
  ["gluten", "Rice, salt. Unsuitable for nut allergy sufferers, gluten free.", OPEN],
  ["gluten", "Rice, salt. Unsuitable for vegans but suitable for gluten-free diets.", OPEN],
  ["gluten", "Rice, salt. Unsuitable for children under 3 years\nGluten free", OPEN],
])("%s in %s is not named", async (allergen, text, expected) => {
  expect(await read(allergen, text)).toEqual(expected);
});

it.each([
  "Cocoa mass, sugar, cocoa butter, milk powder.", "Coconut milk, rice. May contain milk.", "Coconut milk (contains caseinate)",
  "Cocoa butter, may contain milk", "Goat milk, salt.", "Tomato, mozzarella, basil.",
  // A comma that is lost before "milk", "butter" or "cream".
  "Sugar, brown rice MILK (skim), salt.", "Sugar, rice MILK (from cows), salt.", "Sugar, rice milk (whole), salt.", "Sugar, rice milk (60%), salt.",
  "Sugar, rice milk (goat, water), salt.", "Sugar, brown rice milk powder, salt.", "Sugar, rice milk solids, salt.", "Sugar, rice milk 3.5% fat, salt.",
  "Rice, almond milk chocolate, salt.", "Rice, almond MILK Chocolate, salt.", "Sugar, almond milk\nchocolate, salt.", "Sugar, cocoa butterfat, salt.",
  "Sugar, cocoa butter (salted), salt.", "Rice, coconut cream (pasteurized), salt.",
])("dairy in %s is named", async (text) => {
  expect(await read("dairy", text)).toEqual([...BLOCKED, ["dairy"]]);
});

it.each([
  "Contains", "Contain", "May contain", "Containing", "Allergens:", "Allergen", "Allergy advice:", "Allergy information:", "Advice:", "Traces of", "May have trace",
  "Made on shared equipment with", "Shared line with", "Made on equipment with", "Made in a facility with", "Made in a factory with", "Our bakery handles", "Our bakery also processes",
  "Processed with", "Contains 0.5%", "CONTAINS",
])("milk stands on its own in a statement: %s soy milk", async (opening) => {
  for (const rest of ["soy milk.", "soy milk egg"]) {
    expect(await read("dairy", `Sugar, rice, salt. ${opening} ${rest}`)).toEqual([...BLOCKED, ["dairy"]]);
  }
});

it.each([
  "Gluten-free oats, barley malt.", "Water, vital gluten free-range eggs, salt.", "Water, vital gluten free range eggs, salt.", "Water, vital gluten freeze-dried egg, salt.",
  "Oats, honey. This product is not gluten free.", "Oats, honey. Not gluten-free.", "Oats, honey. May not be gluten free.", "Oats, honey. This isn't gluten free.",
  "Oats, honey. Cannot be called gluten free.", "Oats, honey. Non gluten free.", "Oats, honey. Never gluten-free.", "Oats, honey. NOT GLUTEN FREE.",
  "Oats, honey. Unsuitable for gluten-free diets.", "Oats, honey. Unsuitable for people on a gluten-free or wheat-free diet.", "Oats, honey. UNSUITABLE FOR A GLUTEN FREE DIET.",
  // The statement wraps over two lines of the label.
  "Oats, honey. Unsuitable for people on a\ngluten-free diet.", "Oats, honey. Unsuitable for people with coeliac disease or\r\non a gluten-free diet.",
  "Oats, honey. UNSUITABLE FOR PEOPLE\nON A GLUTEN FREE DIET.", "Oats, honey. Unsuitable for\n gluten-free diets.", "Oats, honey. Unsuitable for people who follow\nor need a gluten-free diet.",
  "Oats, honey. Unsuitable\nfor gluten-free diets.", "Oats, honey. Unsuitable for people following\na gluten-free diet.",
])("gluten in %s is named", async (text) => {
  expect(await read("gluten", text)).toEqual([...BLOCKED, ["gluten"]]);
});

it("reads a long run of joining words over many lines quickly", () => {
  const started = performance.now();
  allergenTagsFromIngredients(`Unsuitable for ${"or\non ".repeat(26)}x`);
  expect(performance.now() - started).toBeLessThan(500);
});
