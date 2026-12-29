import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { asksToLog, type LogAction, namesFood, ownFood, withPlainTitles } from "@/lib/coach/own-food";
import { plainAnswer } from "@/lib/coach/plain-answer";
import { projectLogText } from "@/lib/coach/log-confirmation";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { FoodHit } from "@/lib/coach/executors";
import { baseTurnPorts, evEntry, fakeTurnDb, foodHit, lastAssistant, noRules, refId, TURN_REQ, type Writes } from "./_w4c3_reply_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => vi.unstubAllEnvs());

const ASK = "Hey, I'm about to have some overnight oats. Could you log that for me? I'm also not sure how many calories it is, but should I send you a photo of the size or something?";
const OATS = "overnight oats", PHOTO = "Yes, send a photo of the bowl and I will size your overnight oats.";
const macros = { proteinPer100g: 5, carbsPer100g: 20, fatPer100g: 4 };
const FOODS: [RegExp, FoodHit][] = [
  [/overnight/, foodHit({ foodRefId: refId(1), name: "Overnight oats", kcalPer100g: 140, ...macros })],
  [/oats/, foodHit({ foodRefId: refId(2), name: "Rolled oats, dry", kcalPer100g: 380, ...macros, allergenTags: [] })],
  [/almond/, foodHit({ foodRefId: refId(4), name: "Almond butter", kcalPer100g: 610, ...macros })],
  [/milk/, foodHit({ foodRefId: refId(3), name: "Milk, whole", kcalPer100g: 60, ...macros, allergenTags: ["dairy"] })],
];
const searchFoods = async (_user: string, query: string) => FOODS.filter(([words]) => words.test(query.toLowerCase())).slice(0, 1).map(([, hit]) => hit);
const rule = (allergen: string) => [{ avoid_allergens: [allergen], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }];
const DISH = { kind: "log_meal", date: "2026-09-11", slot: "meal-1", title: "Overnight oats", stringArgs: ["09:00"], items: [{ name: "rolled oats", grams: 50 }, { name: "milk", grams: 150 }] };
const PARTS = [{ name: "rolled oats", grams: 50 }, { name: "milk", grams: 150 }];
const LEFT_OUT = "I left the additional advice out because I could not verify it against your food rules.";
const LOGGED = [{ kind: "log_meal", date: "2026-09-11", slot: "meal-1", items: [{ name: "overnight oats", grams: 200 }] }] as unknown as LogAction[];

async function answer(text: string, body: Record<string, unknown> = {}, ask = ASK, allergen = "fish") {
  resetRateLimits();
  const writes: Writes = { rows: [] };
  await runTurn(fakeTurnDb({ constraint_profiles: rule(allergen) }, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: ask }, {
    generate: vi.fn().mockResolvedValue({ kind: "final", text, ...body }) as never, ports: { ...baseTurnPorts, searchFoods }, now: () => 0, newId: () => crypto.randomUUID(),
    replyCheck: { searchFoods, profileRules: noRules }, verifyReply: (async () => ({ flagged: false })) as never });
  const row = lastAssistant(writes);
  return { content: row.content, logged: row.tool_calls.actions.map((a) => a.kind), titles: (row.tool_calls.actions as { title?: string }[]).map((a) => a.title), options: row.tool_calls.blocks.filter((b) => b.kind === "quick_replies") };
}

