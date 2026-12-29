// What the own-food answer and log must not do: each case here let a wrong word, log or write through.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { projectLogText } from "@/lib/coach/log-confirmation";
import { plainAnswer } from "@/lib/coach/plain-answer";
import { retainRequestedLogs } from "@/lib/coach/retain-logs";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { FoodHit } from "@/lib/coach/executors";
import { baseTurnPorts, evEntry, fakeTurnDb, foodHit, lastAssistant, noRules, refId, TURN_REQ, type Writes } from "./_w4c3_reply_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => vi.unstubAllEnvs());

const macros = { proteinPer100g: 5, carbsPer100g: 20, fatPer100g: 4 };
const FOODS: [RegExp, FoodHit][] = [
  [/overnight/, foodHit({ foodRefId: refId(1), name: "Overnight oats", kcalPer100g: 140, ...macros })],
  [/oats/, foodHit({ foodRefId: refId(2), name: "Rolled oats, dry", kcalPer100g: 380, ...macros, allergenTags: [] })],
  [/milk/, foodHit({ foodRefId: refId(3), name: "Milk, whole", kcalPer100g: 60, ...macros, allergenTags: ["dairy"] })],
];
const searchFoods = async (_user: string, query: string) => FOODS.filter(([words]) => words.test(query.toLowerCase())).slice(0, 1).map(([, hit]) => hit);
const rule = (allergen: string) => [{ avoid_allergens: [allergen], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }];
const log = (title: string, items: { name: string; grams: number }[]) => ({ kind: "log_meal", date: "2026-09-11", slot: "meal-1", title, stringArgs: ["09:00"], items });
const DISH = log("Overnight oats", [{ name: "rolled oats", grams: 50 }, { name: "milk", grams: 150 }]);
const PARTS = [{ name: "rolled oats", grams: 50 }, { name: "milk", grams: 150 }];
const ASK = "I had overnight oats. Could you log that for me?";
const LEFT_OUT = "I left the additional advice out because I could not verify it against your food rules.";

async function answer(text: string, ask: string, allergen: string, body: Record<string, unknown> = {}) {
  vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64url"));
  resetRateLimits();
  const writes: Writes = { rows: [] };
  await runTurn(fakeTurnDb({ constraint_profiles: rule(allergen) }, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: ask }, {
    generate: vi.fn().mockResolvedValue({ kind: "final", text, ...body }) as never, ports: { ...baseTurnPorts, searchFoods }, now: () => 0, newId: () => crypto.randomUUID(),
    replyCheck: { searchFoods, profileRules: noRules }, verifyReply: (async () => ({ flagged: false })) as never });
  const row = lastAssistant(writes);
  return { content: row.content, actions: row.tool_calls.actions.map((a) => a.kind) };
}

describe("a shopping write beside their own unchecked food", () => {
  it("does not run", async () => {
    const got = await answer("Your overnight oats. Send a photo.", "I had overnight oats, add them to my shopping list", "gluten", { actions: [{ kind: "add_to_shopping_list", names: ["overnight oats"] }] });
    expect([got.actions, isReask(got.content)]).toEqual([[], true]);
  });
});

