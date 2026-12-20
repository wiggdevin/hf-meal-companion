/** Hard exclusions fail closed: unverified when evidence cannot prove absence (audit 2026-12-08). */
import { describe, expect, it } from "vitest";
import { checkItem } from "@/lib/coach/policy";
import { admitUniverse } from "@/lib/foods/world/admission";
import { textNames } from "@/lib/policy/allergens";
import { evaluatePolicy, loadProfile, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { normalizeRuleText } from "@/lib/policy/custom-rules";
import { FOOD_GROUPS, provenDifferentFood } from "@/lib/policy/food-identity";
import { isCompleteLabelStatement } from "@/lib/policy/label-completeness";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";
import { policyEv, universeItem } from "./_helpers";

const NOW = new Date("2026-12-08T12:00:00Z");
const bare = (foodName: string, extra: Partial<PolicyEvidence> = {}) => policyEv({ foodName, ...extra });
const jA = (a: string, n: string) => evaluatePolicy(loadProfile({ avoid_allergens: [a] }), bare(n));

describe("fail-closed regressions (audit 2026-12-08)", () => {
  it("AI-1: custom allergens fail closed unless provably another food", () => {
    for (const [a, n] of [
      ["strawberry", "Strawberries"], ["tomato", "Tomatoes"], ["peach", "Peaches"], ["potato", "Potatoes"],
      ["mango", "Mangoes"], ["cherry", "Cherries"], ["casein", "Milk"], ["whey", "Yogurt"], ["beef", "Ribeye steak"],
    ]) {
      const r = jA(a, n);
      expect(r.verdict, `${a}:${n}`).not.toBe("allowed");
      expect(r.allergens?.[0]?.outcome, `${a}:${n}`).not.toBe("absent");
    }
    for (const [a, n] of [
      ["strawberry", "Strawberries"], ["peach", "Peaches"], ["mango", "Mangoes"],
      ["cherry", "Cherries"], ["casein", "Milk"], ["whey", "Butter"],
    ]) expect(jA(a, n).verdict).toBe("blocked");
    for (const [a, n] of [
      ["mustard", "Chicken breast"], ["nightshade", "Potatoes"], ["apple", "Pineapple"], ["melon", "Cantaloupe"],
      ["peach", "Nectarines"], ["kale", "Broccoli"], ["shrimp", "Prawns"], ["beef", "Pork chops"],
      ["chicken", "Turkey breast"], ["salmon", "Tuna steak"], ["shrimp", "Scallops"],
    ]) expect(jA(a, n).verdict, `${a}:${n}`).toBe("unverified");
    expect(jA("beans", "Green beans").verdict).not.toBe("allowed");
    for (const [ids, a] of [[["strawberries"], "strawberry"], [["tomato-raw"], "tomato"],
      [["butter", "ghee"], "casein"]] as const) {
      expect(admitUniverse(ids.map(universeItem), {
        profile: loadProfile({ avoid_allergens: [a] }), preferenceFlags: [], avoidFamilies: new Set(),
      }).admitted).toEqual([]);
    }
    const aliases = FOOD_GROUPS.flatMap((row) => row.split("|").map(normalizeRuleText));
    expect(new Set(aliases).size).toBe(aliases.length);
    for (const [a, b] of [["asparagus", "Broccoli"], ["octopus", "Apples"], ["couscous", "Carrots"]]) {
      expect(provenDifferentFood(a, b)).toBe(true);
    }
    for (const [a, n] of [
      ["dairy", "Apples"], ["apple", "Chicken breast"], ["tomato", "Potatoes"],
      ["apple", "Bananas"], ["strawberry", "Blueberries"], ["beef", "Chicken breast"],
    ]) expect(jA(a, n).verdict, `${a}:${n}`).toBe("allowed");
  });

  it("AI-2: ambiguous labels fail closed and compound allergen words match", () => {
    for (const [a, n, text] of [
      ["wheat", "Country Loaf", "Enriched bleached flour, water, salt."],
      ["wheat", "Seasoned Broth", "Water, shoyu, salt."], ["wheat", "Glazed Treat", "Water, sugar, donut."],
      ["dairy", "Glazed Treat", "Water, sugar, doughnut."], ["egg", "Glazed Treat", "Water, sugar, donut."],
      ["dairy", "Prepared Bowl", "Water, protein, sauce, salt."],
    ]) {
      expect(isCompleteLabelStatement({ text, verbatim: true }), text).toBe(false);
      expect(evaluatePolicy(loadProfile({ avoid_allergens: [a] }),
        bare(n, { ingredientsText: text, ingredientsTextIsLabel: true, packaged: true })).verdict).not.toBe("allowed");
    }
    for (const [a, t] of [
      ["dairy", "anhydrous milkfat"], ["dairy", "milkfat"], ["dairy", "feta"], ["dairy", "burrata"],
      ["dairy", "brie"], ["dairy", "gouda"], ["dairy", "mascarpone"], ["soy", "soymilk"],
      ["tree-nut", "almondmilk"], ["tree-nut", "chestnuts"], ["wheat", "wholewheat"],
      ["wheat", "breadcrumbs"], ["shellfish", "crabmeat"], ["crustacean", "crabmeat"], ["gluten", "malted milk"],
    ]) expect(textNames(a, t), `${a}:${t}`).toBe(true);
    expect(isCompleteLabelStatement({ text: "Water, sugar, salt.", verbatim: true })).toBe(true);
    expect(evaluatePolicy(loadProfile({ avoid_allergens: ["wheat"] }),
      bare("Sugar Water", { ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true, packaged: true })).verdict)
      .toBe("allowed");
  });

  it("AI-8, AI-9, rowRead, AI-14 item 3, and AI-7 part 1", () => {
    const custom = (id: string, text: string) =>
      loadProfile({ custom_rules: [{ id, kind: "ingredient", text }] });
    const cilantro = custom("11111111-1111-4111-8111-111111111111", "cilantro");
    const beef = custom("11111111-1111-4111-8111-111111111112", "beef");
    const food = (n: string, extra: Partial<PolicyEvidence>) =>
      bare(n, { foodRefId: "22222222-2222-4222-8222-222222222222", category: [], ...extra });
    expect(evaluatePolicy(cilantro, food("Tomato sauce, canned", { ingredientsText: null, ingredientsTextIsLabel: true })).verdict)
      .toBe("unverified");
    for (const n of ["Chicken burrito", "Salsa", "Guacamole", "Beef curry", "Hummus", "Caesar salad"]) {
      expect(evaluatePolicy(cilantro, food(n, { ingredientsText: null, ingredientsTextIsLabel: false })).verdict).toBe("unverified");
    }
    expect(evaluatePolicy(beef, food("Ribeye steak", {})).verdict).toBe("unverified");
    expect(evaluatePolicy(cilantro, food("Apples", {})).verdict).toBe("unverified");
    expect(evaluatePolicy(cilantro, food("Simple syrup", {
      ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true, packaged: true,
    })).verdict).toBe("allowed");

    const p9 = loadProfile({ banned_categories: ["simple_sugars"], avoid_allergens: ["dairy"] });
    const gummy = (category: string[] | null) => evaluatePolicy(p9, bare("Gummy Bears", {
      foodRefId: "44444444-4444-4444-8444-444444444444", allergenTags: [], category,
      ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true, packaged: true,
    })).verdict;
    expect(gummy(null)).toBe("unverified");
    expect(gummy([])).toBe("allowed");
    const loaf = (p: ConstraintProfile, rowRead?: true) =>
      evaluatePolicy(p, bare("Country Loaf", { foodRefId: "55555555-5555-4555-8555-555555555555", rowRead })).verdict;
    expect(loaf(loadProfile({}), true)).toBe("allowed");
    expect(loaf(loadProfile({ banned_categories: ["simple_sugars"] }), true)).toBe("unverified");
    expect(loaf(loadProfile({}))).toBe("unverified");

    const p14 = loadProfile({ avoid_allergens: ["dairy"] });
    expect(evaluatePolicy(p14, bare("Mystery Bar", {
      allergenEvidence: { milk: { level: "listed", labelComplete: false }, dairy: { level: "not_listed", labelComplete: true } },
    })).verdict).toBe("blocked");
    expect(evaluatePolicy(p14, bare("Mystery Bar", {
      allergenEvidence: { dairy: { level: "not_listed", labelComplete: true }, milk: { level: "no_evidence", labelComplete: false } },
    })).verdict).toBe("unverified");

    const halal = profileDefinition("halal")!;
    const inst = buildProfileInstance(halal, {
      source: "user_stated", confirmedAt: NOW.toISOString(),
      confirmations: halal.templates.map((t) => ({ facet: t.facet, confirmed: true })),
    });
    const p7: ConstraintProfile = { ...loadProfile(null), profileRules: activeHardRulesFor([inst], NOW) };
    expect(evaluatePolicy(p7, bare("Pork tenderloin, raw", {
      foodRefId: "55555555-5555-4555-8555-555555555555", allergenTags: [], category: [],
    })).verdict).toBe("blocked");
    const item = { name: "Pork tenderloin, raw", grams: 100, foodRefId: "55555555-5555-4555-8555-555555555555",
      allergenTags: [], category: [], onEatsList: false, onAvoidList: false };
    expect(checkItem(item, p7, false).verdict).toBe("allowed");
    expect(checkItem(item, p7, true).verdict).toBe("blocked");
  });
});