describe("a food that they ask the coach to log", () => {
  it("is logged by what goes into it, with the answer to their other question", async () => {
    for (const said of ["Logged overnight oats with 50 g oats and 150 g milk at 09:00.", "Logged a usual bowl of overnight oats, about 200 g."]) {
      const got = await answer(`${said} A photo of the bowl sizes it better.`, { actions: [DISH], suggestions: PARTS });
      expect([got.logged, isReask(got.content), got.content.startsWith(`${said} A photo of the bowl sizes it better.`), got.content.includes("Eats")]).toEqual([["log_meal"], false, true, false]);
    }
  });

  it("is logged with a mark on the part that their rules leave out", async () => {
    const got = await answer("Logged overnight oats with 50 g oats and 150 g milk. A photo sizes it better.", { actions: [DISH], suggestions: PARTS }, ASK, "dairy");
    expect([got.logged, got.content.includes("Off-plan: milk."), got.content.includes("A photo sizes it better.")]).toEqual([["log_meal"], true, true]);
  });

  it("stays logged when other advice in the answer does not pass, however they asked", async () => {
    for (const ask of [ASK, "Add overnight oats to breakfast", "Log overnight oats, 200 g"]) {
      const got = await answer("Logged overnight oats. Add almond butter for more protein.", { actions: [DISH], suggestions: PARTS }, ask);
      expect([ask, got.logged, got.content.includes("almond"), got.content.startsWith("Logged overnight oats. I left the additional advice out")]).toEqual([ask, ["log_meal"], false, true]);
    }
    const other = await answer("Logged overnight oats. Add almond butter for more protein.", { actions: [DISH], suggestions: PARTS }, "I had to skip the overnight oats");
    expect(other.logged).toEqual([]);
  });

  it("is never called fine, and never left without a way to log it", async () => {
    const note = "I couldn\u2019t check overnight oats against your food rules.";
    for (const claim of ["Overnight oats are gluten free, so how big was the bowl?", "You can absolutely have the overnight oats, 200 g.", "I can't confirm the brand and overnight oats never have wheat in them.", "Enjoy your overnight oats!", "Overnight oats are safe for you.", "Overnight oats fit your food rules."]) {
      const got = await answer(claim, {}, ASK, "gluten");
      expect([claim, got.content]).toEqual([claim, `Tell me the size or the grams, and I\u2019ll log it. ${LEFT_OUT} ${note}`]);
    }
    const mixed = await answer("I couldn't check the overnight oats against your food rules. How big was the bowl?");
    expect(mixed.content).toBe(`How big was the bowl? ${note}`);
    for (const praise of ["You're good to go.", "Totally fine.", "It's 300 kcal and perfectly fine.", "They are gluten free."]) {
      const got = await answer(`Logged a usual bowl of overnight oats. ${praise}`, { actions: [DISH], suggestions: PARTS }, ASK, "gluten");
      expect([praise, got.logged, got.content.startsWith("Logged a usual bowl of overnight oats. "), got.content.includes(praise)]).toEqual([praise, ["log_meal"], true, false]);
    }
  });

  it("does not come back as the next meal", async () => {
    for (const [ask, text] of [["I had overnight oats. Dinner?", "Dinner: 300 g overnight oats."], ["I had overnight oats. I'm still hungry", "Two more bowls of overnight oats."], ["I had overnight oats. Can you plan dinner?", "Have overnight oats, 300 g."]] as const)
      expect([ask, isReask((await answer(text, {}, ask)).content)]).toEqual([ask, true]);
  });

  it("stays logged without the claim that only the model makes", async () => {
    for (const [title, text] of [["Gluten-free overnight oats", "Logged gluten-free overnight oats."], ["Overnight oats good for celiacs", "Logged overnight oats, good for celiacs."], ["Fine overnight oats", "Logged your overnight oats, fine for you."]] as const) {
      const got = await answer(text, { actions: [{ ...DISH, title }], suggestions: PARTS }, ASK, "gluten");
      expect([title, got.titles[0]?.toLowerCase(), got.content.startsWith("Your food record is ready."), /free|celiac|fine/i.test(got.content)]).toEqual([title, OATS, true, false]);
      const asked = await answer(text, { actions: [{ ...DISH, title }], suggestions: PARTS }, "Log my overnight oats. Are they good for celiacs?", "gluten");
      expect([title, asked.titles, /free|celiac|fine/i.test(asked.content)]).toEqual([title, [got.titles[0]], false]);
    }
  });

  it("is said to be logged with the amounts of the log only", async () => {
    for (const wrong of ["Logged 1,200 g of overnight oats.", "Logged overnight oats with 200 g milk.", "I've added 500 g of overnight oats to breakfast.", "Logged 20 oz of overnight oats.", "Logged 1,200 g of overnight oats, tell me if it was more.", "Logged 500 g of overnight oats, how big was the bowl?", "A 1,200 g bowl of overnight oats is logged.", "Tell me if it was more, I logged 1,200 g of overnight oats.", "Your overnight oats were 500 g, was it more?", "Logged overnight oats with milk (50 g) and oats (150 g)."]) {
      const got = await answer(wrong, { actions: [DISH], suggestions: PARTS });
      expect([wrong, got.logged, got.content.startsWith("Your food record is ready.")]).toEqual([wrong, ["log_meal"], true]);
    }
    for (const right of ["Logged 200 g of overnight oats.", "I used 50 g oats and 150 g milk.", "Logged overnight oats with 150 ml milk.", "It was 200 g.", "Logged 200 g of overnight oats, tell me if it was more than 1,300 g.", "Your overnight oats were 200 g, was it more?", "Logged 7 oz of overnight oats."]) {
      const got = await answer(`${right} Send a photo.`, { actions: [DISH], suggestions: PARTS });
      expect([right, got.logged, got.content.startsWith(`${right} Send a photo.`)]).toEqual([right, ["log_meal"], true]);
    }
  });

  it("can be named in an answer that logs nothing, which says that it was not checked", async () => {
    expect(await answer(PHOTO)).toEqual({ content: `${PHOTO} I couldn’t check overnight oats against your food rules.`, logged: [], titles: [], options: [] });
  });

  it("is still held back when they ask leave, and when only the coach names it", async () => {
    for (const [text, ask] of [[PHOTO, "Can I have overnight oats?"], ["Try overnight oats.", "dinner?"],
      ["Logged it. Try almond butter with it.", ASK]] as const) {
      const got = await answer(text, {}, ask);
      expect([text, isReask(got.content), got.content.includes(text)]).toEqual([text, true, false]);
    }
    const unasked = await answer("Logged overnight oats.", { actions: [DISH], suggestions: PARTS }, "What should I have for breakfast?");
    expect([unasked.logged, isReask(unasked.content)]).toEqual([[], true]);
    expect(isReask((await answer("Send a photo of the milk.", {}, "I had milk, log it", "dairy")).content)).toBe(true);
  });
});

