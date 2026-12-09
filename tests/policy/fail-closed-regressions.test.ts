/**
 * Hard exclusions fail CLOSED: when the evidence cannot prove a rule is met, the verdict is
 * `unverified`, never `allowed` (audit 2026-12-08, lane AI: AI-1, AI-2, AI-7 part 1, AI-8,
 * AI-9, AI-14 item 3). Each case failed open on main c49350c. Controls at the end of each block
 * keep ordinary foods with no relevant rule `allowed`.
 */
import { describe, expect, it } from "vitest";
import { evaluatePolicy, loadProfile, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { textNames } from "@/lib/policy/allergens";
import { FOOD_GROUPS, provenDifferentFood } from "@/lib/policy/food-identity";
import { normalizeRuleText } from "@/lib/policy/custom-rules";
import { isCompleteLabelStatement } from "@/lib/policy/label-completeness";
import { admitUniverse } from "@/lib/foods/world/admission";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import { checkItem } from "@/lib/coach/policy";

const NOW = new Date("2026-12-08T12:00:00Z");
const ITEMS: UniverseItem[] = UNIVERSE.map((entry) => deriveItem(entry))
  .filter((item): item is UniverseItem => item !== null);
const universe = (id: string): UniverseItem => {
  const item = ITEMS.find((candidate) => candidate.entry.id === id);
  if (!item) throw new Error(`universe has no ${id}`);
  return item;
};

const bare = (foodName: string, extra: Partial<PolicyEvidence> = {}): PolicyEvidence => ({
  foodRefId: null, allergenTags: null, category: null, onEatsList: false, onAvoidList: false,
  foodName, ...extra,
});

describe("AI-1: an allergen outside the built-in rules is never cleared by a whole-food class", () => {
  it("does not allow a whole food for a custom allergen it may contain", () => {
    const cases: [string, string][] = [
      ["strawberry", "Strawberries"], ["tomato", "Tomatoes"], ["peach", "Peaches"],
      ["potato", "Potatoes"], ["mango", "Mangoes"], ["cherry", "Cherries"],
      ["casein", "Milk"], ["whey", "Yogurt"], ["beef", "Ribeye steak"],
    ];
    for (const [allergen, foodName] of cases) {
      const result = evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(foodName));
      expect(result.verdict, `${allergen} vs ${foodName}`).not.toBe("allowed");
      expect(result.allergens?.[0]?.outcome, `${allergen} vs ${foodName}`).not.toBe("absent");
    }
  });

  it("blocks a plural or dairy-protein name for the allergen it names", () => {
    const cases: [string, string][] = [
      ["strawberry", "Strawberries"], ["peach", "Peaches"], ["mango", "Mangoes"],
      ["cherry", "Cherries"], ["casein", "Milk"], ["whey", "Butter"],
    ];
    for (const [allergen, foodName] of cases) {
      expect(evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(foodName)).verdict,
        `${allergen} vs ${foodName}`).toBe("blocked");
    }
  });

  it("keeps matching whole foods out of the open-world pool", () => {
    const admit = (ids: string[], allergen: string) => admitUniverse(ids.map(universe), {
      profile: loadProfile({ avoid_allergens: [allergen] }), preferenceFlags: [], avoidFamilies: new Set(),
    }).admitted;
    expect(admit(["strawberries"], "strawberry")).toEqual([]);
    expect(admit(["tomato-raw"], "tomato")).toEqual([]);
    expect(admit(["butter", "ghee"], "casein")).toEqual([]);
  });

  it("keeps a custom allergen unknown unless its name is provably another food", () => {
    const judge = (allergen: string, foodName: string) =>
      evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(foodName)).verdict;
    expect(judge("mustard", "Chicken breast")).toBe("unverified");
    expect(judge("nightshade", "Potatoes")).toBe("unverified");
    expect(judge("apple", "Pineapple")).toBe("unverified");
    expect(judge("beans", "Green beans")).not.toBe("allowed");
    expect(judge("melon", "Cantaloupe")).toBe("unverified");
    expect(judge("peach", "Nectarines")).toBe("unverified");
    expect(judge("kale", "Broccoli")).toBe("unverified");
    expect(judge("shrimp", "Prawns")).toBe("unverified");
    expect(judge("beef", "Pork chops")).toBe("unverified");
    expect(judge("chicken", "Turkey breast")).toBe("unverified");
    expect(judge("salmon", "Tuna steak")).toBe("unverified");
    expect(judge("shrimp", "Scallops")).toBe("unverified");
  });

  it("resolves every table name the way the names it is compared with are normalized", () => {
    const aliases = FOOD_GROUPS.flatMap((row) => row.split("|").map(normalizeRuleText));
    expect(new Set(aliases).size).toBe(aliases.length);
    expect(provenDifferentFood("asparagus", "Broccoli")).toBe(true);
    expect(provenDifferentFood("octopus", "Apples")).toBe(true);
    expect(provenDifferentFood("couscous", "Carrots")).toBe(true);
  });

  it("control: a whole food that is another food or another species stays allowed", () => {
    const judge = (allergen: string, foodName: string) =>
      evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(foodName)).verdict;
    expect(judge("dairy", "Apples")).toBe("allowed");
    expect(judge("apple", "Chicken breast")).toBe("allowed");
    expect(judge("tomato", "Potatoes")).toBe("allowed");
    expect(judge("apple", "Bananas")).toBe("allowed");
    expect(judge("strawberry", "Blueberries")).toBe("allowed");
    expect(judge("beef", "Chicken breast")).toBe("allowed");
  });
});

