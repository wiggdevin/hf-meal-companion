/** "I had a burger instead": what the server reads, what it hands to the phone, and what the turn says. */
import { describe, expect, it, vi } from "vitest";
import { generateStructured } from "@/lib/ai/adapter";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { logMeal } from "@/lib/coach/actions/log-meal";
import { marksFirst } from "@/lib/coach/actions/mark-eaten";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { heuristic } from "@/lib/coach/verify";
import { groundPorts } from "./action-golden/ground-corpus";
import { runTurn } from "./fixtures/run-turn";
import { basePorts, makeDb, noClassify, replyOf, stubCoachEnv, turnReq } from "./_w4c3_turn_harness";

const DAY = "2027-03-08", NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const log = (over: object = {}) => ({ kind: "log_meal", date: DAY, slot: "meal-2", title: "Chicken", items: [{ name: "chicken", grams: 150 }], ...over });
const ground = async (...actions: object[]) => groundActions("u1", actions as never, NO_RULES, groundPorts());

describe("on the server", () => {
  it("reads the word for it wherever it stands, and takes no number for it", async () => {
    const read = (stringArgs: string[], over: object = {}) => coachActionWireSchemaFor(DAY).parse(log({ stringArgs, ...over }));
    expect(read(["12:30", "", "instead"])).toEqual(log({ instead: true, at: "12:30" })); expect(read(["", "with fries", "Instead"])).toEqual(log({ instead: true, note: "with fries" }));
    for (const list of [["instead"], ["", "instead"], ["", "", " instead "], ["", "", "instead."], ["", "", "instead of the plan"], ["", "", "in place of lunch"]]) expect(read(list), list.join()).toEqual(log({ instead: true }));
    expect(read(["12:30", "I had this instead of rice"])).toEqual(log({ at: "12:30", note: "I had this instead of rice" })); for (const numericArgs of [[], [1], [1, 2]]) expect(read(["", ""], { numericArgs })).toEqual(log()); expect(read(["", "", "yes"])).toEqual(log()); expect(read(["", "Instead of rice I had fries"])).toEqual(log({ note: "Instead of rice I had fries" }));
  });
  it("is about a planned meal only", async () => {
    for (const slot of ["snack", "post-refuel", "extra"]) expect((await ground(log({ slot, instead: true }))).actions[0], slot).not.toHaveProperty("instead");
  });
  it("says so in the history, and leaves it to the phone to say that the plan gave way", async () => {
    const [plain, instead] = (await ground(log(), log({ instead: true }))).actions as Parameters<typeof logMeal.card.title>[0][]; expect([logMeal.card.title(plain), logMeal.card.title(instead)]).toEqual(["Logged meal 2", "Logged meal 2"]);
    expect(logMeal.history(instead)).toContain(" meal-2 in place of the plan → "); expect(logMeal.history(plain)).not.toContain("place"); expect(logMeal.replay.safeParse(instead).data).toMatchObject({ instead: true }); expect(logMeal.replay.safeParse({ ...instead, instead: 1 }).success).toBe(false);
    expect(buildSystemPrompt({ today: DAY, constraints: NO_RULES })).toMatch(/Put the word "instead" third, \["", "", "instead"\],\n\s+when it was that meal, in place of what is planned: "I had a burger instead"/);
  });
  it("does not mark a planned meal as eaten that the same answer puts other food in the place of, and says so", async () => {
    const mark = (kind: string, over: object = {}) => ({ kind, date: DAY, slot: "meal-2", ...over }), told = { ...groundPorts(), training: { today: DAY }, plannedMeal: async () => ({ eaten: false, logged: [] }) };
    const out = await groundActions("u1", marksFirst<{ kind: string }>([log({ instead: true }), mark("mark_eaten"), mark("mark_eaten", { slot: "meal-1" })]) as never, NO_RULES, told);
    expect(out.actions).toMatchObject([{ kind: "mark_eaten", slot: "meal-1" }, { kind: "log_meal", instead: true }]);
    expect(out.clarifications).toEqual(["This answer puts other food in the place of Meal 2, so I did not mark the planned meal as eaten. Tell me what you ate, if that is wrong."]);
    const kinds = (...list: { kind: string }[]) => marksFirst(list).map((a) => a.kind);
    expect(kinds(log({ instead: true }), mark("mark_not_eaten"))).toEqual(["log_meal"]); expect(kinds(log(), mark("mark_not_eaten"))).toEqual(["mark_not_eaten", "log_meal"]);
    expect(kinds(log({ instead: true }), mark("mark_not_eaten", { date: "2027-03-07" }))).toEqual(["mark_not_eaten", "log_meal"]);
  });
});

describe("in a turn", () => {
  stubCoachEnv();
  it("hands the log over, through the real model call", async () => {
    const EMPTY = { date: "", from: "", through: "", weekdays: [], title: "", slot: "snack", items: [], item: { name: "", grams: 0 }, name: "", grams: 0, entryId: "", numericArgs: [], stringArgs: [] };
    const said = "Logged 150 g chicken for Meal 2, in place of the plan.", { client } = makeDb({}, { spend: true });
    const written = { kind: "final", calls: [], actions: [{ ...EMPTY, ...log({ stringArgs: ["", "", "instead"] }) }], suggestions: [], text: said, memory: [], reason: "" };
    const callGemini = vi.fn(async () => ({ text: JSON.stringify(written), inputTokens: 1, outputTokens: 1 }));
    const out = await runTurn(client, client, "u-i1", turnReq("I had chicken instead for lunch"), { ports: basePorts(groundPorts() as never) as never, classifyIntent: noClassify(),
      verifyReply: (async ({ reply, actions }: { reply: string; actions: never[] }) => ({ flagged: heuristic(reply, actions), p: null })) as never,
      generate: ((args: never) => generateStructured(args, { callGemini: callGemini as never, sleep: async () => {} })) as never });
    expect(out.actions).toMatchObject([{ kind: "log_meal", slot: "meal-2", instead: true }]); expect(replyOf(out)).toContain(said); expect(callGemini).toHaveBeenCalledOnce();
  });
});
