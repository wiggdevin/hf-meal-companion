/** The end of a food's name and the start of its label are two texts: together they never form a phrase that hides a word. */
import { expect, it } from "vitest";
import { EMPTY_PROFILE, evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { policyEv } from "./_helpers";
import { makeRule } from "./profiles/_helpers";

const verdict = (facet: string, foodName: string, ingredientsText: string) => {
  const profileRules: ConstraintProfile["profileRules"] = { asOf: new Date("2026-09-25T00:00:00.000Z"),
    items: [makeRule(facet, "p", { hardBasis: "religious", evidenceStrength: null })] };
  return evaluatePolicy({ ...EMPTY_PROFILE, profileRules }, policyEv({ foodRefId: "f1", allergenTags: [], category: [],
    onEatsList: true, foodName, ingredientsText, ingredientsTextIsLabel: true, profileRules })).verdict;
};

it.each([
  ["alcohol", "Beef stew with red wine", "Vinegar, beef, onion, salt, water."], // not "wine vinegar"
  ["alcohol", "Candied ginger without sugar", "Alcohol, ginger, water."], // not "sugar alcohol"
  ["beef", "Pasta with beef", "Tomatoes, wheat flour, water."], // not "beef tomatoes"
  ["meat", "Lentils with duck", "Sauce, lentils, water."], // not "duck sauce"
  ["tyramine_rich", "Bagel with cream", "Cheese, wheat flour, salt."], // not "cream cheese"
  ["mollusc", "Smoked oyster", "Mushrooms, sunflower oil, salt."], // not "oyster mushrooms"
])("%s: %s + %s is blocked", (facet, name, label) => {
  expect(verdict(facet, name, label)).toBe("blocked");
});

it("control: a phrase inside one text still counts as that phrase", () => {
  expect(verdict("alcohol", "Red wine vinegar", "Water, salt, sugar.")).toBe("allowed");
  expect(verdict("alcohol", "Salad dressing", "Red wine vinegar, olive oil, salt.")).toBe("unverified");
  expect(verdict("tyramine_rich", "Cream cheese", "Water, sugar, salt.")).toBe("unverified");
  expect(verdict("mollusc", "Oyster mushrooms", "Water, sugar, salt.")).toBe("unverified");
  expect(verdict("high_mercury_fish", "Tuna, canned", "Light tuna, water, salt.")).toBe("unverified"); // only together "canned light tuna"
  expect(verdict("high_mercury_fish", "Beans, canned", "Tuna, beans, salt.")).toBe("unverified"); // only together "canned tuna"
  expect(verdict("high_mercury_fish", "Tuna salad", "Skipjack tuna, water, salt.")).toBe("allowed"); // the label names the kind
  expect(verdict("high_mercury_fish", "Skipjack tuna", "Tuna, water, salt.")).toBe("allowed"); // the name does
  expect(verdict("unpasteurized", "Cheddar, raw", "Milk, salt.")).toBe("blocked"); // together they name raw milk
});