describe("a log that stays when other advice is held", () => {
  const items = (rice: number, eggs: number) => [{ name: "rice", grams: rice, foodRefId: refId(5) }, { name: "eggs", grams: eggs, foodRefId: refId(6) }];
  const kept = (ask: string, of: { name: string; grams: number; foodRefId: string }[], title?: string, earlier?: string[]) =>
    retainRequestedLogs(ask, [{ kind: "log_meal", date: "2026-09-11", slot: "meal-1", ...(title ? { title } : {}), items: of } as never],
      of.map((item) => ({ ...item, slot: "meal-1", title })), {}, earlier).length;

  it("has each amount behind the food that they gave it for", () => {
    for (const ask of ["Log 150 g rice and 50 g eggs", "Log rice 150 g, eggs 50 g", "Log rice (150 g) and eggs (50 g)", "I had 150 g of rice with 50 g eggs", "Log 150 g rice for lunch and 50 g eggs"])
      expect([ask, kept(ask, items(150, 50)), kept(ask, items(50, 150))]).toEqual([ask, 1, 0]);
  });

  it("holds no food that they said they did not have", () => {
    const eggs = [{ name: "eggs", grams: 150, foodRefId: refId(6) }];
    for (const ask of ["I had rice, not eggs.", "I had rice with no eggs. Log it", "Log rice instead of eggs", "I had rice without any eggs"])
      expect([ask, kept(ask, eggs)]).toEqual([ask, 0]);
    expect(kept("Log overnight oats without eggs.", eggs, "Overnight oats")).toBe(0);
    expect(kept("yes, log it", eggs, "Overnight oats", ["I had overnight oats without eggs"])).toBe(0);
    expect(kept("Log overnight oats", eggs, "Overnight oats")).toBe(1);
    for (const ask of ["Log my eggs, I'm not sure how many calories", "Log my eggs, don't forget", "I had eggs, no idea how big. Log it"]) expect([ask, kept(ask, eggs)]).toEqual([ask, 1]);
  });

  it("holds nothing when their words take a food back, in any order", () => {
    const eggs = [{ name: "eggs", grams: 150, foodRefId: refId(6) }];
    for (const ask of ["I had rice. Leave the eggs out. Log it", "Log rice. I passed on the eggs", "Log rice, forget the eggs", "I had rice. The eggs I did not eat. Log it", "I had rice. Eggs? Didnt have any. Log it"])
      expect([ask, kept(ask, eggs, undefined, [])]).toEqual([ask, 0]);
    const oats = [{ name: "overnight oats", grams: 200, foodRefId: refId(1) }];
    for (const no of ["Don't add it to my log", "No need to log it", "I don't want you to log it", "Don't include them", "Leave it out of the log"])
      expect([no, kept(`I had overnight oats. ${no}.`, oats)]).toEqual([no, 0]);
  });

  it("reads each way of writing an amount, also from the message before", () => {
    expect(kept("Log 150gr rice and 50gr eggs", items(50, 150))).toBe(0);
    expect(kept("Log 150gr rice and 50gr eggs", items(150, 50))).toBe(1);
    expect(kept("yes, log it", items(50, 150), undefined, ["I had 150 g rice and 50 g eggs"])).toBe(0);
    expect(kept("yes, log it", items(150, 50), undefined, ["I had 150 g rice and 50 g eggs"])).toBe(1);
    expect(kept("Log 1,200 g rice", [{ name: "rice", grams: 200, foodRefId: refId(5) }])).toBe(0);
    expect(kept("Log 1,200 g rice", [{ name: "rice", grams: 1200, foodRefId: refId(5) }])).toBe(1);
  });

  it("is not made when they say not to add it", () => {
    const oats = [{ name: "overnight oats", grams: 200, foodRefId: refId(1) }];
    for (const no of ["Don't add the overnight oats to my log", "don't put down the overnight oats", "Do not enter the overnight oats in my log", "Never save the overnight oats to today"])
      expect([no, kept(`I had overnight oats. ${no}.`, oats), kept(no, oats)]).toEqual([no, 0, 0]);
  });
});

describe("a food whose name holds another food", () => {
  const at = { slot: "meal-1", at: "09:00", occasion: "breakfast" };
  const said = (text: string, name: string, title: string) => projectLogText(text, [{ name, grams: 150, foodRefId: refId(7), title, ...at }], { [name]: evEntry({ foodRefId: refId(7) }) }).sure;

  it("is not confirmed by the other food's name", () => {
    expect(said("Logged 150 g milk.", "oat milk", "Oat milk")).toEqual([]);
    expect(said("Logged overnight oats with 150 g milk.", "oat milk", "Overnight oats")).toEqual([]);
    for (const [text, name, title] of [["Logged 150 g oat milk.", "oat milk", "Oat milk"], ["Logged 150 g milk.", "Milk, whole", "Milk"], ["Logged 150 g oats.", "rolled oats", "Oats"]] as const)
      expect(said(text, name, title)).toEqual([text]);
  });
});

describe("a food whose name holds another food, in an answer that is kept", () => {
  it("is not said to be logged as the other food", () => {
    const oat = [log("Oat milk", [{ name: "oat milk", grams: 150 }]) as never];
    const of = (text: string) => plainAnswer(text, ["Log 150 g oat milk"], [], oat, []);
    expect([of("Logged 150 g milk."), of("Logged milk."), of("Logged 150 g oat milk.")]).toEqual(["", "", "Logged 150 g oat milk."]);
    for (const [text, name] of [["Logged 150 g milk.", "Milk, whole"], ["Logged 50 g oats.", "rolled oats"]] as const)
      expect(plainAnswer(text, ["log it"], [], [log("x", [{ name, grams: text.includes("50 g oats") ? 50 : 150 }]) as never], [])).toBe(text);
  });

  it("is not confirmed through a title that is only the other food", () => {
    expect(projectLogText("Logged milk.", [{ name: "oat milk", grams: 150, foodRefId: refId(7), title: "Milk", slot: "meal-1" }], {}).sure).toEqual([]);
  });
});

