import { describe, expect, it } from "vitest";
import { allergenFacts, checkDraft, checkItem, checkItemWithMarks } from "@/lib/coach/policy";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";

const item = (over: Partial<Parameters<typeof checkItem>[0]> = {}) => ({
  foodRefId: null, name: "mystery bar", grams: 150, allergenTags: [] as string[] | null,
  category: null as string[] | null, onEatsList: true, onAvoidList: false, ...over });
const REF = "3f1b1a2c-0000-4000-8000-000000000009";
const NO_RULES = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] };
const PREGNANT = { ...DEFAULT_PROFILE, avoid_allergens: [], conditions: ["pregnant"] };

describe("checkItem, allergenFacts, checkItemWithMarks, checkDraft", () => {
  it.each([
    [item({ name: "yoghurt", allergenTags: ["dairy"] }), DEFAULT_PROFILE, { verdict: "blocked", reason: "allergen:dairy" }],
    [item({ allergenTags: null, onEatsList: false }), DEFAULT_PROFILE, { verdict: "unverified" }],
    [item({ checkedAllergens: ["gluten", "dairy", "apple"], category: [] }), DEFAULT_PROFILE, { verdict: "allowed" }],
    [item(), DEFAULT_PROFILE, { verdict: "unverified" }],
    [item({ name: "Canned tuna", allergenTags: [] }), PREGNANT, { verdict: "unverified" }],
    [item({ name: "Chicken breast", allergenTags: null, foodBrand: null }), { ...DEFAULT_PROFILE, avoid_allergens: ["dairy"] }, { verdict: "allowed" }],
    [item({ name: "Chicken breast", allergenTags: null, foodBrand: null, packaged: true }), { ...DEFAULT_PROFILE, avoid_allergens: ["dairy"] }, { verdict: "unverified" }],
    [item({ allergenTags: null, category: [], onEatsList: false }), NO_RULES, { verdict: "allowed" }],
    [item({ allergenTags: null, category: null, onEatsList: false }), { ...NO_RULES, banned_categories: ["beans"] }, { verdict: "unverified" }],
    [item({ allergenTags: null, category: [], onEatsList: false }), { ...NO_RULES, avoid_allergens: ["soy"] }, { verdict: "unverified" }],
  ])("checkItem %# -> %o", (food, profile, expected) => expect(checkItem(food, profile)).toMatchObject(expected));

  it("blocks banned category, avoided ref, and Avoid list", () => {
    expect(checkItem(item({ category: ["simple_sugars"] }), DEFAULT_PROFILE).verdict).toBe("blocked");
    expect(checkItem(item({ foodRefId: REF }), { ...DEFAULT_PROFILE, avoid_food_ref_ids: [REF] }).verdict).toBe("blocked");
    expect(checkItem(item({ allergenTags: null, category: [], onEatsList: false, onAvoidList: true }), NO_RULES).verdict).toBe("blocked");
  });

  it("reads brand/packaged facts and returns marks behind unverified verdicts", () => {
    expect(allergenFacts({ brand: "Acme", packaged: true })).toMatchObject({ foodBrand: "Acme", packaged: true });
    expect(allergenFacts({ foodBrand: "Acme", brand: "Other" })).toMatchObject({ foodBrand: "Acme" });
    expect(allergenFacts(undefined)).toMatchObject({ foodBrand: null, packaged: undefined });

    const gap = checkItemWithMarks(item({ allergenTags: null, onEatsList: false }), DEFAULT_PROFILE);
    expect(gap.verdict).toBe("unverified");
    expect("marks" in gap && gap.marks).toContainEqual({ facet: "gluten", source: "floor", outcome: "unknown" });
    expect(checkItemWithMarks(item({ name: "Canned tuna" }), PREGNANT)).toEqual({ verdict: "unverified",
      marks: [{ facet: "tuna_mercury", source: "floor", outcome: "unknown" },
        { facet: "banned_categories", source: "category", outcome: "unknown" }] });
    expect(checkItemWithMarks(item({ checkedAllergens: ["gluten", "dairy", "apple"], category: [] }), DEFAULT_PROFILE)).toEqual({ verdict: "allowed" });
    expect(checkItemWithMarks(item({ checkedAllergens: ["gluten", "dairy", "apple"] }), DEFAULT_PROFILE)).toEqual({
      verdict: "unverified", marks: [{ facet: "banned_categories", source: "category", outcome: "unknown" }] });
  });

  it("checkDraft keeps verdicts, grams, and treats missing evidence as unverified", () => {
    const id1 = "3f1b1a2c-0000-4000-8000-000000000001"; const id2 = "3f1b1a2c-0000-4000-8000-000000000002";
    const s = checkDraft({ draftId: "d1", slot: "meal-2", items: [
      { foodRefId: id1, name: "rice", grams: 150, catalogFoodRevisionId: 11 },
      { foodRefId: id2, name: "yoghurt", grams: 120, catalogFoodRevisionId: 12 }] }, DEFAULT_PROFILE, {
      rice: { foodRefId: id1, allergenTags: [], category: null, onEatsList: true, onAvoidList: false, checkedAllergens: ["gluten", "dairy", "apple"] },
      yoghurt: { foodRefId: id2, allergenTags: ["dairy"], category: null, onEatsList: false, onAvoidList: false } });
    expect(s.map((x) => x.verdict)).toEqual(["allowed", "blocked"]);
    expect(s[1].reason).toBe("allergen:dairy"); expect(s[0].grams).toBe(150);
    expect(checkDraft({ draftId: "d1", slot: "meal-1",
      items: [{ foodRefId: "3f1b1a2c-0000-4000-8000-000000000003", name: "mystery bar", grams: 50, catalogFoodRevisionId: null }] },
    DEFAULT_PROFILE)[0].verdict).toBe("unverified");
    expect(checkDraft({ title: "x", items: [{ foodRefId: null, name: "zorblax loaf", grams: 100 }] } as never, NO_RULES)[0].verdict).toBe("unverified");
  });
});