describe("whose food it is", () => {
  const own = (question: string, name: string = OATS, earlier: string[] = []) => ownFood(question, earlier)(name);
  const rows = (texts: readonly string[], heard: (text: string) => boolean) => texts.map((text) => [text, heard(text)]);
  const all = (texts: readonly string[], value: boolean) => texts.map((text) => [text, value]);

  it("is theirs when they eat it, log it or count it", () => {
    const texts = [ASK, "log my overnight oats", "I just had overnight oats", "Had overnight oats for breakfast", "I’m eating overnight oats", "overnight oats, can you log it?",
      "how many calories in overnight oats?", "add overnight oats to my log", "I forgot to log my overnight oats", "Breakfast was overnight oats"];
    expect(rows(texts, (text) => own(text))).toEqual(all(texts, true));
  });

  it("is not when they ask for advice, or did not have it", () => {
    const texts = ["Can I have overnight oats?", "should I eat overnight oats", "Are overnight oats ok for me? log it", "what about overnight oats?", "suggest something like overnight oats",
      "don't log the overnight oats", "I didn't have overnight oats", "I had no overnight oats", "I wish I had overnight oats", "if I had overnight oats", "dinner?"];
    expect(rows(texts, (text) => own(text))).toEqual(all(texts, false));
    expect([own("I had overnight oats", "oats"), own("I had rice milk", "rice"), own("I had a gluten-free pizza", "pizza")]).toEqual([false, false, true]);
  });

  it("is still theirs in the messages after it, unless they ask for something new", () => {
    expect([own("make it a bigger bowl", OATS, [ASK]), own("yes", OATS, [ASK]), own("dinner?", OATS, [ASK]), own("can I have it again?", OATS, [ASK])]).toEqual([true, true, false, false]);
  });

  it("asks for the log in more than one way", () => {
    const texts = ["Could you log that for me?", "please track it", "I ate eggs", "Add overnight oats to breakfast", "Breakfast was overnight oats", "Please save overnight oats as my breakfast", "put down overnight oats",
      "I did not log my breakfast yet. I had overnight oats", "Log overnight oats, and tell me if I should add more protein", "I'm having overnight oats, please note it", "Register my overnight oats", "log it, I don't know the calories"];
    expect(rows(texts, asksToLog)).toEqual(all(texts, true));
  });

  it("asks for no log when they did not eat it, only suppose it, or ask whether to", () => {
    const texts = ["could I log it?", "never log it", "I will eat eggs", "I had no pizza today", "I had to skip the pizza", "I ate nothing, not even pizza", "I finished work, pizza tonight!", "I ate everything except the pizza",
      "I nearly ate pizza", "I would have had pizza", "If I had pizza, tell me"];
    expect(rows(texts, asksToLog)).toEqual(all(texts, false));
    expect([namesFood("log two eggs", "eggs"), namesFood("log chicken wrap", "wrap"), namesFood("log grilled chicken salad", "chicken salad")]).toEqual([true, false, true]);
  });
});