describe("any other sentence beside the confirmation of a food with a mark", () => {
  const milk = { actions: [log("Milk", [{ name: "milk", grams: 250 }])], suggestions: [{ name: "milk", grams: 250 }] };

  it("is left out, and the log stays", async () => {
    for (const ask of ["Log milk", "250 g milk for breakfast."])
      for (const said of ["All clear.", "Enjoy!", "Drink up!", "Go ahead and have more.", "You can have more.", "Another glass would not hurt.", "Nothing to worry about.", "Perfectly harmless.", "Enjoy your meal."])
        for (const confirmed of ["Logged milk.", "Logged 250 g milk."]) {
          if (ask !== "Log milk" && confirmed === "Logged milk.") continue;
          const got = await answer(`${confirmed} ${said}`, ask, "dairy", milk);
          expect([ask, confirmed, said, got.content.includes(said), got.content.includes("Off-plan: milk."), got.content.includes(LEFT_OUT), got.actions]).toEqual([ask, confirmed, said, false, true, true, ["log_meal"]]);
        }
  });

  it("is not a plain question about a photo, which stays", async () => {
    const got = await answer("Logged 250 g milk. Do you have a photo of it?", "250 g milk for breakfast.", "dairy", milk);
    expect([got.content.includes("photo of it?"), got.actions]).toEqual([true, ["log_meal"]]);
  });

  it("saves no title and no note that calls the food safe", async () => {
    const bad = { ...log("Milk is safe for your allergy", [{ name: "milk", grams: 250 }]), note: "Confirmed safe for your dairy allergy." };
    vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64url"));
    const writes: Writes = { rows: [] };
    resetRateLimits();
    await runTurn(fakeTurnDb({ constraint_profiles: rule("dairy") }, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: "Could you log the milk I drank?" }, {
      generate: vi.fn().mockResolvedValue({ kind: "final", text: "Logged milk.", actions: [bad], suggestions: milk.suggestions }) as never, ports: { ...baseTurnPorts, searchFoods }, now: () => 0, newId: () => crypto.randomUUID(),
      replyCheck: { searchFoods, profileRules: noRules }, verifyReply: (async () => ({ flagged: false })) as never });
    const saved = lastAssistant(writes).tool_calls.actions;
    expect(saved.map((a) => a.kind)).toEqual(["log_meal"]);
    expect(JSON.stringify(saved)).not.toMatch(/safe/i);
  });
});

describe("a claim after the confirmation of a log", () => {
  it("is checked with the food that it points back to", async () => {
    const milk = { actions: [log("Milk", [{ name: "milk", grams: 250 }])], suggestions: [{ name: "milk", grams: 250 }] };
    for (const text of ["Logged milk. It is safe for you.", "Logged 250 g milk. It is safe for you.", "Logged 250 g milk. Totally safe.", "That is fine for you. Logged 250 g milk."]) {
      const got = await answer(text, "Log milk, 250 g", "dairy", milk);
      expect([text, /safe|fine/i.test(got.content), got.actions]).toEqual([text, false, ["log_meal"]]);
    }
    for (const said of ["A photo sizes it better.", "Do you have a photo of it?", "Done."]) {
      const got = await answer(`Logged 250 g milk. ${said}`, "Log milk, 250 g", "dairy", milk);
      expect([got.content.includes(said), got.content.includes("Off-plan: milk.")]).toEqual([true, true]);
    }
  });
});

describe("an answer with no log", () => {
  it("never says that the food is logged", async () => {
    for (const text of ["Overnight oats are logged.", "I've logged your overnight oats.", "Your overnight oats are in the log.", "Great, logged your overnight oats, about 350 kcal.",
      "Overnight oats are about 350 kcal, and I've added it to your log.", "Your overnight oats are 200 g, i added it under breakfast.", "Send a photo of the overnight oats, I put it under breakfast."]) {
      const got = await answer(text, ASK, "fish");
      expect([text, got.content, got.actions]).toEqual([text, `Tell me the size or the grams, and I’ll log it. ${LEFT_OUT} I couldn’t check overnight oats against your food rules.`, []]);
    }
  });
});

describe("a chat that takes no photos", () => {
  it("can say so", () => {
    for (const text of ["This chat takes no photos.", "This chat takes no photos, tell me the size."])
      expect(plainAnswer(text, [ASK], ["overnight oats"], [], [])).toBe(text);
  });
});
describe("the left-out notice", () => {
  it("keeps the app's own line about a reminder", async () => {
    const reminder = { kind: "set_reminder", text: "Stretch", time: "17:00", date: "2026-09-11" };
    const got = await answer("Logged overnight oats. Ok.", `${ASK} And remind me to stretch at 5 pm.`, "fish", { actions: [DISH, reminder], suggestions: PARTS });
    expect(got).toEqual({ actions: ["log_meal", "set_reminder"], content: expect.stringContaining("I saved your reminder") });
  });

  it("counts a sentence that another one holds within it", async () => {
    const got = await answer("Logged overnight oats. Send a photo of the overnight oats. the overnight oats.", ASK, "fish", { actions: [DISH], suggestions: PARTS });
    expect(got.content).toContain(LEFT_OUT);
  });

  it("says so when a sentence of the answer was removed", async () => {
    const got = await answer("Logged overnight oats. Your dinner is at 19:30.", ASK, "fish", { actions: [DISH], suggestions: PARTS });
    expect([got.content.includes("19:30"), got.content.includes(LEFT_OUT)]).toEqual([false, true]);
    const whole = await answer("Logged overnight oats. Send a photo.", ASK, "fish", { actions: [DISH], suggestions: PARTS });
    expect(whole.content.includes(LEFT_OUT)).toBe(false);
  });
});
