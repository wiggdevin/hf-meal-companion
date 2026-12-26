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
    // This profile holds an allergy without its name.
    ["I have a corn allergy", [], ["allergy_other_named"]], ["I have a kiwi allergy", [], ["allergy_other_named"]],
  ])("does not take one for the whole: %s", (text, foods, profiles) => { expect(foodRulesTold(text), text).not.toEqual([]); expect(held(text, foods, profiles)).toBe(false); });
  it("takes a card for what it is about, and one with an empty place for nothing", () => {
    const card = (profileId: string, facet: string, strength: "never" | "avoid" | "prefer" = "never") => ({ kind: "dietary_profile_proposal", v: 1, id: "c", profileId, label: "x", do: [], dont: [], requiresUserConfirmation: true, items: [{ facet, strength, hardBasis: null }] }) as Parameters<typeof heldByCards>[0][number];
    expect(heldByCards([card("vegan", "animal_product")])).toEqual({ profiles: ["vegan"], foods: [] });
    expect(heldByCards([card("allergy_other_named", "contains_allergen:<name>")])).toEqual({ profiles: [], foods: [] });
    expect(heldByCards([card("food_preferences", "food_named:kiwi", "avoid"), card("food_preferences", "food_named:rice", "prefer")]).foods).toEqual(["kiwi"]);
  });
});
