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

  const listed = (key: string, held?: true) => ({ allergenEvidence: { [key]: { level: "listed" as const, labelComplete: true, held } } });
  it.each<[string, string, Partial<PolicyEvidence>]>([
    ["peanut", "tag", { allergenTags: ["peanut"] }], ["peanuts", "English tag", { allergenTags: ["en:peanuts"] }],
    ["groundnut", "tag under another name", { allergenTags: ["peanut"] }], ["legumes", "tag of a member", { allergenTags: ["peanut"] }],
    ["shrimp", "tag of the group", { allergenTags: ["en:crustaceans"] }], ["cheddar", "tag of the group", { allergenTags: ["en:milk"] }],
    ["sulfites", "sulphites tag", { allergenTags: ["en:sulphur-dioxide-and-sulphites"] }],
    ["cheese", "milk tag beside cocoa butter", { ingredientsText: "Sugar, cocoa butter, cocoa.", allergenTags: ["dairy"] }],
    ["gluten", "gluten tag beside oats", { ingredientsText: "Water, oats, salt.", allergenTags: ["en:gluten"] }],
    ["cheese", "milk tag under a dairy-free name", { foodName: "Dairy-free snack", allergenTags: ["en:milk"] }],
    ["salmon", "fish tag and statement", { ingredientsText: "Water, potato, salt. Contains: fish.", allergenTags: ["en:fish"] }],
    ["cheese", "milk tag and statement without a period", { ingredientsText: "Sugar, cocoa butter, salt CONTAINS: SOY, MILK.", allergenTags: ["dairy"] }],
    ["cheese", "milk tag and statement in brackets", { ingredientsText: "Sugar, cocoa butter, salt. (Contains milk).", allergenTags: ["dairy"] }],
    ["almond", "nut tag and statement", { ingredientsText: "Sugar, cocoa, salt.\nMay contain nuts.", allergenTags: ["en:nuts"] }],
    ["peanut", "stored evidence", listed("peanut")], ["almond", "stored evidence of the group", listed("tree-nut")],
  ])("a label never clears %s when the product's own %s declares it", (rule, _how, extra) => {
    expect(verdict(ingredient(rule), "Prepared snack", { ...label("Water, sugar, salt."), ...extra })).toBe("unverified");
  });

  it.each<[string, string, string, Partial<PolicyEvidence>]>([
    // rule, food, label, evidence: another allergen, or one that the label (or the name, for stored evidence) explains
    ["peanut", "Prepared snack", "Water, sugar, salt.", { allergenTags: ["en:milk"] }],
    ["peanut", "Prepared snack", "Water, sugar, salt.", listed("dairy")],
    ["peanut", "Prepared snack", "Water, sugar, salt.", listed("peanut", true)], // only Jev said so
    ["shrimp", "Prepared snack", "Water, crab, salt.", { allergenTags: ["en:crustaceans"] }],
    ["cheese", "Oat dessert", "Water, soya milk, salt.", { allergenTags: ["dairy"] }], // the tag was read from "milk"
    ["cheddar", "Prepared snack", "Water, milk, salt. Contains: milk.", { allergenTags: ["en:milk"] }], // the list says which ingredient
    ["cheese", "Prepared snack", "Water, rice, salt. Contains no milk.", { allergenTags: ["dairy"] }],
    ["cheese", "Prepared snack", "Water, rice, salt. Contains: soy. No milk.", { allergenTags: ["dairy"] }],
    ["cheddar", "Prepared snack", "Cocoa (contains soy), milk, sugar.", { allergenTags: ["en:milk"] }],
    ["barley", "Oat drink", "Water, oats, salt.", { allergenTags: ["en:gluten"] }], // oats carry this tag
    ["milk", "Dairy-free dessert", "Water, sugar, salt.", listed("dairy")], // the evidence was read from the name
    ["egg, sugar cane", "Prepared snack", "Water, rice, salt.", { allergenTags: ["constructor", ""] }],
  ])("%s is still cleared for %s, %s", (rule, food, text, extra) => {
    expect(verdict(ingredient(rule), food, { ...label(text), ...extra })).toBe("allowed");
  });
});
