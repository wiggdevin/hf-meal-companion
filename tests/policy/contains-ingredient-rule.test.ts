/** W105: contains_ingredient:<description> hard rule blocks matching names/text and never clears on silence or Jev. */
import { describe, expect, it } from "vitest";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { ingredientTerms, profileFacetOutcome } from "@/lib/policy/profiles/hard-rules";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { policyEv } from "./_helpers";
import { makeRule } from "./profiles/_helpers";

const NO_ALLERGENS = { ...TEST_PROFILE, avoid_allergens: [] };
const verdict = (facet: string, extra: Record<string, unknown>) =>
  evaluatePolicy(NO_ALLERGENS, policyEv({
    allergenTags: [], category: [], onEatsList: true,
    profileRules: { items: [makeRule(facet, "user_rule", { hardBasis: "user_rule" })],
      asOf: new Date("2026-10-17T12:00:00Z") }, ...extra,
  })).verdict;

describe("contains_ingredient hard rules", () => {
  it("parses prose descriptions, blocks whole-word matches, and fails closed on silence/Jev", () => {
    for (const [desc, terms] of [
      ["mushroom", ["mushroom"]],
      ["legume (beans, lentils, chickpeas, peas)", ["legume", "beans", "lentils", "chickpeas", "peas"]],
      ["wine, beer, spirits, liqueur or cooking wine (including cooked-off)",
        ["wine", "beer", "spirits", "liqueur", "cooking wine"]],
      ["dairy other than ghee/clarified butter", ["dairy"]],
      ["any added sugar or syrup", ["sugar", "syrup"]], ["animal rennet", ["animal rennet"]],
    ] as const) expect(ingredientTerms(desc)).toEqual(terms);
    expect(verdict("contains_ingredient:mushroom", { foodName: "Risotto", ingredientsText: "Rice, mushrooms, salt." }))
      .toBe("blocked");
    expect(verdict("contains_ingredient:legume (beans, lentils, chickpeas, peas)", { foodName: "Chickpea curry" }))
      .toBe("blocked");
    expect(verdict("contains_ingredient:vinegar", { foodName: "Pickles",
      ingredientsText: "Cucumbers, distilled vinegar, salt." })).toBe("blocked");
    for (const [f, foodName] of [
      ["contains_ingredient:oat", "Goat cheese"], ["contains_ingredient:pea", "Peanut butter"],
      ["contains_ingredient:dairy other than ghee/clarified butter", "Ghee"],
    ]) expect(profileFacetOutcome(f, { foodName })).toBe("unknown");
    for (const extra of [
      { foodName: "Rice", ingredientsText: "Rice, water, salt." },
      { foodName: "Mystery bar", ingredientsText: null }, { foodName: "Banana" },
      { foodName: "Soup", facets: { "contains_ingredient:mushroom": { p: 0.99, rubricVersion: 1, judgedAt: "" } } },
      { foodName: "Soup", facets: { "contains_ingredient:mushroom": { p: 0.01, rubricVersion: 1, judgedAt: "" } } },
    ]) expect(verdict("contains_ingredient:mushroom", extra)).toBe("unverified");
  });
});