describe("what an answer can say about their own unchecked food", () => {
  const says = (reply: string, logs: LogAction[] = []) => plainAnswer(reply, [ASK], [OATS], logs, []);

  it("is not that it is fine, what is in it, or to eat it", () => {
    for (const text of ["It fits your rules.", "It's safe.", "Overnight oats are fine for you, 200 g.", "Has no dairy.", "They are gluten free, 200 g.", "They don't contain gluten.", "Overnight oats, 200 g, are approved for you.",
      "Your overnight oats are halal, how many bowls?", "Is it halal? Yes.", "I could not check it, but it is safe.", "Yes, you can have it.", "Yes, 200 g is fine.", "Yes, you can.", "Sure.", "A 200 g bowl of overnight oats is an excellent choice.", "Overnight oats have only vegetables, 200 g.",
      "Have 200 g of overnight oats.", "You can have 200 g.", "And then have a bowl, 200 g.", "Dinner: 300 g overnight oats.", "Dinner is overnight oats, 300 g.", "Two more bowls of overnight oats.", "Two more bowls.", "How about 300 g of it?", "Logged 200 g, and you can have it now.", "Overnight oats work for you, send a photo.", "Logged, now add two more bowls.", "300 g is yours.", "It has 0 g gluten.", "It has less than 1 g of fish.", "You have 900 kcal left for overnight oats.", "I put overnight oats in dinner tonight, 300 g.", "Add 50 g of overnight oats.", "You need 300 g of overnight oats.", "Have it again tomorrow."])
      expect([text, says(text)]).toEqual([text, ""]);
  });

  it("is how big it was, how many calories it has, that it is logged, and that a photo helps", () => {
    for (const text of ["How big was the bowl?", "How much of the overnight oats did you have tonight?", "A usual bowl of overnight oats has about 350 kcal.", "Overnight oats come to about 350 kcal.", "You have 1,400 kcal left today.", "Was it a whole bowl or a few slices?",
      "Great, logged your overnight oats, about 350 kcal.", "I have logged your overnight oats.", "That is about 350 kcal.", "About 350 kcal.", "Tell me if you had more.", "Yes, a photo of the bowl helps.", "Have you got a photo of the overnight oats?",
      "Yes, send a photo if yours looks different: tap the plus button next to the text box.", "If you log the photo, tell me and I take this one off."]) expect([text, says(text, LOGGED)]).toEqual([text, text]);
  });

  it("is read at once, however long the sentence", () => {
    const from = performance.now();
    for (const part of ["12:30 ", "a bowl of ", "300 g, ", "a snack ", "how big was the bowl ", "send a photo of a bowl if it was a bowl "]) for (const size of [20, 250, 4000]) says(`Logged ${part.repeat(400).slice(0, size)} zzz.`);
    expect(performance.now() - from).toBeLessThan(2_000);
  });

  it("names no food of theirs that the check has just held back", () => {
    expect(plainAnswer("Logged. Your salmon is 200 g, about 300 kcal.", ["Can I have salmon?", "log my pizza"], [], LOGGED, [])).toBe("Logged.");
  });

  it("leaves out the sentence that says more, and keeps the ones beside it", () => {
    expect(says("Logged your overnight oats. They are perfectly fine. Yes, send a photo.", LOGGED)).toBe("Logged your overnight oats. Yes, send a photo.");
  });

  it("never calls a food gluten-free, and lets a log be called so when they did", () => {
    const log = (title: string) => ({ kind: "log_meal", date: "2026-09-11", slot: "meal-1", title, items: [{ name: "gluten-free bread", grams: 50 }] }) as unknown as LogAction;
    const titled = (title: string, question: string) => withPlainTitles([log(title)], [question])[0].title;
    for (const [question, title] of [["log my gluten-free bread", "Gluten-free bread"], ["log my bread", "Bread"], ["Is the gluten-free bread okay? Log it", "Bread"]] as const)
      expect([question, titled("Gluten-free bread", question), plainAnswer("Logged your bread. It is gluten-free, 50 g.", [question], ["bread"], [log(title)], [])]).toEqual([question, title, ""]); // "bread" is not the whole name of what the log holds, and the claim has no form.
    expect(titled("GF ramen with eggs", "log my ramen")).toBe("Ramen with eggs");
    const titles = ["Dairy-free vegetable lasagna", "Eggs (dairy-free) and toast", "Chicken salad, no dairy", "Bread for celiacs", "Best for you bread", "Good Culture yogurt", "Oats and milk", "Gluten-free", "Wheat free oats", "No nuts granola", "GF overnight oats", "Overnight oats within your rules", "Certified gluten-free pizza", "Overnight oats with no nuts and milk", "Big breakfast", "Vegan burger"];
    expect(titles.map((title) => titled(title, "log it"))).toEqual(["Lasagna", "Eggs and toast", "Chicken salad", "Bread", "Bread", "Yogurt", "Oats and milk", undefined, "Oats", "Granola", "Overnight oats", "Overnight oats", "Pizza", "Overnight oats", "Big breakfast", "Burger"]);
  });
});

