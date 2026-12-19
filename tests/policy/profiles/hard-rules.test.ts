import { describe, expect, it } from "vitest";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { activeConfirmedHardMarks, profileFacetOutcome as pfo } from "@/lib/policy/profiles/hard-rules";
import type { RuleItem } from "@/lib/policy/profiles/types";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { policyEv } from "../_helpers";
import { makeRule, PROFILE_NO_ALLERGENS as NO_A, TEST_AS_OF } from "./_helpers";

const rules = (...items: RuleItem[]) => ({ items, asOf: TEST_AS_OF });
const base = policyEv({ allergenTags: [], category: [] });

describe("profileFacetOutcome and confirmed hard rules", () => {
  it("resolves frozen, new, nutrient, allergen and ingredient templates deterministically", () => {
    for (const [f, ev, exp] of [
      ["pork", { ingredientsText: null }, "unknown"], ["pork", { foodName: "Pork chop", ingredientsText: null }, "present"],
      ["pork", { foodName: "Banana", ingredientsText: null }, "absent"],
      ["red_meat", { ingredientsText: "beef, salt, water" }, "present"],
      ["red_meat", { ingredientsText: "chicken, salt" }, "unknown"],
      ["high_mercury_fish", { foodName: "Swordfish steak", ingredientsText: null }, "present"],
      ["high_sodium", { nutrientsPerServing: { sodium: 900 } }, "present"],
      ["high_sodium", { nutrientsPerServing: { sodium: 20 } }, "absent"],
      ["protein_dense", { nutrientsPerServing: { protein: 25, energy_kcal: 120 } }, "present"],
      ["contains_allergen:mustard", { ingredientsText: "mustard seed, oil" }, "present"],
      ["contains_allergen:mustard", { ingredientsText: "oil, salt" }, "unknown"],
      ["contains_ingredient:vinegar", { ingredientsText: "vinegar, salt" }, "present"],
      ["contains_ingredient:vinegar", { ingredientsText: "Water, salt." }, "unknown"],
    ] as const) expect(pfo(f, ev), f).toBe(exp);
    expect(evaluatePolicy(NO_A, { ...base, nutrientsPerServing: { sodium: 1200 },
      profileRules: rules(makeRule("high_sodium", "user_never_salty", { hardBasis: "user_rule" })) }).verdict)
      .toBe("blocked");
  });

  it("enforces active hard rules, drops inactive ones, and preserves allergen-floor precedence", () => {
    const pork = makeRule("pork", "user_never_pork", { hardBasis: "user_rule" });
    const tyra = makeRule("contains_allergen:tyramine", "ex");
    for (const [pr, ev, exp] of [
      [rules(pork), { ingredientsText: "pork, water, salt" }, "blocked"],
      [rules(pork), {}, "unverified"], [rules(pork), { foodName: "Broccoli, steamed" }, "allowed"],
      [rules(pork), { facets: { pork: { p: 0.01, rubricVersion: 1, judgedAt: "" } }, facetAction: "exclude" }, "unverified"],
      [rules(pork), { facets: { pork: { p: 0.99, rubricVersion: 1, judgedAt: "" } }, facetAction: "exclude" }, "unverified"],
      [rules(makeRule("pork", "halal", { hardBasis: "religious" })), { foodName: "Bacon, cooked" }, "blocked"],
      [rules(tyra), { ingredientsText: "aged cheddar tyramine-rich" }, "blocked"],
      [rules(tyra), { ingredientsText: null }, "unverified"], [rules(), {}, "allowed"],
    ] as const) expect(evaluatePolicy(NO_A, { ...base, ...ev, profileRules: pr }).verdict).toBe(exp);

    const aged = { ...base, ingredientsText: "aged cheddar tyramine-rich" };
    expect(evaluatePolicy(NO_A, { ...aged, profileRules: rules(makeRule("contains_allergen:tyramine", "maoi")) }).verdict)
      .toBe("blocked");
    for (const over of [
      { confirmation: "unconfirmed" }, { confirmation: "declined" }, { expiresAt: "2026-09-01T00:00:00Z" },
      { hardBasis: null }, { strength: "limit" },
      { window: "calendar", activeWindows: [{ start: "2026-03-06T00:00:00Z", end: "2026-03-07T00:00:00Z" }] },
    ] as Partial<RuleItem>[]) {
      const res = evaluatePolicy(NO_A, { ...aged, profileRules: rules(makeRule("contains_allergen:tyramine", "maoi", over)) });
      expect(res.verdict).toBe("allowed");
      expect(res.marks ?? []).not.toContainEqual(expect.objectContaining({ source: "profile" }));
    }
    const floored = evaluatePolicy(TEST_PROFILE, { ...base, allergenTags: null, profileRules: rules(pork) });
    expect(floored.verdict).toBe("unverified");
    expect(floored.allergens?.length).toBeGreaterThan(0);
    expect(activeConfirmedHardMarks(rules(makeRule("pork", "a"), makeRule("beef", "b"), makeRule("alcohol", "c")),
      { foodName: "Pork chop" })).toEqual([{ facet: "pork", source: "profile", outcome: "present" }]);
  });
});
