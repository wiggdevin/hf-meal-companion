import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { asksToLog, namesFood, ownFood, saysItFits } from "@/lib/coach/own-food";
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

async function answer(text: string, body: Record<string, unknown> = {}, ask = ASK, allergen = "fish") {
  resetRateLimits();
  const writes: Writes = { rows: [] };
  await runTurn(fakeTurnDb({ constraint_profiles: rule(allergen) }, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: ask }, {
    generate: vi.fn().mockResolvedValue({ kind: "final", text, ...body }) as never, ports: { ...baseTurnPorts, searchFoods }, now: () => 0, newId: () => crypto.randomUUID(),
    replyCheck: { searchFoods, profileRules: noRules }, verifyReply: (async () => ({ flagged: false })) as never });
  const row = lastAssistant(writes);
  return { content: row.content, logged: row.tool_calls.actions.map((a) => a.kind), options: row.tool_calls.blocks.filter((b) => b.kind === "quick_replies") };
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

  it("stays logged when other advice in the answer does not pass", async () => {
    const got = await answer("Logged overnight oats. Add almond butter for more protein.", { actions: [DISH], suggestions: PARTS });
    expect([got.logged, got.content.includes("almond"), got.content.startsWith("Your food record is ready.")]).toEqual([["log_meal"], false, true]);
  });

  it("can be named in an answer that logs nothing, which says that it was not checked", async () => {
    expect(await answer(PHOTO)).toEqual({ content: `${PHOTO} I couldn’t check overnight oats against your food rules.`, logged: [], options: [] });
  });

  it("is still held back when the answer calls it safe, when they ask leave, and when only the coach names it", async () => {
    for (const [text, ask] of [["Overnight oats are safe for you.", ASK], ["Overnight oats fit your food rules.", ASK], [PHOTO, "Can I have overnight oats?"], ["Try overnight oats.", "dinner?"],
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
  const own = (text: string, name: string = OATS, earlier: string[] = []) => ownFood(text, earlier)(name);

  it("is theirs when they eat it, log it or count it", () => {
    for (const text of [ASK, "log my overnight oats", "I just had overnight oats", "Had overnight oats for breakfast", "I’m eating overnight oats", "overnight oats, can you log it?",
      "how many calories in overnight oats?", "add overnight oats to my log", "I forgot to log my overnight oats"]) expect([text, own(text)]).toEqual([text, true]);
  });

  it("is not when they ask for advice, or did not have it", () => {
    for (const text of ["Can I have overnight oats?", "should I eat overnight oats", "Are overnight oats ok for me? log it", "what about overnight oats?", "suggest something like overnight oats",
      "don't log the overnight oats", "I didn't have overnight oats", "I wish I had overnight oats", "if I had overnight oats", "dinner?"]) expect([text, own(text)]).toEqual([text, false]);
    expect([own("I had overnight oats", "oats"), own("I had rice milk", "rice"), own("I had a gluten-free pizza", "pizza")]).toEqual([false, false, true]);
  });

  it("is still theirs in the messages after it, unless they ask for something new", () => {
    expect([own("make it a bigger bowl", OATS, [ASK]), own("yes", OATS, [ASK]), own("dinner?", OATS, [ASK]), own("can I have it again?", OATS, [ASK])]).toEqual([true, true, false, false]);
  });

  it("asks for the log in more than one way, and never by asking whether to", () => {
    expect(["Could you log that for me?", "please track it", "I ate eggs", "could I log it?", "never log it", "I will eat eggs"].map(asksToLog)).toEqual([true, true, true, false, false, false]);
    expect([namesFood("log two eggs", "eggs"), namesFood("log chicken wrap", "wrap")]).toEqual([true, false]);
  });

  it("hears an answer that calls a food fine", () => {
    for (const text of ["It fits your rules.", "It's safe.", "Overnight oats are fine for you.", "Has no dairy.", "They are gluten-free.", "I could not check it, but it is safe.", "Yes, you can have it.", "Good choice."])
      expect([text, saysItFits(text, ASK)]).toEqual([text, true]);
    for (const text of ["I could not check overnight oats against your food rules.", "It fits your calories.", "Go ahead and send a photo.", "Logged a usual bowl, about 350 kcal."])
      expect([text, saysItFits(text, ASK)]).toEqual([text, false]);
    expect(saysItFits("Logged your gluten-free bread.", "log my gluten-free bread")).toBe(false);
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
    for (const text of ["Logged overnight oats with honey.", "Logged overnight oats with 60 g oats.", "Logged overnight oats at 10:00.", "Logged overnight oats for lunch.", "Logged overnight oats, try almond butter next time."])
      expect(advice(text)).toBe(text);
  });
});
