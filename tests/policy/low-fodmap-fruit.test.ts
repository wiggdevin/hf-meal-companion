/** Low FODMAP holds the fruits that Monash University lists as high, by name and by ingredient list. */
import { expect, it } from "vitest";
import { policyCopy } from "@/lib/capture/presentation";
import { universeVerdictById } from "@/lib/foods/world/admission";
import { evaluatePolicy, type PolicyEvidence } from "@/lib/policy/constraints";
import { reasonFragment, reasonLabel } from "@/lib/policy/reason-words";

const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] };
const judge = (foodName: string, ingredientsText: string | null = null, category: string[] | null = [], flags = ["low_fodmap"]) =>
  evaluatePolicy(profile, { foodRefId: "f", foodName, allergenTags: [], category, onEatsList: false, onAvoidList: false,
    ingredientsText, preferenceFlags: flags } as PolicyEvidence);

it.each([
  "Apple", "Apples, raw, with skin", "Apple juice", "Applesauce", "Crab apple", "Crabapples", "Cherry", "Cherries, sweet, raw", "Mango",
  "Mangoes", "Mangos, raw", "Nectarine", "Nectarines, raw", "Peach", "Peaches, canned", "Pear", "Pears, asian, raw", "Nashi pear", "Plum", "Plums, raw",
  "Watermelon", "Water melon", "Fig", "Figs, raw", "Dried fruit", "Fruit, dried, mixed", "Raisins", "Sultanas", "Prunes", "Dates",
  "Dates, medjool", "Date and walnut slice", "Dried apricots", "Apricots, dried, sulfured", "Dried cranberries", "Freeze-dried strawberries",
  "Dried pineapple", "Sun-dried bananas", "Craisins", "Mango habanero sauce", "Cherry flavored drink",
  "Pineapple, dried rings", "Apricots, dried pitted", "Strawberries, freeze-dried whole", "Fruit-leather",
  "Pineapple, freeze-dried", "Strawberries, freeze-dried", "Currants, zante, dried", "Persimmons, japanese, dried", "Litchis, dried",
  "Apricots, sulfured, dried", "Fruit, mixed, dried", "Apricots (dried)", "Dried tropical fruit", "Dried and sweetened cranberries",
  "Dried tangerine segments", "Freeze-dried dragon fruit", "Dried Turkish apricots", "Dates on the vine",
  "Dried jackfruit", "Dried grapefruit", "Freeze-dried dragonfruit", "Dried blackcurrants", "Dried elderberries", "Dried pomegranate",
  "Dried clementines", "Dried & sweetened cranberries", "Dried-apricots", "Freeze-dried 100% strawberries", "Dried glac\u00e9 apricots",
  "Desiccated pineapple", "Strawberries, air-dried", "Strawberries, sliced, freeze-dried", "Apricots, unsulphured, dried",
  "Apricots, dried unsulfured", "Tangerine segments, dried", "Strawberry slices (freeze-dried)", "Strawberries freeze-dried",
  "Strawberries, freeze\u2011dried", "Water\u2011melon juice", "Dried prickly pear", "Dried custard apple", "Pine-apple, dried",
  "Dried oranges peeled and sliced", "Zante currants", "Snacks, fruit leather, rolls", "Mixed dry fruits", "Plum pepper sauce",
])("blocks the food named: %s", (name) => {
  expect(judge(name)).toMatchObject({ verdict: "blocked", reason: "facet:high_fodmap_fruit" });
  expect(judge(name, null, null).verdict).toBe("blocked");
});

it.each([
  "Water, apple juice concentrate, salt.", "Oats, raisins, salt.", "Oats, date, salt.", "Water, date syrup.", "Fruit (peach, pear).",
  "Sugar, dried tart cherries.", "Water, mango\npuree.", "Brown sugar apple filling.", "Vinegar, apple juice.", "Tomato, plum, salt.",
  "Oats, strawberries (freeze-dried), salt.", "Dates: 60%, almonds: 40%.",
  "Date: 60%, almonds: 40%.", "Oats, vacuum packed dates, salt.", "Ingredients: tomatoes, cherry pur\u00e9e.",
  "Oats, strawberries [freeze-dried].", "Oats, apricots, dried: 12%, almonds.",
])("blocks the list: %s", (list) => {
  expect(judge("Synthetic mix", list)).toMatchObject({ verdict: "blocked", reason: "facet:high_fodmap_fruit" });
});

it.each([
  "Cantaloupe", "Melons, cantaloupe, raw", "Kiwifruit", "Mandarin", "Orange", "Pineapple", "Pine apple", "Blueberry", "Blueberries, raw",
  "Custard apple", "Custard-apple, raw", "Prickly pear", "Cherry tomatoes", "Tomatoes, cherry, raw", "Plum tomato", "Sun-dried cherry tomatoes",
  "Cherry and plum tomatoes", "Yellow pear tomatoes", "Cherry peppers", "Apple cider vinegar", "Vinegar, apple cider", "Peach coloured candle",
  "Pear shaped pasta", "Figaro olives", "Configured blend", "Watermelon radish", "Sun-dried tomatoes", "Dried orange peel",
  "Dried banana peppers", "Balsam-pear (bitter gourd), pods, cooked", "Best before date stamp", "Strawberries, raw",
  "Dried skim milk and blueberries", "Dried egg and strawberries", "Strawberries, dried whole milk", "Strawberries, dried milk", "Dried tomatoes with orange oil", "Pineapple, freeze-dried coffee",
])("keeps the verdict for: %s", (name) => {
  expect(judge(name).verdict).toBe("allowed");
  expect(judge(name, null, null).verdict).toBe("unverified");
});

it.each(["Ingredients: water, tomato, plum, salt.", "Ingredients: tomatoes, cherry pur\u00e9e."])(
  "blocks a shop's list that arrives as a name: %s", (name) => { expect(judge(name).verdict).toBe("blocked"); });

it("asks nothing of a person who does not eat low FODMAP", () => {
  expect(judge("Apple", null, [], []).verdict).toBe("allowed");
});

it("leaves the bundled apple out and keeps the bundled blueberries", () => {
  const rules = { profile, preferenceFlags: ["low_fodmap" as const], avoidFamilies: new Set<string>() };
  expect(universeVerdictById(rules, "apple-with-skin")).toEqual({ verdict: "blocked", reason: "facet:high_fodmap_fruit" });
  expect(universeVerdictById(rules, "blueberries")?.verdict).toBe("allowed");
});

it("says why in words", () => {
  const policy = judge("Apple");
  expect(reasonFragment(policy.reason)).toBe("contains a high FODMAP fruit, which your rules exclude.");
  expect(reasonLabel(policy.reason)).toBe("High FODMAP fruit");
  expect(policyCopy(policy)).toBe("High FODMAP fruit");
});
