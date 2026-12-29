/** Low FODMAP reads onion, garlic and beans in the ingredient list too, with the powder and salt forms. */
import { expect, it } from "vitest";
import { evaluatePolicy, type PolicyEvidence } from "@/lib/policy/constraints";
import { profileFacetOutcome } from "@/lib/policy/profiles/hard-rules";

const verdict = (ingredientsText: string | null, category: string[] | null = [], foodName = "Seasoning blend") =>
  evaluatePolicy(
    { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] },
    { foodRefId: "f", foodName, allergenTags: [], category, onEatsList: false, onAvoidList: false,
      ingredientsText, preferenceFlags: ["low_fodmap"] } as PolicyEvidence,
  ).verdict;

it.each([
  "Salt, garlic powder, paprika.", "Salt, onion powder.", "Paprika, garlic salt.", "Granulated onion, salt.",
  "Spices (dehydrated garlic granules), salt.", "Water, chickpeas, salt.", "Water, onion, salt.",
])("blocks: %s", (list) => {
  expect(verdict(list)).toBe("blocked");
  expect(verdict(list, null)).toBe("blocked");
});

it.each(["Spices, garlic powder", "Onion powder", "Garlic salt", "Seasoning, granulated garlic"])("blocks the powder that is named: %s", (name) => {
  expect(verdict(null, [], name)).toBe("blocked");
});

it("reads the list for a profile rule on the same facet", () => {
  for (const facet of ["onion_garlic", "beans"]) {
    const ingredientsText = facet === "beans" ? "Lentils, salt." : "Salt, garlic powder.";
    expect(profileFacetOutcome(facet, { foodName: "Blend", ingredientsText, category: [] })).toBe("present");
  }
});

it.each(["Salt, paprika.", "Water, soybean oil, salt."])("keeps the verdict for: %s", (list) => {
  expect(verdict(list)).toBe("allowed");
  expect(verdict(list, null)).toBe("unverified");
});
