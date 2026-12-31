/** An allergy that somebody tells of becomes names for the food rules, and a card with a Confirm. No name is a guess. */
import { describe, expect, it } from "vitest";
import { hydrateNamedAllergies } from "@/lib/coach/blocks/hydrate-dietary-profile";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { itemLabel } from "@/lib/policy/profiles/confirm-item";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { allergyNames, newAllergies, provesOthers } from "@/lib/server/coach-turn/allergy-names";
import { CHECK_THE_CARD, nothingToConfirm } from "@/lib/server/coach-turn/reply";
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
    // What they like, want or eat is no allergy, also right behind one.
    ["I'm allergic to peanuts, I want eggs, chicken and rice", ["peanut"]], ["Male, 30, allergies: peanuts, favorite foods: salmon, eggs", ["peanut"]], ["Female 28, allergic to peanuts, loves salmon, eggs, rice", ["peanut"]],
    ["Allergies: eggs, likes: kiwi, mango", ["egg"]], ["I'm allergic to peanuts, eggs for breakfast please", ["peanut"]], ["I'm allergic to kiwi and don't like mango", ["kiwi"]],
    // An exception is no allergy.
    ["I'm allergic to nuts apart from cashews", ["tree-nut", "peanut"]], ["I'm allergic to nuts except peanuts", ["tree-nut"]], ["I'm allergic to shellfish apart from squid", ["shellfish"]], ["I'm allergic to kiwi not mango", ["kiwi"]], ["No allergies except peanuts", ["peanut"]],
    ["I'm only allergic to kiwi", ["kiwi"]], ["I'm allergic to raw eggs but cooked eggs are fine", ["egg"]],
    // The whole list, in each way to write one.
    ["I'm allergic to milk, eggs, fish, shellfish, tree nuts, peanuts, wheat, soy and sesame", ["dairy", "egg", "fish", "shellfish", "tree-nut", "peanut", "wheat", "soy", "sesame"]],
    ["My allergies include kiwi and mango", ["kiwi", "mango"]], ["I'm allergic to the following: kiwi, mango", ["kiwi", "mango"]], ["Kiwi and mango trigger my allergies", ["kiwi", "mango"]], ["Allergies: 1. kiwi 2. mango", ["kiwi", "mango"]],
    ["My allergies:\n1. kiwi (severe)\n2. mango", ["kiwi", "mango"]], ["Food allergies: kiwi; mango / garlic", ["kiwi", "mango", "garlic"]], ["I can't have kiwi, mango or garlic, I'm allergic", ["kiwi", "mango", "garlic"]], ["No kiwi please, I'm allergic", ["kiwi"]],
    ["I react badly to kiwi", ["kiwi"]], ["I have a latex allergy so no bananas, kiwi or avocado", ["banana", "kiwi", "avocado"]], ["I ate shrimp yesterday and my throat swelled up", ["shrimp"]],
    // Theirs, next to that of somebody else.
    ["I'm allergic to kiwi and my husband is allergic to eggs", ["kiwi"]], ["My son is allergic to eggs, I'm allergic to kiwi", ["kiwi"]], ["My wife and I are allergic to kiwi", ["kiwi"]], ["My mom says I'm allergic to kiwi", ["kiwi"]], ["Don't forget I'm allergic to kiwi", ["kiwi"]],
    ["I'm allergic to cashew nuts, king prawns and kiwi fruit", ["cashew", "prawn", "kiwi"]],
    // A person in it, and still their own.
    ["Mom of two, allergic to peanuts", ["peanut"]], ["Vegan mom, allergic to eggs", ["egg"]], ["35, dad, two kids, allergic to shellfish, want to lose 15 lbs", ["shellfish"]],
    ["my wife loves eggs im allergic to eggs", ["egg"]], ["Same as my sister, allergic to kiwi", ["kiwi"]], ["My wife is allergic to kiwi and so am I", ["kiwi"]], ["They found a kiwi allergy", ["kiwi"]], ["As a mom I'm allergic to kiwi", ["kiwi"]],
    ["Shrimp is my worst allergy", ["shrimp"]], ["Gluten is my intolerance", ["gluten"]], ["Kiwi has caused me allergies", ["kiwi"]],
    ["I thought you knew I'm allergic to peanuts", ["peanut"]], ["I suppose I'm allergic to peanuts", ["peanut"]],
    // They like it, and cannot have it.
    ["I love kiwi but it gives me hives", ["kiwi"]], ["I like kiwi but I'm allergic", ["kiwi"]], ["My husband loves kiwi but I'm allergic to it", ["kiwi"]], ["Drop the shrimp, I'm allergic", ["shrimp"]], ["I love eggs but I'm allergic to kiwi", ["kiwi"]], ["I love eggs, but kiwi gives me hives", ["kiwi"]],
    ["No allergies but eggs upset my stomach", ["egg"]], ["I threw up last night from shrimp, it always makes me sick", ["shrimp"]],
    // A list with more than one colon.
    ["Allergies: peanuts: severe, eggs: mild", ["peanut", "egg"]], ["Allergies: food: peanuts, eggs", ["peanut", "egg"]], ["Diet: vegan, allergy: soy", ["soy"]],
  ])("of %s", (text, names) => expect(allergyNames(text)).toEqual(names));
  it.each(["I'm not allergic to kiwi", "My son is allergic to kiwi", "Is kiwi a common allergy?", "Remove my kiwi allergy", "I'm allergic to nickel", "I don't eat pork", "I can't stand mushrooms", "I had a kiwi allergy as a child",
    // No list knows these as one ingredient, so no card says that it leaves them out.
    "I'm allergic to stone fruit", "Pizza makes me sick", "I'm allergic to avocado toast", "Fruit gives me a rash", "What's for dinner?", "I'm allergic to stone fruit but not cherries", "I'm allergic to everything but chicken",
    "No allergies, I like kiwi and mango", "I have no allergies, I eat fish and rice", "No food allergies, just eat eggs and chicken", "Allergies: none, I eat eggs, chicken",
    "She's allergic to kiwi", "Mia's allergic to kiwi", "I cook for my wife. She's allergic to shrimp.", "Wife's allergies: shrimp", "My daughter: kiwi allergy", "I don't eat dairy since baby is allergic",
    "Take kiwi off my allergies", "Undo the kiwi allergy", "My kiwi allergy is gone", "Recipe for a kiwi allergy", "What if I'm allergic to kiwi?", "Forget that I'm allergic to kiwi", "Imagine I'm allergic to kiwi", "I thought I was allergic to kiwi", "Tom has a nut allergy", "My wife's allergic to eggs and loves kiwi", "I love eggs but I have allergies", "Drop the shrimp, I'm allergic to cats", "The chicken last night made me sick", "Too much chocolate makes me sick",
    // They say that they have none, or it is the other food, or the other person.
    "I love eggs, I'm not allergic", "I like kiwi and I'm not allergic", "I want kiwi, I'm not allergic to it", "Remove the kiwi, I'm not allergic to it", "I love mango but I'm never allergic",
    "I love mango but pizza gives me hives when I eat it", "I want eggs but stone fruit gives me hives when I eat them", "I like chicken but avocado toast makes me sick when it is old", "I love kiwi but the baby gets hives from it",
    "My wife is allergic to kiwi and loves mango like me", "My wife is allergic to kiwi and tired, so am I", "My son is allergic to eggs and loves sports like me"])("gives none for %s", (text) => expect(allergyNames(text)).toEqual([]));
  it("reads a list of 500 lines in time", () => {
    const start = performance.now(); expect(allergyNames(`Allergies:\n${"egg\n".repeat(500)}`)).toEqual(["egg"]); expect(performance.now() - start).toBeLessThan(2_000);
  });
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
    expect(two.do[0]).toContain("That is nearly all food for mustard, until you check the labels.");
    // However many there are, the card fits its limits.
    const many = ["mustard", "cilantro", "cinnamon", "turmeric", "black pepper", "sulfite", "passion fruit", "poppy seed", "dragon fruit", "sweet potato", "green bean", "bell pepper", "kidney bean", "pine nut", "brazil nut", "watermelon", "strawberry", "blueberry", "pineapple", "asparagus"];
    for (const count of [4, 6, 20]) { const card = hydrateNamedAllergies("c", many.slice(0, count), many.slice(0, count)); expect(uiBlockSchema.safeParse(card).success, String(count)).toBe(true); expect(card.items).toHaveLength(count); }
    expect(hydrateNamedAllergies("c", many, []).label).toBe("Leave out 20 foods");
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
    expect((await cards("Allergies: mustard, cilantro, cinnamon, turmeric, black pepper, sulfites"))[0]).toHaveLength(7);
    for (const text of ["My son is allergic to eggs", "I have histamine intolerance", "Remove my kiwi allergy", "I'm allergic to stone fruit"]) expect(await cards(text), text).toEqual([]);
  });
  it("keeps the card of a profile for the one allergy that has it, and asks for nothing that is held", async () => {
    expect(await cards("I'm allergic to eggs")).toEqual([["allergy_egg", "contains_egg"]]);
    expect((await cards("I'm vegan"))[0][0]).toBe("vegan");
    for (const [text, id] of [["Married, two kids, celiac", "celiac"], ["my husband cooks im celiac", "celiac"], ["Before I forget: I have celiac disease", "celiac"], ["My wife knows about my peanut allergy", "allergy_peanut"]]) expect((await cards(text))[0]?.[0], text).toBe(id);
    expect(await cards("I'm allergic to eggs and kiwi", rules(["egg"]))).toEqual([["allergy_other_named", "contains_allergen:kiwi"]]);
    for (const text of ["I'm allergic to eggs, what can I eat?", "I'm allergic to kiwi, what can I eat?"]) expect(await cards(text, rules(["egg", "kiwi"])), text).toEqual([]);
  });
  it("is promised only when it comes, and says that something can be missing", async () => {
    const said = async (text: string, reply: string, tables: Record<string, Row[]> = {}, again = "Your food rules have that.") => {
      const d = makeDb(tables);
      await runTurn(d.client, d.client, ME, turnReq(text) as never, { classifyIntent: noClassify(), verifyReply: async () => ({ flagged: false, p: 0 }), generate: modelSteps(finalStep(reply), finalStep(again)) as never, ports: emptyPorts() as never } as never);
      return msgWrites(d.writes).find((w) => w.row.role === "assistant")!.row.content as string;
    };
    const promise = "I put a card below. Tap Confirm to add it to your food rules.";
    expect(await said("I'm allergic to kiwi", promise)).toBe(promise);
    expect(await said("I'm allergic to kiwi", promise, rules(["kiwi"]))).not.toContain("Tap Confirm");
    // The same promise twice: the words are about the food rules, and not about amounts.
    for (const [text, tables] of [["I'm allergic to kiwi", rules(["kiwi"])], ["My daughter has a peanut allergy", {}]] as const) expect(await said(text, promise, tables, promise), text).toBe(nothingToConfirm(text));
    expect(await said("Make my dinner bigger", "It is ready. Tap Confirm to save it.", {}, "It is ready. Tap Confirm to save it.")).toBe("There is no new card to confirm. Tell me once more what you want to change.");
    expect(await said("I'm allergic to kiwi and rambutan", promise)).toBe(`${promise}\n\n${CHECK_THE_CARD}`);
  });
});
