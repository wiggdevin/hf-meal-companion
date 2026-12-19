/** W106: rubric v2 fixes are staged, not yet asked by the warm job. */
import { describe, expect, it } from "vitest";
import { facetQuestions, RUBRIC_VERSION, STAGED_RUBRIC_FIXES, STAGED_RUBRIC_VERSION } from "@/lib/foods/facet-questions";
import { FACET_THRESHOLD_RUBRIC_VERSION } from "@/lib/foods/facet-thresholds";
import { FACETS } from "@/lib/foods/facet-vocabulary";

const text = (f: keyof typeof STAGED_RUBRIC_FIXES) => {
  const r = STAGED_RUBRIC_FIXES[f]!; return `${r.instructions} ${r.criteria.true} ${r.criteria.false}`.toLowerCase();
};

describe("staged rubric v2 (W106)", () => {
  it("stays staged, matches threshold version, touches only mapped facets, and carries §5.4 fixes", () => {
    expect([STAGED_RUBRIC_VERSION, RUBRIC_VERSION]).toEqual([RUBRIC_VERSION + 1, FACET_THRESHOLD_RUBRIC_VERSION]);
    const food = { name: "Oat bar" };
    expect(facetQuestions(food, FACETS)).not.toEqual(facetQuestions(food, FACETS, "staged"));
    for (const f of FACETS) {
      if (!(f in STAGED_RUBRIC_FIXES)) expect(facetQuestions(food, [f], "staged"), f).toEqual(facetQuestions(food, [f]));
    }
    expect(Object.keys(STAGED_RUBRIC_FIXES).sort())
      .toEqual(["alcohol", "contains_dairy", "contains_egg", "contains_gluten", "contains_tree_nut"]);
    for (const [f, patterns] of [
      ["contains_gluten", [/oats not labelled gluten-free/, /brewer's yeast/, /malt/]],
      ["contains_dairy", [/lactose-free/, /goat/, /sheep/]], ["contains_egg", [/duck/, /quail/]],
      ["contains_tree_nut", [/coconut alone is false/, /pine nut/]], ["alcohol", [/non-alcoholic/, /vanilla extract/]],
    ] as const) for (const p of patterns) expect(text(f)).toMatch(p);
  });
});
