/** A log whose reply did not pass the food rules waits for a tap: it is never saved by itself, and never lost. */
import { describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { groundedCoachActionSchema } from "@/lib/coach/actions";
import { needsConfirmation, proposalLines, proposalTitle } from "@/lib/coach/actions/confirm";
import { initialChatState, nextChatState, type ChatState } from "@/lib/coach/chat-state";
import { actionLine } from "@/lib/coach/history";
import type { FoodHit } from "@/lib/coach/executors";
import { waitingLogMessage } from "@/lib/coach/reask";
import { waitingLogs } from "@/lib/coach/waiting-log";
import { db, finalStep, modelSteps, replyOf, uid, stubCoachEnv } from "./_w4c3_turn_harness";
import { foodHit, refId } from "./_w4c3_reply_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
stubCoachEnv();
const OATS = "Hey, I'm about to have some overnight oats. Could you log that for me? I'm also not sure how many calories it is, but should I send you a photo of the size or something?";
const TAP = "Nothing is logged until you tap Confirm.", macros = { proteinPer100g: 5, carbsPer100g: 20, fatPer100g: 4 };
const FOODS: [RegExp, FoodHit][] = [
  [/^(?:rolled )?oats/, foodHit({ foodRefId: refId(2), name: "Oats, rolled", kcalPer100g: 380, ...macros, allergenTags: [] })],
  [/^milk/, foodHit({ foodRefId: refId(3), name: "Milk, whole", kcalPer100g: 60, ...macros, allergenTags: ["dairy"] })],
  [/^basil/, foodHit({ foodRefId: refId(4), name: "Basil, fresh", kcalPer100g: 23, ...macros, allergenTags: [] })],
  [/^olive oil/, foodHit({ foodRefId: refId(5), name: "Oil, olive", kcalPer100g: 884, ...macros, allergenTags: [] })],
  [/^noodles/, foodHit({ foodRefId: refId(6), name: "Noodles", kcalPer100g: 138, ...macros, allergenTags: [] })],
];
const searchFoods = async (_user: string, query: string) => FOODS.filter(([words]) => words.test(query.toLowerCase())).map(([, hit]) => hit);
const log = (items: [string, number][], over: object = {}) =>
  ({ kind: "log_meal", date: "2026-11-15", slot: "snack", title: "Bowl", items: items.map(([name, grams]) => ({ name, grams })), ...over });
const DISH = log([["rolled oats", 50], ["milk", 150]], { title: "Overnight oats" });

const ASKED = { date: "2026-11-15", at: "09:14" };

async function turn(text: string, reply: string, actions: object[], { allergens = ["fish"], confirmsLogs = true }: { allergens?: string[]; confirmsLogs?: boolean } = {}) {
  let n = 0;
  const account = () => db({ constraint_profiles: [{ avoid_allergens: allergens, avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] });
  const res = await runTurn(account(), account(), "u", { threadId: null, messageId: uid("1"), text, now: "2026-11-15T09:14:00Z", tz: "UTC", ...(confirmsLogs ? { confirmsLogs } : {}) }, {
    generate: modelSteps(finalStep(reply, { actions })) as never, ports: { searchFoods: vi.fn(searchFoods) } as never, newId: () => refId(`${(n += 1) % 10}`), now: () => 0,
    replyCheck: { searchFoods, profileRules: async () => null }, verifyReply: (async () => ({ flagged: false })) as never });
  const logs = res.actions.filter((a) => a.kind === "log_meal");
  return { said: replyOf(res), actions: res.actions, waits: logs.map((a) => a.confirm), titles: logs.map((a) => a.title), foods: logs.map((a) => a.items.map((i) => i.name)), logs,
    search: res.messages.at(-1)?.blocks?.some((b) => b.kind === "log_search") ?? false };
}

describe("a dish that the rules cannot check", () => {
  it("is on a card with its foods and amounts, and nothing of the held answer is said", async () => {
    const got = await turn(OATS, "Logged overnight oats, about 280 kcal. They are great for celiacs.", [DISH]);
    expect(got.said.startsWith("I couldn’t check overnight oats against your food rules. The log waits for you, and I left out the rest of my answer. Not verified: rolled oats (")).toBe(true);
    expect([got.said.endsWith(TAP), got.said.includes("celiacs"), got.said.includes("280")]).toEqual([true, false, false]);
    expect([got.waits, got.titles, got.foods, got.search]).toEqual([[true], ["Overnight oats"], [["rolled oats", "milk"]], false]);
  });
  it("keeps the mark on a food that their rules leave out", async () => {
    const got = await turn(OATS, "Logged overnight oats.", [DISH], { allergens: ["dairy"] });
    expect([got.waits, got.logs[0].flagged, got.logs[0].items.map((i) => i.verdict === "blocked")]).toEqual([[true], ["milk"], [false, true]]);
  });
  it("waits as well when a rule holds the answer, and the rule is said first", async () => {
    const got = await turn(OATS, "Logged overnight oats. Drink more milk with it.", [DISH], { allergens: ["dairy"] });
    expect([got.said.startsWith("Milk"), got.said.endsWith(TAP), got.said.includes("Drink more"), got.waits]).toEqual([true, true, false, [true]]);
  });
  it("saves no note, because the card does not show it, and keeps the time of the message", async () => {
    const got = await turn("Log overnight oats. Are they safe for celiacs?", "Logged overnight oats.", [{ ...DISH, note: "safe for celiacs" }]);
    expect([got.waits, got.logs[0].note, got.logs[0].at, got.logs[0].askedAt]).toEqual([[true], undefined, undefined, "09:14"]);
  });
  it("says which food it could not find", async () => {
    const got = await turn("Log overnight oats and a zorble", "Overnight oats it is. Was that whole milk?", [DISH, log([["zorble", 50]])]);
    expect([got.waits, got.said.includes("I could not find \"zorble\"")]).toEqual([[true], true]);
  });
  it("names every food that did not pass, as the tap can depend on the last one", () => {
    const said = waitingLogMessage([...["milk", "peanut sauce", "egg", "almonds"].map((name) => ({ name, reason: "avoid_list" })), ...["bun", "relish", "slaw", "bibimbap"].map((name) => ({ name, reason: null }))], 1, true);
    for (const name of ["Milk", "Peanut sauce", "Egg", "Almonds", "bun, relish, slaw and bibimbap"]) expect(said).toContain(name);
    expect(said).toContain("Your other changes to your log, plan, lists or profile are not done");
  });
  it("is never sent to a chat that would save it at once", async () => {
    const got = await turn(OATS, "Logged overnight oats.", [DISH], { confirmsLogs: false });
    expect([got.actions, got.search, got.said.includes(TAP)]).toEqual([[], true, false]);
  });
  it("is logged at once, as before, when the answer passes", async () => {
    const got = await turn("I had 50 g of oats", "Logged 50 g of oats.", [log([["oats", 50]], { title: "Oats" })]);
    expect([got.waits, got.said.includes(TAP)]).toEqual([[undefined], false]);
  });
});

describe("what went wrong when such a log was saved by itself", () => {
  it("shows what stands for a dish with a hidden food, and names the dish that was not checked", async () => {
    const got = await turn("Log pesto", "Logged pesto.", [log([["basil", 20], ["olive oil", 15]], { title: "Pesto" })], { allergens: ["tree_nut"] });
    expect([got.waits, got.titles, got.said.startsWith("I couldn’t check pesto against your food rules.")]).toEqual([[true], ["Pesto"], true]);
  });
  it("saves no food that they only asked about", async () => {
    const got = await turn("Log oats. Can I have milk?", "Logged oats and milk. Overnight oats taste better.", [log([["oats", 50]]), log([["milk", 200]])]);
    expect([got.waits, got.titles, got.said.includes("The logs wait for you")]).toEqual([[true, true], ["Oats", "Milk"], true]);
  });
  it("shows the time of each entry", async () => {
    const got = await turn("Can you log 150 g of oats at 08:00?", "Logged overnight oats twice.", [log([["oats", 150]], { stringArgs: ["08:00"] }), log([["oats", 150]], { stringArgs: ["20:00"] })]);
    expect([got.waits, got.logs.flatMap((a) => proposalLines(a))]).toEqual([[true, true], ["Sun, Nov 15 at 08:00", "Sun, Nov 15 at 20:00"]]);
  });
});

describe("which logs may wait", () => {
  const marked = (name: string) => [{ name, grams: 30, foodRefId: refId(7), verdict: "blocked" }];
  const act = (over: object = {}) => ({ actionId: "a1", flagged: [], ...DISH, items: DISH.items.map((i) => ({ ...i, foodRefId: refId(2), verdict: "unverified" })), ...over }) as unknown as CoachAction;
  const other = (kind: string) => ({ kind, actionId: "a2", flagged: [] }) as unknown as CoachAction;
  const of = (question: string, actions: CoachAction[], allergens: string[] = [], foods: string[] = []) => waitingLogs(question, actions, { allergens, foods, asked: ASKED });

  it.each([
    ["an allergy told now", "I'm allergic to sesame. Log overnight oats", [act()], []],
    ["a reaction", "Log the oats, my throat is swelling", [act()], []],
    ["a condition told now", "I'm pregnant, log overnight oats", [act()], []],
    ["their own allergen that no food is marked for", "Log peanut noodles", [act()], ["peanut"]],
    ["their own allergen beside a food that is marked for another one", "Log peanut noodles", [act({ items: marked("milk") })], ["peanut", "dairy"]],
    ["a food rule told now", "Log overnight oats. My doctor said no dairy", [act()], []],
    ["a food that they leave out", "Log overnight oats. I can't have dairy", [act()], []],
    ["a claim in the name of a food", "Log my oats bowl", [act({ items: marked("celiac-safe oats") })], []],
    ["a wrong entry that would stay beside it", "Not rice, it was oats", [other("delete_entry"), act()], []],
    ["no log", "Add oats to my list", [other("add_to_shopping_list")], []],
  ])("none for %s", (_what, question, actions, allergens) => expect(of(question, actions, allergens).logs).toEqual([]));

  it("one that marks the allergen that they named", () => {
    expect(of("Log peanut noodles", [act({ items: marked("peanut sauce") })], ["peanut", "dairy"]).logs).toHaveLength(1);
  });
  it.each(["Log overnight oats. Are they gluten-free?", "Log overnight oats\nare they gluten free", "Log oats and tell me if they are gluten free", "Log overnight oats. Should I buy gluten-free ones?",
    "Log overnight oats, not gluten-free", "Log overnight oats. These aren't gluten free", "Can you log overnight oats and are they gluten-free?", "Log overnight oats. Are gluten-free oats better?", "Log overnight oats. Would gluten-free oats be better?", "Log overnight oats",
  ])("none for a claim that they only ask about, deny or never made: %s", (question) => {
    for (const name of ["Gluten-free oats", "GF oats", "glutenfree oats", "oats without gluten"]) expect(of(question, [act({ items: marked(name) })]).logs, name).toEqual([]);
  });
  it.each(["Log gluten-free oats", "Could you log gluten free oats for me?", "I had eggs, gluten-free oats and jam. Log it", "Do me a favor and log gluten-free rolled oats", "If possible log GF oats", "What I had: gluten\u2011free oats. Log it",
    "Is it possible to log gluten-free oats?", "Did 40 g of gluten-free oats, log it"])("one with a claim that is their own: %s", (question) => {
    expect(of(question, [act({ items: marked("Gluten-free oats") })]).logs).toHaveLength(1);
  });
  it("one with a claim in the name of their own food", () => {
    const bread = [act({ items: marked("gluten-free bread") })];
    expect([of("Log my usual breakfast", bread, [], ["Schär gluten-free bread"]).logs.length, of("Log my usual breakfast", bread, [], ["Gluten-free oats", "Bread"]).logs.length]).toEqual([1, 0]);
  });
  it.each(["Log oats without milk", "Log a coffee, no sugar", "Log free-range eggs"])("one that leaves a food out of this meal: %s", (question) => {
    expect(of(question, [act({ items: marked("free-range eggs") })]).logs).toHaveLength(1);
  });
  it("tells of the other changes that are not done, and of no reminder, which is", () => {
    expect([of(OATS, [act(), other("log_water")]).others, of(OATS, [act(), other("set_reminder")]).others]).toEqual([true, false]);
  });
  it("keeps no note, which is not on the card, and no title that the person did not write", () => {
    const [log] = of("Log overnight oats. Are they safe for celiacs?", [act({ title: "Celiac-safe overnight oats", note: "safe for celiacs" })]).logs;
    expect([log.title, log.note]).toEqual(["Rolled oats & milk", undefined]);
    expect(of("Log overnight oats", [act()]).logs[0].title).toBe("Overnight oats");
    expect([of("Log overnight oats. Note: I felt full", [act({ note: "I felt full" })]).others, of("Log overnight oats", [act({ note: "Creamy" })]).others]).toEqual([true, false]);
  });
  it("keeps the time of the message for a log of today that has no time", () => {
    const asked = (over: object) => of("Log overnight oats", [act(over)]).logs[0].askedAt;
    expect([asked({}), asked({ at: "08:00" }), asked({ date: "2026-11-14" })]).toEqual(["09:14", undefined, undefined]);
  });
});

describe("the card on the phone", () => {
  const items = [{ name: "rolled oats", grams: 50, foodRefId: refId(2), catalogFoodRevisionId: null, kcalPer100g: 380, proteinPer100g: 5, carbsPer100g: 20, fatPer100g: 4, verdict: "unverified" }];
  const act = (over: object = {}) => ({ kind: "log_meal", actionId: crypto.randomUUID(), flagged: [], date: "2026-11-15", slot: "meal-1", at: "08:00", title: "Overnight oats", items, confirm: true, ...over }) as unknown as Extract<CoachAction, { kind: "log_meal" }>;
  const turnOf = (state: ChatState, seq: number, ...actions: CoachAction[]) => nextChatState(state, { type: "turn", response: { threadId: "t1", suggestions: [], actions, draft: null, deflected: false,
    toolsUsed: [], model: { provider: "gemini", modelId: "m" }, messages: [{ id: `m${seq}`, role: "assistant", content: "Ready.", seq }] } });
  const states = (state: ChatState) => state.actions.map((e) => e.status);

  it("waits, says what it would log, and is not logged for the next turn", () => {
    const a = act(), plain = act({ confirm: undefined });
    expect([needsConfirmation(a), proposalTitle(a), proposalLines(a)]).toEqual([true, "Log meal 1: Overnight oats", ["Sun, Nov 15 at 08:00"]]);
    expect([needsConfirmation(plain), proposalTitle(plain), proposalLines(plain)]).toEqual([false, null, []]);
    expect([proposalLines(act({ at: undefined, slot: "snack", askedAt: "09:14" })), proposalLines(act({ instead: true }))[1]]).toEqual([["Sun, Nov 15 at 09:14"], "It takes the place of what is planned there."]);
    expect([actionLine(a), actionLine(plain)].map((line) => line.includes("only if the entries of 2026-11-15 have it"))).toEqual([true, false]);
    expect((groundedCoachActionSchema.parse(a) as { confirm?: true }).confirm).toBe(true);
  });
  it("gives way to a newer log of the same foods for the same meal, and to no other", () => {
    const first = turnOf(initialChatState("t1"), 2, act());
    expect(states(turnOf(first, 4, act({ items: [{ ...items[0], grams: 200 }] })))).toEqual(["dismissed", "proposed"]);
    expect(states(turnOf(first, 4, act({ confirm: undefined })))).toEqual(["dismissed", "pending"]);
    expect(states(turnOf(first, 4, act({ slot: "meal-2" })))).toEqual(["proposed", "proposed"]);
    expect(states(turnOf(first, 4, act({ at: "20:00", confirm: undefined })))).toEqual(["proposed", "pending"]);
    expect(states(turnOf(first, 4, act({ at: undefined })))).toEqual(["dismissed", "proposed"]);
    expect(states(turnOf(turnOf(initialChatState("t1"), 2, act({ at: undefined, askedAt: "09:14" })), 4, act({ at: "09:14", confirm: undefined })))).toEqual(["dismissed", "pending"]);
    expect(states(turnOf(first, 4, act({ items: [{ ...items[0], foodRefId: refId(3) }] })))).toEqual(["proposed", "proposed"]);
  });
});
