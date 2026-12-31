/** "I don't eat pork" becomes a card for the food rules, and "I don't eat mushrooms" goes on the Avoid list. */
import { describe, expect, it, vi } from "vitest";
import { hydrateLeaveOut } from "@/lib/coach/blocks/hydrate-dietary-profile";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { localAvoidCommand } from "@/lib/profile/local-avoid-command";
import { foodHit } from "@/tests/coach/_w4c3_reply_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { leavesOut, newLeavesOut } from "@/lib/server/coach-turn/leaves-out";
import { CHECK_THE_CARD, leaveOutLines } from "@/lib/server/coach-turn/reply";
import { BELONGS_IN_RULES } from "@/lib/coach/learn";
import { emptyPorts, finalStep, makeDb, modelSteps, msgWrites, noClassify, stubCoachEnv, turnReq, uid, type Row } from "./_w4c3_turn_harness";

describe("what somebody leaves out", () => {
  it.each<[text: string, names: string[]]>([
    ["I don't eat pork", ["pork"]], ["i dont eat pork", ["pork"]], ["I do not eat beef", ["beef"]], ["I never eat fish", ["fish"]], ["I stopped eating beef", ["beef"]], ["I avoid soy", ["soy"]], ["I'm off dairy", ["dairy"]],
    ["I've cut out gluten", ["gluten"]], ["I'm not eating dairy products", ["dairy"]], ["No pork for me", ["pork"]], ["No pork please", ["pork"]], ["I can't eat pork", ["pork"]], ["I quit dairy last month", ["dairy"]],
    // More than one, and one word for two rules.
    ["I don't eat pork, eggs or fish", ["pork", "egg", "fish"]], ["I don't eat pork. No beef either.", ["pork", "beef"]], ["I don't eat seafood", ["fish", "shellfish"]], ["I don't eat nuts", ["tree-nut", "peanut"]],
    // Another food in the list is not on this card, and the reply says so.
    ["I don't eat pork or mushrooms", ["pork"]], ["I don't eat mushrooms or pork", ["pork"]],
    // The rest of the sentence.
    ["What can I eat if I don't eat eggs?", ["egg"]], ["I don't eat eggs, what can I have?", ["egg"]], ["I don't eat dairy because it is bad for the planet", ["dairy"]], ["I don't eat eggs and I want to lose weight", ["egg"]],
    ["I don't eat pork for religious reasons", ["pork"]], ["I don't eat beef or pork, I eat chicken and fish", ["beef", "pork"]], ["I don't eat fish, I hate the smell", ["fish"]], ["My son and I don't eat pork", ["pork"]],
    // The same rule in other words.
    ["I won't eat pork", ["pork"]], ["dont eat pork", ["pork"]], ["I haven't eaten pork in years", ["pork"]], ["I'm not allowed to eat pork", ["pork"]], ["I don't eat pork these days", ["pork"]], ["I'm dairy free", ["dairy"]], ["I gave up dairy years ago", ["dairy"]],
    ["No pork, no beef", ["pork", "beef"]], ["I don't eat pork and I don't eat beef", ["pork", "beef"]], ["Avoid pork, shellfish, and eggs", ["pork", "shellfish", "egg"]], ["I'm on keto and I don't eat fish", ["fish"]], ["I don't eat pork or drink alcohol", ["pork"]],
    // Another food that they do eat.
    ["I don't eat pork, only beef and fish", ["pork"]], ["I don't eat pork. Eggs and fish.", ["pork"]], ["I don't eat pork. Beef, or chicken?", ["pork"]], ["I don't eat nuts but peanuts are fine", ["tree-nut"]], ["I don't eat seafood but fish is fine", ["shellfish"]],
    ["I don't eat pork but salmon is fine", ["pork"]], ["I don't eat dairy, I drink oat milk", ["dairy"]], ["I don't eat pork, only turkey bacon", ["pork"]], ["I don't eat gluten, are oats ok?", ["gluten"]],
  ])("of %s", (text, names) => expect(leavesOut(text)).toEqual(names));
  it.each(["I don't eat eggs every day", "I don't eat pork at lunch", "I don't eat eggs on weekdays", "I can't eat eggs today", "I don't have eggs left", "I don't eat enough fish", "I don't eat much pork", "I gave up beef for lent",
    // A part of it is fine, so the whole of it is no rule.
    "I don't eat pork but bacon is okay", "I don't eat fish but shrimp is fine", "I don't eat nuts except cashews", "I don't eat pork. Bacon is fine though.", "I don't eat eggs, only the whites", "I don't eat cooked fish", "I don't eat fish. I love salmon though", "I don't eat dairy but feta is fine", "I don't eat dairy. I eat yogurt every day", "I don't eat dairy (except butter)", "I don't eat eggs but mayo is ok",
    // For now, or none of it is there.
    "I can't have dairy this week", "I'm avoiding gluten this week", "I can't eat fish, there is none left", "I don't eat eggs with yolk",
    // They ask, or never said it.
    "Should I avoid gluten?", "Would it help if I cut out dairy?", "What if I don't eat fish?", "I never said I don't eat pork", "It's not true that I don't eat pork", "My wife says \"I don't eat fish\"",
    // Somebody else, a question, another food.
    "My wife doesn't eat pork", "Why don't I eat pork?", "I don't think I eat enough eggs", "I don't eat pork chops", "I don't eat peanut butter", "I don't eat mushrooms", "I don't eat red meat", "I skipped the eggs", "Add pork to my shopping list",
    // An allergy has a card of its own.
    "I'm allergic to eggs", "What's for dinner?"])("gives none for %s", (text) => expect(leavesOut(text)).toEqual([]));
  it("asks for nothing that a rule holds", () => {
    expect(newLeavesOut("I don't eat eggs or pork", { profiles: ["vegan"], foods: [] })).toEqual([]);
    expect(newLeavesOut("I don't eat eggs or pork", { profiles: ["legacy_no_pork"], foods: [] })).toEqual(["egg"]);
    expect(newLeavesOut("I don't eat eggs or pork", { profiles: ["halal"], foods: ["egg"] })).toEqual([]);
    expect(newLeavesOut("I don't eat fish", { profiles: ["vegetarian_lacto_ovo"], foods: [] })).toEqual([]);
  });
});

