/** Group rules, synthetic data: a custom allergen and a custom ingredient rule are judged separately (AI-1, AI-8). */
import { describe, expect, it } from "vitest";
import { evaluatePolicy, loadProfile, type ConstraintProfile, type PolicyEvidence } from "@/lib/policy/constraints";
import { isCompleteLabelStatement } from "@/lib/policy/label-completeness";
import { policyEv } from "./_helpers";

const ID = "11111111-1111-4111-8111-111111111111";
const ingredient = (text: string) => loadProfile({ custom_rules: [{ id: ID, kind: "ingredient", text }] });
const allergen = (text: string) => loadProfile({ avoid_allergens: [text] });
const verdict = (profile: ConstraintProfile, foodName: string, extra: Partial<PolicyEvidence> = {}) =>
  evaluatePolicy(profile, policyEv({ allergenTags: [], category: [], foodName, ...extra })).verdict;
const label = (ingredientsText: string) => ({ packaged: true, ingredientsTextIsLabel: true, ingredientsText });
const onLabel = (rule: string, word: string) => {
  const text = `Water, ${word}, salt.`;
  expect(isCompleteLabelStatement({ text, verbatim: true }), text).toBe(true);
  return verdict(ingredient(rule), "Prepared snack", label(text));
};

describe("group rules", () => {
  it.each<[string, string, string, Partial<PolicyEvidence>, string, string]>([
    // case, rule, food, evidence, custom allergen, custom ingredient rule
    ["the food itself", "tomato", "Tomatoes", {}, "blocked", "blocked"],
    ["known member", "nightshade", "Potatoes", {}, "unverified", "unverified"],
    ["alias", "garbanzo beans", "Chickpeas", {}, "unverified", "unverified"],
    ["unrelated whole food", "strawberry", "Chicken breast", {}, "allowed", "unverified"],
    ["unrelated whole food, group rule", "nightshade", "Chicken breast", {}, "unverified", "unverified"],
    ["unknown food", "strawberry", "Mystery bowl", {}, "unverified", "unverified"],
    ["packaged, no label text", "strawberry", "Chicken breast", { packaged: true }, "unverified", "unverified"],
    ["packaged, incomplete label", "poultry", "Prepared snack", label("Water, sugar, sauce."), "unverified", "unverified"],
    ["packaged, text is not a label", "poultry", "Prepared snack",
      { ...label("Water, sugar, salt."), ingredientsTextIsLabel: false }, "unverified", "unverified"],
    ["packaged, complete label names a member", "poultry", "Prepared snack", label("Water, chicken, salt."), "unverified", "unverified"],
    ["packaged, complete label names none", "poultry", "Prepared snack", label("Water, sugar, salt."), "unverified", "allowed"],
  ])("%s: %s on %s", (_case, rule, food, evidence, asAllergen, asIngredient) => {
    expect([verdict(allergen(rule), food, evidence), verdict(ingredient(rule), food, evidence)]).toEqual([asAllergen, asIngredient]);
  });

  it.each([
    ["poultry", "chicken"], ["meat", "beef|chicken|gelatin"], ["seafood", "salmon|shrimp|clams"], ["animal products", "milk|egg|honey|pork"],
    ["mollusk", "oysters|calamari"], ["cheese", "cheddar|ricotta"], ["butter", "ghee"], ["legumes", "pea|peanuts|soybean oil"],
    ["beans", "soybeans"], ["alliums", "onion|garlic"], ["vegetables", "tomato|garlic"], ["fruit", "apple"], ["grains", "oats|rice flour|spelt"],
    ["seeds", "sesame"], ["seed oils", "canola oil|sunflower oil"], ["vegetable oil", "palm oil|soybean oil"],
    ["sugar", "dextrose|honey"], ["artificial sweeteners", "sucralose|aspartame"], ["sweeteners", "stevia|saccharin"],
    ["nightshade vegetables", "potato|tomato"], ["chocolate", "cocoa"], ["preservatives", "sulfites"],
    ["pork", "gelatin"], ["rye", "triticale"], ["added sugar", "sugar|dextrose"], ["emulsifiers", "soy lecithin|carrageenan|guar gum"],
    ["thickeners", "xanthan gum|corn starch"],
  ])("a complete label that names a member never clears a rule on %s", (rule, words) => {
    for (const word of words.split("|")) expect(onLabel(rule, word), `${rule}:${word}`).toBe("unverified");
  });

  it.each([
    ["groundnuts", "peanuts"], ["maize", "corn starch"], ["prawns", "shrimp"], ["shrimp", "prawns"], ["squid", "calamari"],
    ["yoghurt", "yogurt"], ["gelatine", "gelatin"], ["sulphites", "sulfites"], ["canola", "rapeseed oil"], ["cacao", "cocoa"],
    ["cassava", "tapioca starch"], ["soy bean", "soybeans"], ["nut", "almonds"], ["dairy products", "whey"],
    ["MSG", "monosodium glutamate"], ["egg whites", "albumen"], ["food dye", "artificial colours"],
    ["cow's milk", "whey"], ["milk protein", "casein"], ["sesame seeds", "tahini"], ["egg yolks", "eggs"], ["egg products", "meringue"],
    ["corn products", "corn starch"], ["cornstarch", "corn starch"], ["canola oil", "rapeseed oil"], ["glucose", "dextrose"],
    ["onion and garlic", "garlic"], ["milk, eggs", "egg"], ["no dairy", "whey"],
    ["peanut butter", "groundnut butter"], ["soya flour", "soy flour"], ["soy flour", "soya flour"], ["soy yogurt", "soya yoghurt"],
    ["no animal products", "honey"], ["avoid all peanuts", "groundnuts"], ["avoid any animal product", "whey"],
    ["tahini", "tahina"], ["tahina", "tahini"], ["sesame paste", "tahini"], ["sulfur dioxide", "sulfites"], ["sulphur dioxide", "sulphites"], ["avoid no products", "no sugar"],
  ])("a complete label never clears %s under its other name, %s", (rule, word) => {
    expect(onLabel(rule, word)).toBe("unverified");
  });

  it("control: a label that names only other foods still clears the rule", () => {
    for (const [rule, words] of [
      ["pork", "beef|chicken"], ["chicken", "beef|fish"], ["salmon", "tuna"], ["corn", "rice|oats"], ["onion", "garlic"],
      ["honey", "sugar"], ["olive oil", "sunflower oil"], ["poultry", "beef|egg"], ["seafood", "chicken"], ["legumes", "rice"],
      ["artificial sweeteners", "sugar|honey"], ["cilantro", "tomato"], ["tree nuts", "tiger nuts"], ["soy lecithin", "sunflower lecithin"], ["onion and garlic", "tomato"],
      ["peanut butter", "almond butter"], ["soy flour", "rice flour"], ["tahini", "sesame seeds|sunflower seeds"], ["constructor", "salt"],
    ]) for (const word of words.split("|")) expect(onLabel(rule, word), `${rule}:${word}`).toBe("allowed");
  });
});
