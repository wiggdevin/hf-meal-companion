/** A photographed label is read with the same allergen words as every other food. */
import { expect, it } from "vitest";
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

it.each([
  ["dairy", "Cocoa butter, sugar, salt.", "allowed", "absent", []],
  ["dairy", "Cocoa mass, sugar, cocoa butter.", "unverified", "unknown", []],
  ["dairy", "Coconut milk, rice, salt.", "allowed", "absent", []],
  ["gluten", "Gluten-free oats, honey.", "unverified", "unknown", []],
  ["dairy", "Cocoa mass, sugar, cocoa butter, milk powder.", "blocked", "present", ["dairy"]],
  ["dairy", "Coconut milk, rice. May contain milk.", "blocked", "present", ["dairy"]],
  ["dairy", "Coconut milk (contains caseinate)", "blocked", "present", ["dairy"]],
  ["dairy", "Cocoa butter, may contain milk", "blocked", "present", ["dairy"]],
  ["dairy", "Sugar, rice, salt. Contains soy milk egg", "blocked", "present", ["dairy"]],
  ["dairy", "Rice, almond milk chocolate, salt.", "blocked", "present", ["dairy"]],
  ["dairy", "Goat milk, salt.", "blocked", "present", ["dairy"]],
  ["dairy", "Tomato, mozzarella, basil.", "blocked", "present", ["dairy"]],
  ["gluten", "Gluten-free oats, barley malt.", "blocked", "present", ["gluten"]],
])("%s in %s: %s", async (allergen, text, verdict, outcome, tags) => {
  expect(await read(allergen, text)).toEqual([verdict, outcome, tags]);
});
