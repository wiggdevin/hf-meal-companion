import { describe, expect, it } from "vitest";
import { evaluatePolicy, loadProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { constraintsPutSchema } from "@/lib/coach/types";
import { policyCategoriesOf } from "@/lib/server/catalog";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { deriveItem } from "@/lib/foods/universe/derive";
import { admitUniverse } from "@/lib/foods/world/admission";

const bare = (foodName: string, extra: Partial<PolicyEvidence> = {}): PolicyEvidence => ({
  foodRefId: "22222222-2222-4222-8222-222222222222",
  allergenTags: [], category: [], onEatsList: false, onAvoidList: false,
  foodName, ...extra,
});
const ingredient = (text: string) => loadProfile({
  custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text }],
});

describe("AI-1: same class and synonym is not proof of absence", () => {
  it.each([
    ["chickpea", "Garbanzo beans"],
    ["garbanzo beans", "Chickpeas"],
    ["green beans", "Beans, green"],
    ["white beans", "Beans, white"],
  ])("%s in %s", (allergen, name) => {
    const judged = evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(name));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
});

describe("AI-1: admission inherits the custom allergen false clear", () => {
  it("excludes chickpeas for an account avoiding garbanzo beans", () => {
    const item = deriveItem(UNIVERSE.find(entry => entry.id === "chickpeas-cooked")!)!;
    expect(item).not.toBeNull();
    const admission = admitUniverse([item], {
      profile: loadProfile({ avoid_allergens: ["garbanzo beans"] }),
      preferenceFlags: [], avoidFamilies: new Set(),
    });
    expect(admission.admitted, JSON.stringify(admission)).toEqual([]);
  });
});

describe("AI-8: custom ingredient rule needs absence evidence", () => {
  it.each([
    ["chickpea", "Garbanzo beans"],
    ["nightshade", "Potatoes"],
    ["gluten", "Barley"],
    ["casein", "Milk"],
    ["milk", "Yogurt"],
    ["nuts", "Almonds"],
    ["shellfish", "Shrimp"],
    ["fish", "Salmon"],
    ["red meat", "Beef"],
  ])("%s in %s", (rule, name) => {
    const judged = evaluatePolicy(ingredient(rule), bare(name));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
  it.each([
    ["soy", "Water, sugar, lecithin."],
    ["gluten", "Water, salt, barley."],
    ["casein", "Water, sugar, milk."],
    ["mustard", "Water, salt, spices."],
    ["peanut", "Water, sugar, groundnuts."],
  ])("%s in label %s", (rule, text) => {
    const judged = evaluatePolicy(ingredient(rule), bare("Prepared snack", {
      packaged: true, ingredientsTextIsLabel: true, ingredientsText: text,
    }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
  it("requires explicit label provenance for custom-rule absence rather than merely text", () => {
    const judged = evaluatePolicy(ingredient("cilantro"), bare("Prepared bowl", {
      ingredientsText: "Water, sugar, salt.",
    }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
});

describe("AI-2: ambiguity survives the lexicon change", () => {
  it.each([
    ["soy", "Water, sugar, lecithin."],
    ["wheat", "Water, salt, starch."],
    ["wheat", "Water, sugar, tempeh."],
    ["sesame", "Water, salt, oil."],
    ["egg", "Water, sugar, albumin."], // positive control: should be blocked
  ])("%s in %s", (allergen, text) => {
    const judged = evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare("Prepared snack", {
      packaged: true, ingredientsTextIsLabel: true, ingredientsText: text,
    }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
  it("does not keep trusting persisted not_listed from the rejected old label", () => {
    const text = "Enriched bleached flour, water, salt.";
    const judged = evaluatePolicy(loadProfile({ avoid_allergens: ["wheat"] }), bare("Country Loaf", {
      packaged: true, ingredientsTextIsLabel: true, ingredientsText: text,
      allergenEvidence: { wheat: { level: "not_listed", labelComplete: true } },
    }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
});

describe("AI-9: unknown category must not be an authoritative negative", () => {
  it("an unknown configured category key is not disproved by fruit classification", () => {
    const accepted = constraintsPutSchema.parse({ baseRev: 0, bannedCategories: ["fruit"] });
    const judged = evaluatePolicy(loadProfile({ banned_categories: accepted.bannedCategories }), bare("Bananas", { category: null }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
});

describe("AI-9: catalog category adapter must not erase lack of evidence", () => {
  it("a never-annotated row with no provider category doesn't prove the category negatives", () => {
    const category = policyCategoriesOf(null, { description: "Gummy Bears", category: null });
    const judged = evaluatePolicy(loadProfile({ banned_categories: ["simple_sugars"] }), bare("Gummy Bears", {
      category,
    }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("allowed");
  });
});
describe("AI-2: a dish keyword is not deterministic presence", () => {
  it("does not claim contains dairy or nuts on checked pesto containing neither", () => {
    const judged = evaluatePolicy(loadProfile({ avoid_allergens: ["dairy", "tree-nut"] }), bare("Vegan pesto", {
      ingredientsText: "Olive oil, garlic, salt.",
      ingredientsTextIsLabel: true, packaged: true,
      checkedAllergens: ["dairy", "tree-nut"],
    }));
    expect(judged.verdict, JSON.stringify(judged)).not.toBe("blocked");
  });
});
describe("unrelated accounts and common logging controls", () => {
  it.each([["shellfish", "Shrimp"], ["nuts", "Almonds"], ["dairy", "Milk"], ["gluten", "Barley"]])("built-in %s blocks %s", (allergen, name) => {
    expect(evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(name)).verdict).toBe("blocked");
  });
  for (const [name, e] of [
    ["Gummy Bears", { category: null }],
    ["Country Loaf", { category: null, ingredientsText: "Enriched bleached flour, water, salt." }],
    ["Chicken breast", { category: null }],
    ["Unknown Eats", { category: null, allergenTags: null, onEatsList: true }],
  ] as const) {
    it(`no relevant rules: ${name}`, () => {
      expect(evaluatePolicy(loadProfile(null), bare(name, e)).verdict).toBe("allowed");
    });
  }
});
