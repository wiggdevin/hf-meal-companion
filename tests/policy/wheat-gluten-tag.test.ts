/** A "gluten" tag holds a wheat allergy unless the label names the other grain. */
import { expect, it } from "vitest";
import { labelFindings, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { evaluatePolicy } from "@/lib/policy/constraints";

const verdict = (ingredientsText: string | null, tag: string, more: { foodName?: string; stored?: boolean } = {}) => {
  const stored: Record<string, StoredAllergenEvidence> = { wheat: { level: "not_listed", labelComplete: true } };
  return evaluatePolicy({ avoid_allergens: ["wheat"], avoid_food_ref_ids: [], banned_categories: [] }, {
    foodRefId: "ref-1", allergenTags: [tag], category: null, onEatsList: false, onAvoidList: false,
    ingredientsText, foodName: more.foodName, ...(more.stored ? { allergenEvidence: stored } : {}),
  }).verdict;
};

it.each(["gluten", "en:gluten"])("tag %s holds wheat", (tag) => {
  expect(verdict("Water, rice, salt.", tag)).toBe("unverified");
  expect(verdict("Water, rice, salt.", tag, { stored: true })).toBe("unverified");
  expect(verdict(null, tag, { stored: true })).toBe("unverified");
  expect(verdict("Water, rice, salt.", tag, { foodName: "Rice" })).toBe("unverified");
});
it.each(["Water, oats, salt.", "Water, barley, salt.", "Water, rye, salt."])("%j explains the tag", (text) => {
  expect(verdict(text, "gluten")).toBe("allowed");
});
it("holds on the label card as well", () => {
  expect(labelFindings(["wheat"], "Water, rice, salt.", undefined, undefined, ["gluten"])[0].outcome).toBe("unknown");
});
it("does not let a plain food name clear the tag", () => {
  expect(verdict(null, "gluten", { foodName: "Rice" })).toBe("unverified");
});