describe("a sentence that confirms the log of a dish", () => {
  const at = { slot: "meal-1", at: "09:00", occasion: "breakfast", title: "Overnight oats" };
  const items = [{ name: "rolled oats", grams: 50, foodRefId: refId(2), ...at }, { name: "milk", grams: 150, foodRefId: refId(3), ...at }];
  const advice = (text: string) => projectLogText(text, items, { "Rolled oats, dry": evEntry({ foodRefId: refId(2) }), "Milk, whole": evEntry({ foodRefId: refId(3) }) }).advice;

  it("leaves only the name of the dish to be checked", () => {
    for (const text of ["Logged overnight oats.", "I've logged a usual bowl of overnight oats: 50 g rolled oats and 150 g whole milk at 09:00.", "Logged your overnight oats for breakfast, about 200 g."])
      expect([text, advice(text)]).toEqual([text, "Overnight oats."]);
    expect(advice("Logged 50 g oats and 150 g milk, about 350 kcal.")).toBe("");
  });

  it("is checked in full when one word, amount, time or meal is not that of the log", () => {
    for (const text of ["Logged overnight oats with honey.", "Logged overnight oats with 60 g oats.", "Logged overnight oats with 150 g oats and 50 g milk.", "Logged overnight oats at 10:00.", "Logged overnight oats for lunch.", "Logged overnight oats, try almond butter next time."])
      expect(advice(text)).toBe(text);
  });
});
