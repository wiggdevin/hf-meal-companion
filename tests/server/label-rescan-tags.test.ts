/** A rescan of the same label keeps its saved food, and a draft never carries more tags than a commit takes. */
import { expect, it } from "vitest";
import type { LabelNutrients } from "@/lib/ai/schemas";
import { labelFoodOf } from "@/lib/server/capture";
import { labelFoodSchema, labelPolicyEvidence, sameLabelFood, type LabelFoodInput } from "@/lib/server/log-label-food";
import { nullPer100g } from "@/tests/capture/_helpers";

const per100g = nullPer100g({ energy_kcal: 320, protein: 20 }) as LabelFoodInput["per100g"];

const scan = (ingredientsText: string, stored: string[], oldText = ingredientsText) => {
  const label = { name: "Synthetic bake", per100g, ingredientsText, allergenTags: [] };
  const row = { id: "uf-1", name: label.name, brand: null, per_100g: per100g, ingredients_text: oldText, allergen_tags: stored };
  const read = labelPolicyEvidence(label).allergenTags;
  return { read, same: sameLabelFood(label, read, row) };
};
// The last two are the same text once normalized: the corrected scan reads a word the saved row was not tagged for.
const newlyRead: [string, string, string?][] = [
  ["Rice flour, halloumi, salt.", "dairy"], ["Rice flour, provolone, salt.", "dairy"],
  ["Water, sugar, salt. Contains soy milk egg.", "dairy"],
  ["Water, sugar, fish.", "fish", "Water, sugar, \ufb01sh."],
  ["Water, sugar, milk.", "dairy", "Water, sugar, \uff4d\uff49\uff4c\uff4b."],
];

it.each(newlyRead)("a rescan of %j that adds %s to the stored tags makes another food", (text, tag, oldText) => {
  const { read, same } = scan(text, [], oldText);
  expect(read).toContain(tag);
  expect(same).toBe(false);
});

it.each(newlyRead)("a rescan of %j keeps the saved food when %s and the rest are stored", (text, _tag, oldText) => {
  expect(scan(text, scan(text, []).read, oldText).same).toBe(true);
});

it.each([
  ["Rice flour, salt.", "dairy"], ["Rice flour, mustard, salt.", "mustard"],
])("a tag the commit does not read from %j still makes another food", (ingredientsText, tag) => {
  const label = { name: "Synthetic bake", per100g, ingredientsText, allergenTags: [tag] };
  const row = { id: "uf-1", name: label.name, brand: null, per_100g: per100g, ingredients_text: label.ingredientsText, allergen_tags: [] };
  expect(sameLabelFood(label, labelPolicyEvidence(label).allergenTags, row)).toBe(false);
});

// Two scans with the same words: only a list of ingredients can say that both are the same recipe.
const twice = (text: string) => scan(text, scan(text, []).read).same;
it.each([
  "Contains: milk", "Contains: milk.", "Contains milk, soy.", "CONTAINS: MILK,\nSOY", "(Contains milk)", "May contain nuts",
  "MAY CONTAIN\nTREE NUTS", "This product may contain traces of nuts.", "Allergens: milk", "Food allergens: milk, 1.5% soy",
  "Allergy advice: contains wheat", "Allergy advice: for allergens, see ingredients in bold.", "For allergens, see ingredients in bold.",
  "Made in a facility that also processes nuts", "MANUFACTURED AND PACKED\nIN A FACTORY THAT HANDLES MILK.",
  "Produced on shared equipment with peanuts", "Not suitable for people with a milk allergy.", "Ingredients:", "Ingredients: ", "Ingredients: contains milk",
  "Ingredients:\nContains: milk.\nMay contain nuts.\nMade in a facility that also processes wheat.", "\uff23ontains: milk", ".",
  "This product has been manufactured in a facility that also processes nuts.", "Our products are made in a factory that handles nuts",
  "Baked in a facility that also processes nuts.", "Manufactured and/or packed on lines that handle milk", "Our facility also handles nuts.",
  "Made with shared equipment.", "Trace amounts of nuts.", "May not be suitable for people with a nut allergy.", "Nut allergy advice: contains nuts",
  "Contains: milk. Suitable for vegetarians.", "Please note: may contain nuts", "Ingredients list: contains milk", "No allergens",
])("two labels that both read only %j are two foods", (text) => {
  expect(twice(text)).toBe(false);
});

it.each([
  "Peanuts", "Milk", "Ingredients: milk.", "Peanuts\nContains: peanuts", "Almonds. May contain other nuts.", "Processed cheese",
  "Oats, honey. Contains: oats.", "Water, natural flavor (contains milk), salt", "Peanuts. Made in a facility that also processes milk.",
  "Contains: milk. Ingredients: skim milk, salt", "Contains: milk\nIngredients: skim milk, salt", "Contains: milk. Skim milk, salt.",
  "Rice flour, salt\nAllergy advice: may contain nuts", "Milk made in small batches", "Cocoa processed with alkali", "Tuna packed in water",
  "Flaxseed\nPacked in a facility that also handles nuts", "Peanuts\nMade with shared equipment", "Roasted peanuts", "Baked beans", "Mixed nuts",
  "Trace minerals, salt", "Peanuts\nNot suitable for people with a nut allergy", "Oats\nNut allergy advice: may contain nuts",
])("a second scan of the list %j keeps the saved food", (text) => {
  expect(twice(text)).toBe(true);
});

const card = (others: number) => {
  const avoided = Array.from({ length: others }, (_, i) => `custom${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`);
  const text = `Rice, halloumi, ${avoided.join(", ")}.`;
  const profile = { avoid_allergens: [...avoided, "dairy"], avoid_food_ref_ids: [], banned_categories: [] };
  const label = { name: "Synthetic bake", servingGrams: 40, per100g, ingredientsText: text } as LabelNutrients;
  return { avoided, body: labelFoodOf(label, profile)! };
};

it("drops only tags the commit reads again when the draft has too many", () => {
  const { avoided, body } = card(30);
  expect(labelFoodSchema.safeParse(body).success).toBe(true);
  expect(body.allergenTags).toEqual(expect.arrayContaining(avoided));
  expect(labelPolicyEvidence(body as LabelFoodInput).allergenTags).toContain("dairy");
});

it("keeps every tag the commit cannot read again, over the limit or not", () => {
  const { avoided, body } = card(31);
  expect(body.allergenTags).toEqual(expect.arrayContaining(avoided));
  expect(labelFoodSchema.safeParse(body).success).toBe(false);
});