describe("AI-2: a complete label clears an allergen only when every word is unambiguous", () => {
  it("does not clear a major allergen through flour, shoyu, donut, protein or sauce", () => {
    const cases: { allergen: string; foodName: string; text: string }[] = [
      { allergen: "wheat", foodName: "Country Loaf", text: "Enriched bleached flour, water, salt." },
      { allergen: "wheat", foodName: "Seasoned Broth", text: "Water, shoyu, salt." },
      { allergen: "wheat", foodName: "Glazed Treat", text: "Water, sugar, donut." },
      { allergen: "dairy", foodName: "Glazed Treat", text: "Water, sugar, doughnut." },
      { allergen: "egg", foodName: "Glazed Treat", text: "Water, sugar, donut." },
      { allergen: "dairy", foodName: "Prepared Bowl", text: "Water, protein, sauce, salt." },
    ];
    for (const { allergen, foodName, text } of cases) {
      expect(isCompleteLabelStatement({ text, verbatim: true }), text).toBe(false);
      const result = evaluatePolicy(loadProfile({ avoid_allergens: [allergen] }), bare(foodName, {
        ingredientsText: text, ingredientsTextIsLabel: true, packaged: true,
      }));
      expect(result.verdict, `${allergen} on "${text}"`).not.toBe("allowed");
    }
  });

  it("names the allergen in common compound ingredient and cheese words", () => {
    const cases: [string, string][] = [
      ["dairy", "anhydrous milkfat"], ["dairy", "milkfat"], ["dairy", "feta"],
      ["dairy", "burrata"], ["dairy", "brie"], ["dairy", "gouda"], ["dairy", "mascarpone"],
      ["soy", "soymilk"], ["tree-nut", "almondmilk"], ["tree-nut", "chestnuts"],
      ["wheat", "wholewheat"], ["wheat", "breadcrumbs"], ["shellfish", "crabmeat"],
      ["crustacean", "crabmeat"], ["gluten", "malted milk"],
    ];
    for (const [allergen, text] of cases) {
      expect(textNames(allergen, text), `textNames(${allergen}, "${text}")`).toBe(true);
    }
  });

  it("control: a plain complete label still clears a major allergen", () => {
    const text = "Water, sugar, salt.";
    expect(isCompleteLabelStatement({ text, verbatim: true })).toBe(true);
    const result = evaluatePolicy(loadProfile({ avoid_allergens: ["wheat"] }), bare("Sugar Water", {
      ingredientsText: text, ingredientsTextIsLabel: true, packaged: true,
    }));
    expect(result.verdict).toBe("allowed");
  });
});

describe("AI-8: a custom ingredient rule clears only on a complete printed label", () => {
  const cilantro = loadProfile({
    custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text: "cilantro" }],
  });
  const food = (foodName: string, extra: Partial<PolicyEvidence>) => bare(foodName, {
    foodRefId: "22222222-2222-4222-8222-222222222222", category: [], ...extra,
  });

  it("does not allow a prepared food with no ingredient text, even when flagged as label text", () => {
    const result = evaluatePolicy(cilantro, food("Tomato sauce, canned", {
      ingredientsText: null, ingredientsTextIsLabel: true,
    }));
    expect(result.verdict).toBe("unverified");
  });

  it("does not allow a composite dish with no ingredient text", () => {
    for (const foodName of ["Chicken burrito", "Salsa", "Guacamole", "Beef curry", "Hummus", "Caesar salad"]) {
      const result = evaluatePolicy(cilantro, food(foodName, {
        ingredientsText: null, ingredientsTextIsLabel: false,
      }));
      expect(result.verdict, foodName).toBe("unverified");
    }
  });

  it("does not clear a whole food whose class the rule names", () => {
    const beef = loadProfile({
      custom_rules: [{ id: "11111111-1111-4111-8111-111111111112", kind: "ingredient", text: "beef" }],
    });
    expect(evaluatePolicy(beef, food("Ribeye steak", {})).verdict).toBe("unverified");
  });

  it("control: a complete label without the term stays allowed; a whole food stays unverified", () => {
    expect(evaluatePolicy(cilantro, food("Apples", {})).verdict).toBe("unverified");
    expect(evaluatePolicy(cilantro, food("Simple syrup", {
      ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true, packaged: true,
    })).verdict).toBe("allowed");
  });
});