describe("the card", () => {
  it("names each food, and one tap adds all of it", () => {
    const card = hydrateLeaveOut("c", ["pork", "egg"]);
    expect(uiBlockSchema.safeParse(card).success).toBe(true);
    expect([card.label, card.requiresUserConfirmation, card.do, card.dont]).toEqual(["Leave out pork and eggs", false,
      ["Show “Not verified” on food that I cannot check for pork or eggs, and keep it out of your plan."], ["Suggest food with pork, bacon, ham or eggs."]]);
    expect(card.items.map((i) => i.facet)).toEqual(["contains_ingredient:pork", "contains_allergen:egg"]);
  });
  it("says of bacon and ham what the diet choice does", () => {
    const verdict = (foodName: string) => evaluatePolicy(loadProfile({ avoid_allergens: [] }), { foodRefId: null, allergenTags: [], category: [], onEatsList: false, onAvoidList: false, foodName, preferenceFlags: ["no_pork"] }).verdict;
    expect(["Pork chop, broiled", "Bacon, cooked", "Ham, sliced"].map(verdict)).toEqual(["blocked", "blocked", "blocked"]);
  });
  stubCoachEnv();
  const ME = uid("a1");
  async function turn(text: string, { tables = {}, reply = "Good to know.", ports = {}, ...deps }: { tables?: Record<string, Row[]>; reply?: string; ports?: Row; classifyIntent?: unknown } = {}) {
    const d = makeDb(tables), generate = vi.fn(modelSteps(finalStep(reply)));
    const res = await runTurn(d.client, d.client, ME, turnReq(text) as never, { classifyIntent: noClassify(), generate: generate as never, ports: { ...emptyPorts(), ...ports } as never, ...deps } as never);
    const saved = msgWrites(d.writes).find((w) => w.row.role === "assistant")!.row, calls = saved.tool_calls as { blocks?: { kind: string; profileId: string; items: { facet: string }[] }[] } | null;
    return { cards: (calls?.blocks ?? []).filter((b) => b.kind === "dietary_profile_proposal").map((b) => [b.profileId, ...b.items.map((i) => i.facet)]), content: saved.content as string, asked: generate.mock.calls.length, actions: res.actions };
  }
  it("comes under the reply, without the line about the food rules", async () => {
    const pork = await turn("I don't eat pork");
    expect(pork.cards).toEqual([["leave_out", "contains_ingredient:pork"]]); expect(pork.content).toBe("Good to know.");
    expect((await turn("I don't eat pork or eggs")).cards).toEqual([["leave_out", "contains_ingredient:pork", "contains_allergen:egg"]]);
    // A goal of the same message has its place in the plan, and not on this card.
    expect((await turn("I want to build muscle and I don't eat pork")).cards).toEqual([["leave_out", "contains_ingredient:pork"]]);
    const more = await turn("I don't eat pork or mushrooms");
    expect(more.cards).toHaveLength(1); expect(more.content).toContain(CHECK_THE_CARD); expect(more.content).not.toContain(BELONGS_IN_RULES);
  });
  it("is told to the model only when it comes", async () => {
    const lines = async (text: string, profile: Row = {}) => (await leaveOutLines({ profileInstances: [], profile: { avoid_allergens: [], ...profile } } as never, text)).join();
    expect(await lines("I don't eat pork or eggs")).toContain('"Leave out pork and eggs"');
    expect(await lines("I don't eat pork but bacon is okay")).toBe(""); expect(await lines("I don't eat eggs", { avoid_allergens: ["egg"] })).toBe("");
    expect(await lines("I'm vegan, I don't eat eggs")).toBe(""); expect(await lines("I'm allergic to kiwi. I don't eat pork.")).toBe("");
  });
  it("leaves the card of a diet, of an allergy and of a taste as it was", async () => {
    expect((await turn("I'm vegan, I don't eat eggs")).cards[0][0]).toBe("vegan");
    expect((await turn("I'm allergic to kiwi. I don't eat pork.")).cards).toEqual([["allergy_other_named", "contains_allergen:kiwi"]]);
    expect((await turn("I don't eat eggs, they give me hives")).cards).toEqual([["allergy_other_named", "contains_allergen:egg"]]);
    expect((await turn("I hate cilantro")).cards).toEqual([["food_preferences", "food_named:cilantro"]]);
    expect((await turn("I don't eat eggs", { tables: { constraint_profiles: [{ rev: 1, conditions: [], notes: null, avoid_allergens: ["egg"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] } })).cards).toEqual([]);
  });
  it("comes also when the message reads as a mark for the Avoid list", async () => {
    const intent = { intent: "add_to_avoid", confidence: 0.99, args: { name: "pork" }, argConfidence: { name: 1 }, minArgumentConfidence: 1 };
    const res = await turn("I don't eat pork", { classifyIntent: async () => intent, ports: { searchFoods: async () => [foodHit({ name: "Pork, loin", foodRefId: uid("61") })] } });
    expect([res.asked, res.cards, res.actions]).toEqual([1, [["leave_out", "contains_ingredient:pork"]], []]);
  });
});

describe("any other food", () => {
  it.each(["I don't eat mushrooms", "I never eat mushrooms.", "I do not eat mushrooms at all", "I stopped eating mushrooms", "I can't do mushrooms anymore"])("goes on the Avoid list: %s", (text) => expect(localAvoidCommand(text)).toBe("mushrooms"));
  it.each(["I don't eat mushrooms at lunch", "I don't eat mushrooms and olives", "I don't eat breakfast", "I don't eat much", "I don't eat mushrooms?", "I don't eat mushrooms because they hurt my stomach", "My wife doesn't eat mushrooms", "I can't do mushrooms", "I don't eat blorp"])(
    "and a sentence with more in it goes to the model: %s", (text) => expect(localAvoidCommand(text)).toBeNull());
});
