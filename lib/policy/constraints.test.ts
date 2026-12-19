import { describe, expect, it } from "vitest";
import { TEST_PROFILE as P } from "@/tests/helpers/constraint-profile";
import { EMPTY_PROFILE, evaluatePolicy, loadProfile, type ConstraintProfile, type PolicyEvidence } from "./constraints";
import { parseCustomRules } from "./custom-rules";
import { reasonFragment, reasonLabel } from "./reason-words";

const ev = (o: Partial<PolicyEvidence> = {}): PolicyEvidence => ({
  foodRefId: null, allergenTags: [], category: null, onEatsList: false, onAvoidList: false, ...o,
});
const CLEARED: Partial<PolicyEvidence> = {
  allergenEvidence: { dairy: { level: "not_listed", labelComplete: true } }, checkedAllergens: ["gluten", "apple"],
};
const withAvoid = { ...P, avoid_food_ref_ids: ["abc-123"] };
const B = (reason: string) => ({ verdict: "blocked", reason });
const [A, U] = [{ verdict: "allowed" }, { verdict: "unverified" }];
const ep = (p: ConstraintProfile, i: Partial<PolicyEvidence> = {}) => evaluatePolicy(p, ev(i));
const FULL: ConstraintProfile = {
  avoid_allergens: ["shellfish"], avoid_food_ref_ids: ["11111111-1111-1111-1111-111111111111"],
  banned_categories: ["fried"], conditions: ["pregnant"],
};
const pregnant: ConstraintProfile = { ...EMPTY_PROFILE, conditions: ["pregnant"] };
const NO_RULES: ConstraintProfile = { ...EMPTY_PROFILE, conditions: [] };
const food = ev({ foodRefId: "cat-1", allergenTags: null, category: [], onEatsList: false });
describe("EMPTY_PROFILE, loadProfile & evaluatePolicy", () => {
  it("EMPTY_PROFILE restricts nothing", () => expect(EMPTY_PROFILE)
    .toEqual({ avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] }));
  it.each<[string, Partial<ConstraintProfile> | null, ConstraintProfile]>([
    ["null", null, EMPTY_PROFILE],
    ["partial", { avoid_allergens: ["gluten"] },
      { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [], conditions: [] }],
    ["full row", FULL, FULL],
  ])("loadProfile: %s", (_n, row, exp) => expect(loadProfile(row)).toEqual(exp));
  it.each<[string, ConstraintProfile, Partial<PolicyEvidence>, Record<string, unknown>]>([
    ["allergen match is case-insensitive", P, { allergenTags: ["Gluten"] }, B("allergen:gluten")],
    ["foodRefId on avoid list blocks", withAvoid, { foodRefId: "abc-123" }, B("avoid_list")],
    ["banned category is case-insensitive", P, { category: ["Simple_Sugars"] }, B("category:Simple_Sugars")],
    ["null allergenTags without Eats is unverified", P, { allergenTags: null }, U],
    ["Eats does not clear an active allergen", P, { allergenTags: null, onEatsList: true }, U],
    ["blocked wins over unverified", withAvoid, { foodRefId: "abc-123", allergenTags: null }, B("avoid_list")],
    ["onAvoidList blocks", P, { onAvoidList: true }, B("avoid_list")],
    ["allergen outranks avoid list", P, { allergenTags: ["gluten"], onAvoidList: true }, B("allergen:gluten")],
    ["avoid list outranks banned category", P, { category: ["simple_sugars"], onAvoidList: true }, B("avoid_list")],
    ["avoid_food_ref_ids outranks avoid list", withAvoid, { foodRefId: "abc-123", onAvoidList: true }, B("avoid_list")],
    ["onAvoidList blocks instead of unverified", P, { allergenTags: null, onAvoidList: true }, B("avoid_list")],
    ["category array blocks on match", P, { category: ["onion_garlic", "beans"] }, B("category:onion_garlic")],
    ["empty category array does not block", P, { category: [], ...CLEARED }, A],
    ["switched-off category stops blocking", { ...P, banned_categories: ["beans"] }, { category: ["onion_garlic"], ...CLEARED }, A],
  ])("%s", (_n, profile, input, exp) => expect(ep(profile, input)).toMatchObject(exp));
  it.each<[string, () => void]>([
    ["no allergen rule lets Eats clear missing evidence", () => expect(
      ep({ ...P, avoid_allergens: [] }, { allergenTags: null, onEatsList: true, category: [] })).toEqual(A)],
    ["legacy empty tag list says Check the label", () => {
      const v = ep(P, { allergenTags: [] });
      expect([v.verdict, v.allergens?.map((f) => f.text)])
        .toEqual(["unverified", ["Check the label for gluten", "Check the label for dairy", "Check the label for apple"]]);
    }],
    ["allowed when every avoided allergen is cleared", () => {
      const v = ep(P, { allergenTags: ["peanut"], category: ["protein"], ...CLEARED });
      expect([v.verdict, v.allergens?.map((f) => f.text)])
        .toEqual(["allowed", ["You checked this label for gluten", "No dairy listed on the label", "You checked this label for apple"]]);
    }],
    ["pregnancy/tuna is unverified for unspecified tuna", () => {
      const v = ep(pregnant, { ingredientsText: "Tuna, water, salt" });
      expect(v.verdict).toBe("unverified");
      expect(v.allergens).toMatchObject([{ allergen: "tuna_mercury", outcome: "unknown" }]);
    }],
    ["pregnancy/tuna allows specified species", () => {
      const v = ep(pregnant, { ingredientsText: "Skipjack tuna, water, salt" });
      expect([v.verdict, v.allergens ?? []]).toEqual(["allowed", []]);
    }],
    ["pregnancy/tuna skipped without pregnancy", () => {
      const v = ep(EMPTY_PROFILE, { ingredientsText: "Tuna, water, salt" });
      expect([v.verdict, v.allergens ?? []]).toEqual(["allowed", []]);
    }],
    ["pregnancy/tuna never blocks", () => expect(ep(pregnant, { ingredientsText: "Tuna, water, salt" }).verdict).not.toBe("blocked")],
    ["no-rules allows catalog food", () => expect([ep(NO_RULES, food), ep(NO_RULES, { ...food, preferenceFlags: [] }).verdict])
      .toEqual([A, "allowed"])],
    ["no-rules + allergen unverified", () => expect(ep({ ...NO_RULES, avoid_allergens: ["peanut"] }, food).verdict).toBe("unverified")],
    ["no-rules + stated condition keeps gate", () => expect(ep({ ...NO_RULES, conditions: ["celiac"] }, food).verdict).toBe("unverified")],
    ["no-rules + missing category keeps gate", () => expect(ep(NO_RULES, { ...food, category: null }).verdict).toBe("unverified")],
    ["unread conditions fail closed", () => expect(ep(EMPTY_PROFILE, food).verdict).toBe("unverified")],
    ["active banned category keeps unknown category unverified", () => {
      const beans = { ...NO_RULES, banned_categories: ["beans"] };
      expect([ep(beans, { ...food, category: null }).verdict, ep(beans, food).verdict]).toEqual(["unverified", "allowed"]);
    }],
    ["Avoid mark and avoided food ref still block", () => {
      expect(ep(NO_RULES, { ...food, onAvoidList: true })).toMatchObject(B("avoid_list"));
      expect(ep({ ...NO_RULES, avoid_food_ref_ids: ["cat-1"] }, food)).toMatchObject(B("avoid_list"));
    }],
    ["banned category blocks and unknown diet facet stays unverified", () => {
      expect(ep({ ...NO_RULES, banned_categories: ["beans"] }, { ...food, category: ["beans"] }).verdict).toBe("blocked");
      expect(ep(NO_RULES, { ...food, foodName: "Mystery stew", preferenceFlags: ["vegan"] }).verdict).not.toBe("allowed");
    }],
  ])("%s", (_n, fn) => fn());
});
describe("custom rules & reason words", () => {
  it("accepts only complete literal rule items", () => {
    const r = { id: crypto.randomUUID(), kind: "ingredient", text: "garlic" };
    expect(parseCustomRules([r])).toEqual([r]);
    for (const bad of [null, {}, { ...r, text: null }, { ...r, kind: "claim" }, { ...r, id: "bad" }, { ...r, extra: true }]) {
      expect(() => parseCustomRules([bad])).toThrow("Invalid stored");
    }
  });
  it.each<[string, Array<[string, string]>, Array<[string, string]>]>([
    ["W2c diet facets", [["facet:meat", "contains meat, which your rules exclude."],
      ["facet:pork", "contains pork, which your rules exclude."],
      ["facet:fish_seafood", "contains fish or seafood, which your rules exclude."],
      ["facet:animal_product", "contains animal products, which your rules exclude."],
      ["facet:alcohol", "contains alcohol, which your rules exclude."]], [["facet:meat", "Meat"], ["facet:beef", "Contains beef"]]],
    ["profile hard rules", [["rule:pork", "contains pork, which your rules exclude."],
      ["rule:contains_dairy", "contains dairy, which your rules exclude."],
      ["rule:custom_ingredient:egg", "matches your rule against egg."]], [["rule:custom_ingredient:egg", "Your rule: egg"]]],
    ["allergen, category and Avoid", [["allergen:tree_nut", "has tree nut, which your rules exclude."],
      ["category:onion_garlic", "is in a category your rules exclude (onion garlic)."],
      ["avoid_list", "is on your Avoid list."]], [["allergen:peanut", "Contains peanut"]]],
  ])("reason words: %s", (_n, frags, labels) => {
    for (const [code, exp] of frags) expect(reasonFragment(code)).toBe(exp);
    for (const [code, exp] of labels) expect(reasonLabel(code)).toBe(exp);
  });
  it("reason words never show an unknown code", () => {
    for (const code of ["facet:new_thing", "rule:new_thing", "weird", undefined]) {
      expect([/:|_/.test(reasonFragment(code)), reasonLabel(code)]).toEqual([false, "Off your rules"]);
    }
    expect(reasonLabel("weird", "Off-plan")).toBe("Off-plan");
  });
});
