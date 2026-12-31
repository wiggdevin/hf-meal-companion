/** An allergy that somebody tells of becomes names for the food rules, and a card with a Confirm. No name is a guess. */
import { describe, expect, it } from "vitest";
import { hydrateNamedAllergies } from "@/lib/coach/blocks/hydrate-dietary-profile";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { itemLabel } from "@/lib/policy/profiles/confirm-item";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { allergyNames, newAllergies, provesOthers } from "@/lib/server/coach-turn/allergy-names";
import { emptyPorts, finalStep, makeDb, modelSteps, msgWrites, noClassify, stubCoachEnv, turnReq, uid, type Row } from "./_w4c3_turn_harness";

describe("the names of an allergy", () => {
  it.each<[text: string, names: string[]]>([
    ["I'm allergic to kiwi", ["kiwi"]], ["Kiwi gives me hives", ["kiwi"]], ["I have a kiwi allergy", ["kiwi"]], ["I get a rash when I eat strawberries", ["strawberry"]],
    ["I'm allergic to kiwi and mango", ["kiwi", "mango"]], ["I'm allergic to eggs, kiwi, and strawberries", ["egg", "kiwi", "strawberry"]], ["Kiwi, mango and garlic allergy", ["kiwi", "mango", "garlic"]],
    ["I have kiwi, mango and garlic allergies", ["kiwi", "mango", "garlic"]], ["Allergies: kiwi, mustard", ["kiwi", "mustard"]], ["My allergies:\n- kiwi\n- mango", ["kiwi", "mango"]], ["I'm allergic to kiwi. Also shrimp.", ["kiwi", "shrimp"]],
    ["Allergic to kiwi since I was a kid", ["kiwi"]], ["I'm allergic to cats and garlic", ["garlic"]], ["I get hives from kiwi every time", ["kiwi"]], ["I'm intolerant to onions", ["onion"]],
    // One word for two rules, and a food in another form.
    ["I have a nut allergy", ["tree-nut", "peanut"]], ["I'm allergic to seafood", ["fish", "shellfish"]], ["I'm celiac and allergic to kiwi", ["gluten", "kiwi"]], ["Milk gives me a rash", ["dairy"]],
    ["Peanut butter makes my throat swell", ["peanut"]], ["I'm allergic to egg whites", ["egg"]], ["Coconut milk gives me hives", ["coconut"]], ["I'm allergic to pine nuts and raw carrots", ["pine nut", "carrot"]], ["I'm allergic to cherry tomatoes", ["tomato"]],
    // The other half of the sentence is no allergy.
    ["Eggs are fine but shrimp gives me hives", ["shrimp"]], ["I'm allergic to kiwi but I love mango", ["kiwi"]], ["I'm allergic to salmon but not tuna", ["salmon"]], ["I switched to oat milk because dairy gives me hives", ["dairy"]],
    ["I don't eat pork, chicken, and I'm allergic to kiwi", ["kiwi"]], ["No pork. I'm allergic to kiwi. No beef.", ["kiwi"]], ["I'm allergic to kiwi and I eat chicken", ["kiwi"]],
  ])("of %s", (text, names) => expect(allergyNames(text)).toEqual(names));
  it.each(["I'm not allergic to kiwi", "My son is allergic to kiwi", "Is kiwi a common allergy?", "Remove my kiwi allergy", "I'm allergic to nickel", "I don't eat pork", "I can't stand mushrooms", "I had a kiwi allergy as a child",
    // No list knows these as one ingredient, so no card says that it leaves them out.
    "I'm allergic to stone fruit", "Pizza makes me sick", "I'm allergic to avocado toast", "Fruit gives me a rash", "What's for dinner?"])("gives none for %s", (text) => expect(allergyNames(text)).toEqual([]));
  it("leaves out what the rules hold, and no allergy is held by a diet", () => {
    expect(newAllergies("I'm allergic to eggs and kiwi", { profiles: [], foods: ["egg"] })).toEqual(["kiwi"]);
    expect(newAllergies("I'm allergic to peanuts and kiwi", { profiles: ["allergy_peanut"], foods: ["kiwi"] })).toEqual([]);
    expect(newAllergies("I'm allergic to eggs", { profiles: ["vegan"], foods: [] })).toEqual(["egg"]);
  });
  it("gives names that the food rules block, in one food and in many", () => {
    const verdict = (rule: string, foodName: string) => evaluatePolicy(loadProfile({ avoid_allergens: [rule] }), { foodRefId: null, allergenTags: [], category: null, onEatsList: false, onAvoidList: false, foodName }).verdict;
    for (const [text, food] of [["I'm allergic to strawberries", "Strawberries, raw"], ["I'm allergic to mustard", "Mustard, yellow"], ["Garlic powder gives me hives", "Garlic, raw"], ["I'm allergic to asparagus", "Asparagus"]] as const) {
      const [name] = allergyNames(text); expect(verdict(name, food), text).toBe("blocked"); expect(verdict(name, "Chicken breast"), text).toBe(provesOthers(name) ? "allowed" : "unverified");
    }
  });
});

