import { describe, expect, it } from "vitest";
import { isPregnant, namesUnspecifiedTuna as nut, pregnancyTunaFinding as ptf } from "@/lib/policy/pregnancy-tuna";

type Args = Parameters<typeof ptf>[0];

describe("isPregnant", () => {
  it.each<[string, () => void]>([
    ["free-text pregnancy", () => {
      for (const c of ["pregnant", "Pregnancy", "32 weeks pregnant"]) expect(isPregnant([c])).toBe(true);
    }],
    ["empty or unrelated", () => { for (const c of [undefined, [], ["celiac", "IBS"]]) expect(isPregnant(c)).toBe(false); }],
    ["free-text 'expecting'", () => {
      for (const c of ["expecting", "Expecting our first baby"]) expect(isPregnant([c])).toBe(true);
    }],
    ["active pregnancy dietary profile (G7)", () => {
      expect([isPregnant([], ["halal", "pregnancy"]), isPregnant(undefined, ["lactation", "trying_to_conceive"])])
        .toEqual([true, false]);
      expect(ptf({ conditions: [], profileIds: ["pregnancy"], ingredientsText: "tuna, water, salt" })?.allergen)
        .toBe("tuna_mercury");
    }],
  ])("%s", (_n, fn) => fn());
});

describe("namesUnspecifiedTuna", () => {
  it.each<[string, Array<[string | null, string[] | null | undefined, string?]>, boolean]>([
    ["plain tuna", [["Tuna, water, salt", undefined], ["Canned tuna fish", undefined], [null, ["tuna"]]], true],
    ["species word", [["Skipjack tuna, water, salt", undefined], ["Chunk light tuna in water", undefined],
      ["Albacore tuna, soybean oil", undefined], ["White tuna in oil", undefined]], false],
    ["no tuna", [["Water, rice flour, salt", undefined], [null, ["salmon"]], [null, undefined]], false],
    ["substring tuna", [["Fortuna brand crackers", undefined]], false],
    ["'ahi' specifies species", [["Ahi tuna, soy sauce", undefined]], false],
    ["'ahi' inside 'mahi' does not", [["Tuna and mahi mahi", undefined]], true],
    ["'yellowfin sole' names another fish", [["Tuna and yellowfin sole", undefined]], true],
    ["'white' and 'light' describe another food", ["Tuna white bean salad", "Tuna white-bean salad", "Tuna white cheddar melt",
      "Tuna light mayo wrap", "Tuna light-mayo wrap", "Tuna white & brown rice bowl", "Tuna white and rice", "Tuna white canned bean salad",
      "Egg white tuna wrap", "Egg-white tuna wrap", "Tuna lightmeat"].map((name) => ["Tuna, beans, lemon", undefined, name]), true],
    ["'white' and 'light' after tuna name the kind", ["Tuna white", "Tuna light, salt", "Tuna light in water", "Tuna light canned in water",
      "Tuna light canned", "Tuna light (canned)", "Tuna light packed in water", "Tuna light and water", "Tuna light chunks in water",
      "Tuna white solid in water", "Tuna white albacore in water", "Tuna light skipjack", "Tuna light meat", "Tuna chunk light in water",
      "Tuna albacore in water"].map((text) => [text, undefined]), false],
    ["'yellowfin tuna' clears", [["Yellowfin tuna, water, salt", undefined]], false],
    ["name tuna with brine ingredients", [["Water, salt", [], "Canned tuna"], [null, null, "Tuna"]], true],
    ["name specifies species", [["Water, salt", [], "Albacore tuna"], ["Water, salt", [], "Wild-caught skipjack tuna"]], false],
    ["name merely contains tuna", [[null, null, "Fortuna crackers"]], false],
    ["other-field species does not clear", [["Water, mayonnaise, celery, onion, spices, egg white", [], "Tuna Casserole"]], true],
    ["same-field adjacent species clears", [["White tuna, water, salt", [], "Canned fish"], ["Water, salt", [], "White tuna"]], false],
  ])("%s", (_l, cases, exp) => { for (const [t, tags, name] of cases) expect(nut(t, tags, name)).toBe(exp); });
});

describe("pregnancyTunaFinding", () => {
  it("returns unknown non-checkable finding when pregnant and tuna unspecified", () => {
    const f = ptf({ conditions: ["pregnant"], ingredientsText: "Tuna, water, salt", tags: null });
    expect(f).toMatchObject({ allergen: "tuna_mercury", outcome: "unknown", checkable: false });
    expect(f?.text).not.toMatch(/safe/i);
  });
  it("catches product named 'Canned tuna' with non-tuna ingredients and empty tags", () => {
    expect(ptf({ conditions: ["pregnant"], ingredientsText: "Water, salt", tags: [], foodName: "Canned tuna" }))
      .toMatchObject({ allergen: "tuna_mercury", outcome: "unknown" });
  });
  it.each<[string, Args]>([
    ["not pregnant", { conditions: [], ingredientsText: "Tuna, water, salt", tags: null }],
    ["species specified", { conditions: ["pregnant"], ingredientsText: "Skipjack tuna, water, salt", tags: null }],
    ["no tuna", { conditions: ["pregnant"], ingredientsText: "Chicken, rice, salt", tags: null }],
    ["name specifies species", { conditions: ["pregnant"], ingredientsText: "Water, salt", tags: [], foodName: "Albacore tuna" }],
  ])("is null when %s", (_l, args) => expect(ptf(args)).toBeNull());
});
