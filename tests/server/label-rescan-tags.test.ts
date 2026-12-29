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
