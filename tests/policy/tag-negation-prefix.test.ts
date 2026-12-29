/** A tag is matched as written and as one food's name, never by a word found inside it. */
import { expect, it } from "vitest";
import { allergenFinding, deriveEvidence, labelEvidence } from "@/lib/policy/allergens";
import { evaluatePolicy } from "@/lib/policy/constraints";

const level = (allergen: string, tag: string) =>
  deriveEvidence(allergen, { ingredientsText: "Water, sugar, salt.", labelComplete: true, tags: [tag] }).level;

it.each(["en:mustard", "en:lupin"])("a saved check does not clear the tag %s avoided by that name", (name) => {
  expect(allergenFinding(name, { tags: [name], ingredientsText: "Water, sugar, salt.", userChecked: true }).outcome).toBe("present");
});

it.each([
  ["shellfish", "en:oyster-mushrooms"], ["dairy", "dairy-free alternative"], ["dairy", "non-dairy"],
])("%s is not listed for the tag %s", (allergen, tag) => expect(level(allergen, tag)).toBe("not_listed"));

it.each([["tree-nut", "tree-nuts"], ["lupin", "en:lupins"]])("%s is listed for the tag %s", (allergen, tag) =>
  expect(level(allergen, tag)).toBe("listed"));

it.each(["Contains oat milk (oats, salt).", "Contains oat milk (oats).", "May contain oat milk (oats and salt)."])(
  "%j stays a plant milk", (statement) => {
    expect(labelEvidence(["dairy"], `Water, sugar, salt. ${statement}`).dairy.level).toBe("not_listed");
  });

/** Words added to the allergen lists must not drop a declared allergen from a custom rule. */
it.each([
  ["dairy", "Provolone", "milk"], ["dairy", "Provolone", "cheese"], ["fish", "Grilled mahi", "fish"],
])("stored %s on %s still holds the rule %s", (key, foodName, text) => {
  expect(evaluatePolicy({ avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [],
    custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text }] }, {
    foodRefId: "ref-1", allergenTags: [], category: null, onEatsList: false, onAvoidList: false, foodName,
    ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true,
    allergenEvidence: { [key]: { level: "listed", labelComplete: true } },
  }).verdict).toBe("unverified");
});