describe("AI-9: a banned category fails closed when the food's category is unknown", () => {
  const profile = loadProfile({ banned_categories: ["simple_sugars"], avoid_allergens: ["dairy"] });
  const gummy = (category: string[] | null) => evaluatePolicy(profile, bare("Gummy Bears", {
    foodRefId: "44444444-4444-4444-8444-444444444444", allergenTags: [], category,
    ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true, packaged: true,
  }));

  it("is unverified with no category evidence and no category in the name", () => {
    expect(gummy(null).verdict).toBe("unverified");
  });

  it("control: checked categories with none banned stay allowed", () => {
    expect(gummy([]).verdict).toBe("allowed");
  });
});

describe("AI-9: a read catalog row with an undetermined category (`rowRead`)", () => {
  const noRules = loadProfile({});
  const loaf = (profile: ConstraintProfile, rowRead?: true) =>
    evaluatePolicy(profile, bare("Country Loaf", { foodRefId: "55555555-5555-4555-8555-555555555555", rowRead }));

  it("a no-rule account gets it as allowed", () => {
    expect(loaf(noRules, true).verdict).toBe("allowed");
  });

  it("a banned category keeps it unverified", () => {
    expect(loaf(loadProfile({ banned_categories: ["simple_sugars"] }), true).verdict).toBe("unverified");
  });

  it("without `rowRead` the unread-row gate stays closed (Sol r1 BLOCK 1)", () => {
    expect(loaf(noRules).verdict).toBe("unverified");
  });
});

describe("AI-14 item 3: alias and canonical evidence keys merge by the stronger risk", () => {
  it("keeps a listed alias when the canonical key says not listed", () => {
    const result = evaluatePolicy(loadProfile({ avoid_allergens: ["dairy"] }), bare("Mystery Bar", {
      allergenEvidence: {
        milk: { level: "listed", labelComplete: false },
        dairy: { level: "not_listed", labelComplete: true },
      },
    }));
    expect(result.verdict).toBe("blocked");
  });

  it("keeps no evidence when the alias has none and the canonical key says not listed", () => {
    const result = evaluatePolicy(loadProfile({ avoid_allergens: ["dairy"] }), bare("Mystery Bar", {
      allergenEvidence: {
        dairy: { level: "not_listed", labelComplete: true },
        milk: { level: "no_evidence", labelComplete: false },
      },
    }));
    expect(result.verdict).toBe("unverified");
  });
});

describe("AI-7 part 1: evaluatePolicy reads the profile's own confirmed rules by default", () => {
  const halal = profileDefinition("halal")!;
  const instance = buildProfileInstance(halal, {
    source: "user_stated", confirmedAt: NOW.toISOString(),
    confirmations: halal.templates.map((template) => ({ facet: template.facet, confirmed: true })),
  });
  const profile: ConstraintProfile = { ...loadProfile(null), profileRules: activeHardRulesFor([instance], NOW) };

  it("blocks a food the rule names when the caller did not copy the rules into the evidence", () => {
    const result = evaluatePolicy(profile, bare("Pork tenderloin, raw", {
      foodRefId: "55555555-5555-4555-8555-555555555555", allergenTags: [], category: [],
    }));
    expect(result.verdict).toBe("blocked");
  });

  it("control: a caller that explicitly passes no rules (a pre-check) is not judged against them", () => {
    const item = {
      name: "Pork tenderloin, raw", grams: 100, foodRefId: "55555555-5555-4555-8555-555555555555",
      allergenTags: [], category: [], onEatsList: false, onAvoidList: false,
    };
    expect(checkItem(item, profile, false).verdict).toBe("allowed");
    expect(checkItem(item, profile, true).verdict).toBe("blocked");
  });
});