describe("the card", () => {
  it("names each food, and says what a food without proof does to the plan", () => {
    const one = hydrateNamedAllergies("c", ["kiwi"], []), two = hydrateNamedAllergies("c", ["tree-nut", "mustard"], ["mustard"]);
    for (const card of [one, two]) expect(uiBlockSchema.safeParse(card).success).toBe(true);
    expect([one.label, one.requiresUserConfirmation, one.do]).toEqual(["Leave out kiwi", false, ["Show “Not verified” on food that I cannot check for kiwi, and keep it out of your plan."]]);
    expect([two.label, two.requiresUserConfirmation, two.items.map(itemLabel)]).toEqual(["Leave out tree nuts and mustard", true, ["contains tree nut", "contains mustard"]]);
    expect(two.do[0]).toContain("That is most food for mustard, until you check the labels.");
  });
  stubCoachEnv();
  const ME = uid("a1");
  const rules = (avoid_allergens: string[]) => ({ constraint_profiles: [{ rev: 1, conditions: [], notes: null, avoid_allergens, avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] });
  async function cards(text: string, tables: Record<string, Row[]> = {}) {
    const d = makeDb(tables);
    await runTurn(d.client, d.client, ME, turnReq(text) as never, { classifyIntent: noClassify(), generate: modelSteps(finalStep("Thanks for telling me.")) as never, ports: emptyPorts() as never } as never);
    const calls = msgWrites(d.writes).find((w) => w.row.role === "assistant")!.row.tool_calls as { blocks?: { kind: string; profileId: string; items: { facet: string }[] }[] } | null;
    return (calls?.blocks ?? []).filter((b) => b.kind === "dietary_profile_proposal").map((b) => [b.profileId, ...b.items.map((i) => i.facet)]);
  }
  it("comes for any named allergy, and never with an empty place", async () => {
    expect(await cards("I'm allergic to kiwi and mango")).toEqual([["allergy_other_named", "contains_allergen:kiwi", "contains_allergen:mango"]]);
    expect(await cards("I have a kiwi allergy")).toEqual([["allergy_other_named", "contains_allergen:kiwi"]]);
    expect(await cards("I'm allergic to eggs and kiwi")).toEqual([["allergy_other_named", "contains_allergen:egg", "contains_allergen:kiwi"]]);
    for (const text of ["I have histamine intolerance", "Remove my kiwi allergy", "I'm allergic to stone fruit"]) expect(await cards(text), text).toEqual([]);
  });
  it("keeps the card of a profile for the one allergy that has it, and asks for nothing that is held", async () => {
    expect(await cards("I'm allergic to eggs")).toEqual([["allergy_egg", "contains_egg"]]);
    expect((await cards("I'm vegan"))[0][0]).toBe("vegan");
    expect(await cards("I'm allergic to eggs and kiwi", rules(["egg"]))).toEqual([["allergy_other_named", "contains_allergen:kiwi"]]);
    for (const text of ["I'm allergic to eggs, what can I eat?", "I'm allergic to kiwi, what can I eat?"]) expect(await cards(text, rules(["egg", "kiwi"])), text).toEqual([]);
  });
});
