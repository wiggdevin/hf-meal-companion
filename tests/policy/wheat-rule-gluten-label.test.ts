/** A custom wheat rule is not cleared by a label that says only "gluten". */
import { expect, it } from "vitest";
import { evaluatePolicy } from "@/lib/policy/constraints";

const verdict = (rule: string, ingredientsText: string) => evaluatePolicy({
  avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [],
  custom_rules: [{ id: "00000000-0000-4000-8000-000000000001", kind: "ingredient", text: rule }],
}, {
  foodRefId: "ref-1", allergenTags: [], category: null, onEatsList: false, onAvoidList: false,
  ingredientsText, ingredientsTextIsLabel: true,
}).verdict;

it.each(["wheat", "no wheat", "grain"])("rule %j stays unverified", (rule) => {
  expect(verdict(rule, "Water, gluten, salt.")).toBe("unverified");
});
it("a label that names the grain still clears it", () => {
  expect(verdict("wheat", "Water, corn gluten, salt.")).toBe("allowed");
});
