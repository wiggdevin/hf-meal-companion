/** A reply says where an allergy belongs, unless this person's food rules, or a card of this turn, hold all of it. */
import { describe, expect, it } from "vitest";
import { foodRulesTold } from "@/lib/coach/rule-told";
import { heldByCards, rulesHold } from "@/lib/server/coach-turn/rules-held";

const held = (text: string, foods: readonly string[], profiles: readonly string[] = []) => rulesHold(foodRulesTold(text), { profiles, foods });

describe("what the food rules hold already", () => {
  it.each<[text: string, foods: string[], profiles?: string[]]>([
    ["I'm vegan. What can I have for lunch?", [], ["vegan"]], ["I'm vegan and I can't have eggs", [], ["vegan"]], ["I don't eat pork", [], ["halal"]], ["I don't eat meat", [], ["vegetarian_lacto_ovo"]],
    ["I'm allergic to eggs", ["egg"]], ["I'm allergic to eggs and sesame", ["egg", "sesame"]], ["I can't have almonds", ["tree_nut"]], ["I'm allergic to soy", ["soy"]], ["I'm allergic to shellfish", ["shellfish"]], ["I can't have dairy", ["milk"]], ["I'm allergic to kiwi", ["kiwi"]], ["I can't eat mushrooms", ["mushroom"]],
    ["I'm allergic to almonds, how much chicken should I have?", ["tree-nut"]], ["Kiwi gives me hives", ["kiwi"]], ["If I eat eggs, my throat swells", ["egg"]],
    ["I have a peanut allergy", [], ["allergy_peanut"]], ["I'm allergic to peanut butter", ["peanut"]], ["I'm allergic to eggs, soy and sesame", ["egg", "soy", "sesame"]], ["I can't have shellfish", [], ["allergy_crustacean", "allergy_mollusc"]], ["I don't eat beef", [], ["legacy_no_beef"]], ["I'm celiac", [], ["celiac"]], ["I can't have gluten", [], ["celiac"]],
    // Shrimp is shellfish, and seafood is fish and shellfish.
    ["I'm allergic to shrimp", ["shellfish"]], ["I'm allergic to prawns", [], ["allergy_crustacean"]], ["I'm allergic to seafood", ["fish", "shellfish"]], ["I don't eat red meat", [], ["vegan"]], ["I'm lactose intolerant", [], ["lactose_intolerance"]], ["I have a wheat allergy", ["gluten"]],
    // What they ask behind it is no rule.
    ["I'm allergic to peanuts so what can I have for a snack", ["peanut"]], ["I'm allergic to peanuts is this ok", ["peanut"]], ["I'm vegan and want more protein", [], ["vegan"]],
  ])("knows %s", (text, foods, profiles) => { expect(foodRulesTold(text), text).not.toEqual([]); expect(held(text, foods, profiles)).toBe(true); });
  it.each<[text: string, foods: string[], profiles?: string[]]>([
    ["I'm allergic to eggs", []], ["I'm vegan", [], ["celiac"]], ["I have a new allergy", ["egg"]],
    // One of two things is held.
    ...["soy", "shellfish", "wheat", "sesame", "gluten", "milk", "kiwi", "lupin", "sulfites", "MSG", "kamut", "food colouring"].flatMap((other): [string, string[]][] => [[`I'm allergic to eggs and ${other}`, ["egg"]], [`I can't eat eggs or ${other}`, ["egg"]]]),
    ["Gluten gives me hives. Are eggs ok?", ["egg"]], ["Peanuts and shellfish give me hives", ["peanut"]], ["I'm allergic to nuts", ["peanut"]],
    ["I'm vegan and allergic to kiwi", [], ["vegan"]], ["I'm vegan and kiwi gives me hives", [], ["vegan"]], ["I'm vegan and I can't have soy", [], ["vegan"]], ["I eat halal and I can't have peanuts", [], ["halal"]], ["I'm vegetarian and I can't have gluten", [], ["vegetarian_lacto_ovo"]],
    ["I have a peanut allergy and I'm allergic to kiwi", [], ["allergy_peanut"]], ["I'm allergic to shellfish", ["crustacean"]], ["I'm allergic to gluten", ["wheat"]],
    // The new one stands first, or later in a list.
    ["I can't have kiwi and I'm allergic to eggs", ["egg"]], ["I'm allergic to kiwi and eggs", ["egg"]], ["I'm allergic to eggs, kiwi and mango", ["egg"]], ["I'm allergic to nuts, soy, eggs", ["egg", "tree-nut"]],
    ["I'm allergic to eggs, nuts and shrimp what can I have", ["egg"]], ["I'm allergic to eggs. Also shrimp", ["egg"]], ["I have a nut and dairy allergy", ["milk"]], ["I have nut, egg and dairy allergies", ["egg", "milk"]], ["I'm vegan, no nuts", [], ["vegan"]], ["Halal, no nuts", [], ["halal"]], ["I'm vegetarian except fish", [], ["vegetarian_lacto_ovo"]],
    // A diet holds no allergy: it is gone with the diet, and bread without gluten can have wheat starch in it.
    ["I'm allergic to eggs", [], ["vegan"]], ["Shrimp gives me hives", [], ["vegetarian_lacto_ovo"]], ["I'm allergic to nuts, eggs", ["tree-nut"], ["vegan"]], ["I have a wheat allergy", [], ["celiac"]],
    ["I'm allergic to shellfish", ["mollusc"]], ["I'm allergic to shrimp", ["mollusc"]], ["I'm allergic to seafood", ["fish"]],
    // This profile holds an allergy without its name.
    ["I have a corn allergy", [], ["allergy_other_named"]], ["I have a kiwi allergy", [], ["allergy_other_named"]],
  ])("does not take one for the whole: %s", (text, foods, profiles) => { expect(foodRulesTold(text), text).not.toEqual([]); expect(held(text, foods, profiles)).toBe(false); });
  it("gives up at once on a message that is full of rules", () => {
    const start = performance.now(); for (const rule of ["no eggs for me ", "I'm allergic to eggs and "]) expect(held(rule.repeat(250), ["egg"])).toBe(false);
    expect(performance.now() - start).toBeLessThan(400);
  });
  it("takes a card for what it is about, and one with an empty place for nothing", () => {
    const card = (profileId: string, facet: string, strength: "never" | "avoid" | "prefer" = "never") => ({ kind: "dietary_profile_proposal", v: 1, id: "c", profileId, label: "x", do: [], dont: [], requiresUserConfirmation: true, items: [{ facet, strength, hardBasis: null }] }) as Parameters<typeof heldByCards>[0][number];
    expect(heldByCards([card("vegan", "animal_product")])).toEqual({ profiles: ["vegan"], foods: [] });
    expect(heldByCards([card("allergy_other_named", "contains_allergen:<name>")])).toEqual({ profiles: [], foods: [] });
    expect(heldByCards([card("allergy_other_named", "contains_allergen:kiwi")]).foods).toEqual(["kiwi"]);
    expect(heldByCards([card("food_preferences", "food_named:kiwi", "avoid"), card("food_preferences", "food_named:rice", "prefer")]).foods).toEqual(["kiwi"]);
  });
});
