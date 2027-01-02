/** "Take the satay out of my dinner", from a person with food rules: nobody has checked satay, and it goes all the same. So do a tick, a removed line and what is at home. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OTHERS_NOT_DONE } from "@/lib/coach/reask";
import { keptMarks } from "@/lib/server/coach-turn/kept-marks";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, RESTRICTED, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const [SATAY, LAKSA] = [uid("73"), uid("75")], DATE = "2026-11-15";
vi.mock("@/lib/server/coach-shopping", async (o) => ({ ...(await o<object>()),
  shopLinesNow: async () => ({ periodId: uid("10"), lines: [{ id: uid("11"), name: "Satay", manual: true, checked: false }] }),
  kitchenNow: async (_client: unknown, _user: string, typed: string[]) => ({ rows: [{ id: uid("12"), name: "Satay" }], foods: typed.map((name) => ({ typed: [name], name, grams: null })), refused: [] }) }));
/** One turn of an account with food rules. Nobody has checked satay or laksa. */
async function answer(reply: string, actions: object[], text: string) {
  const { client } = makeDb({ ...RESTRICTED }, { spend: true });
  const hit = (name: string, id: string) => ({ foodRefId: id, name, verdict: "unverified", prefStatus: null, kcal: 150, protein: 8, carbs: 18, fat: 5 });
  const searchFoods = async (_user: string, query: string) => (/satay/i.test(query) ? [hit("Satay", SATAY)] : /laksa/i.test(query) ? [hit("Laksa", LAKSA)] : []);
  const out = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text, now: `${DATE}T09:14:00Z`, tz: "UTC" } as never,
    { generate: (async () => finalStep(reply, { actions })) as never, ports: { ...basePorts(), searchFoods } as never, classifyIntent: noClassify(), verifyReply: noVerify() }) as unknown as { actions: { kind: string }[] };
  return [replyOf(out as never), ...out.actions.map((a) => a.kind)];
}
const out = { kind: "remove_slot_item", date: DATE, slot: "meal-3", name: "Satay" }, list = (...stringArgs: string[]) => ({ kind: "change_shopping_list", stringArgs }), kitchen = (...stringArgs: string[]) => ({ kind: "change_kitchen", stringArgs });
const build = { kind: "build_shopping_list", numericArgs: [0, 0] }, laksa = /I couldn\u2019t check laksa against your food rules yet, so I left it out\./;

describe("a change that takes a food away", () => {
  stubCoachEnv({}, () => { vi.stubGlobal("fetch", vi.fn()); }, () => { vi.unstubAllGlobals(); });
  beforeEach(() => { resetRateLimits(); });
  it("is done although nobody checked the food", async () => {
    expect(await answer("Removed the satay from your dinner.", [out], "Take the satay out of my dinner")).toEqual(["Removing Satay from meal 3.", "remove_slot_item"]);
    expect(await answer("Satay is in your kitchen now.", [kitchen("have: satay")], "I have satay at home")).toEqual(["Putting satay in your kitchen.", "change_kitchen"]);
  });
  it.each([
    ["a food of a planned meal", out, "Take the satay out of my dinner. What can I eat?", "Removing Satay from meal 3."],
    ["a tick", list("tick: satay"), "I bought the satay. What can I eat?", "Ticking off Satay."],
    ["a line of the list", list("remove: satay"), "Take satay off my list. What can I eat?", "Removing Satay from your list."],
    ["a food that is used up", kitchen("gone: satay"), "The satay is gone. What can I eat?", "Taking Satay out of your kitchen."],
    ["the list of the week", build, "Build my shopping list. What can I eat?", "Making your shopping list for 7 days."],
  ])("stays when other words about food are held back: %s", async (_name, action, text, said) => {
    const [reply, ...kinds] = await answer("Done. Have laksa instead.", [action], text);
    expect(kinds).toEqual([action.kind]); expect(reply.startsWith(said), reply).toBe(true); expect(reply).toMatch(laksa); expect(reply).not.toMatch(/satay against|instead/);
  });
  it.each([
    ["the food that should come in its place on the list", [list("remove: satay"), { kind: "add_to_shopping_list", names: ["Laksa"] }], "Laksa instead of satay on my list"],
    ["a new name", [list("rename: satay > laksa")], "Rename satay to laksa"],
  ])("waits with %s", async (_name, actions, text) => { expect((await answer("Done. Have laksa.", actions, text)).slice(1)).toEqual([]); });
  it("tells what else is not done", async () => {
    const [reply, ...kinds] = await answer("Satay is gone and laksa is on your list.", [kitchen("gone: satay"), { kind: "add_to_shopping_list", names: ["Laksa"] }], "The satay is gone. Put laksa on my list.");
    expect(kinds).toEqual(["change_kitchen"]); expect(reply).toMatch(/^Taking Satay out of your kitchen\. /); expect(reply).toContain(OTHERS_NOT_DONE); expect(reply).toMatch(laksa);
  });
});
it("tells the rule that a food breaks when it stays, and not when it goes", () => {
  const told = (action: object, reason: string | null) => keptMarks([{ actionId: "a1", flagged: [], ...action } as never],
    { textChecks: [], replaced: { by: "reply_scan", reasons: [], incomplete: false, held: [{ name: "satay", reason }] } }, { question: "", today: DATE }).others.length;
  const line = (change: object) => ({ kind: "change_shopping_list", lines: [{ lineId: SATAY, name: "Satay", ...change }] }), home = (have: string[], gone: string[]) => ({ kind: "change_kitchen", typed: have, have: have.map((name) => ({ name, grams: null })), gone: gone.map((name) => ({ itemId: SATAY, name })) });
  expect([out, line({ remove: true }), home([], ["Satay"]), line({ checked: true }), home(["Satay"], [])].map((a) => told(a, "allergen:peanut"))).toEqual([0, 0, 0, 1, 1]);
  expect([line({ checked: true }), home(["Satay"], [])].map((a) => told(a, null))).toEqual([0, 0]);
});
it.each([["a food out of a planned meal", out], ["the list of the week", { kind: "build_shopping_list", days: 7 }]])("waits with a food that comes into the plan: %s", (_name, action) => {
  const kept = (...others: string[]) => keptMarks([action, ...others.map((kind) => ({ kind, date: DATE, slot: "meal-1" }))].map((a, i) => ({ actionId: `a${i}`, flagged: [], ...a })) as never,
    { textChecks: [], replaced: { by: "reply_scan", reasons: [], incomplete: false, held: [{ name: "laksa", reason: null }] } }, { question: "", today: DATE }).marks.map((a) => a.kind);
  for (const comes of ["add_slot_item", "set_slot_item", "set_slot_meal", "plan_meals", "log_meal"]) expect(kept(comes), comes).toEqual([]);
  expect(kept("skip_slot")).toEqual([action.kind, "skip_slot"]);
});
