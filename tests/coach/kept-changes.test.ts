import { beforeEach, describe, expect, it, vi } from "vitest";
import { OTHERS_NOT_DONE } from "@/lib/coach/reask";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, RESTRICTED, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const SATAY = uid("73"), DATE = "2026-11-15";
/** One turn of an account with food rules. Nobody has checked satay against them. */
async function answer(reply: string, actions: object[], text: string, req: object = {}) {
  const { client } = makeDb({ ...RESTRICTED, food_refs: [{ id: SATAY, kind: "user", user_food_id: SATAY, user_foods: { name: "Satay" } }] }, { spend: true });
  const searchFoods = async (_user: string, query: string) => (/satay/i.test(query) ? [{ foodRefId: SATAY, name: "Satay", verdict: "unverified", prefStatus: null, kcal: 150, protein: 8, carbs: 18, fat: 5 }] : []);
  const out = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text, now: `${DATE}T09:14:00Z`, tz: "UTC", ...req } as never,
    { generate: (async () => finalStep(reply, { actions })) as never, ports: { ...basePorts(), searchFoods } as never, classifyIntent: noClassify(), verifyReply: noVerify() }) as unknown as { actions: { kind: string }[] };
  return [replyOf(out as never), ...out.actions.map((a) => a.kind)];
}
const water = { kind: "log_water", date: DATE, ml: 480 };
const satay = /I couldn’t check satay against your food rules/;

describe("a change with no food in it", () => {
  stubCoachEnv({}, () => { vi.stubGlobal("fetch", vi.fn()); }, () => { vi.unstubAllGlobals(); });
  beforeEach(() => { resetRateLimits(); });
  it.each([
    ["water", water, "Log 2 cups of water. What can I eat?", /^Logging 2 cups/],
    ["a weight", { kind: "log_weight", date: DATE, kg: 58.1 }, "I weigh 58.1 kg. What can I eat?", /58\.1/],
    ["the time of a meal", { kind: "move_slot", date: DATE, slot: "meal-3", time: "19:30" }, "Dinner at 19:30 today. What can I eat?", /19:30|7:30/],
    ["a goal", { kind: "update_profile", goal: "maintain" }, "My goal is to maintain my weight now. What can I eat?", /maint/i],
    ["a height", { kind: "update_profile", heightCm: 165 }, "I am 165 cm. What can I eat?", /height/],
    ["a target", { kind: "set_targets", dayType: "training", kcal: 2300 }, "Set my training days to 2300 calories. What can I eat?", /2,300/],
    ["the usual time of a meal", { kind: "set_meal_times", times: ["meal-1 08:00"] }, "Breakfast at 8 every day. What can I eat?", /./],
    ["the number of meals", { kind: "set_meal_count", count: 5 }, "I want 5 meals a day. What can I eat?", /./],
    ["a later day", { kind: "shift_schedule", date: DATE, minutes: 30, scope: "remaining" }, "Everything 30 minutes later today. What can I eat?", /./],
    ["a workout", { kind: "log_workout", date: DATE, name: "Run", minutes: 30 }, "I ran for 30 minutes. What can I eat?", /./],
    ["the shopping focus", { kind: "set_shopping_focus", on: "on" }, "Shopping focus on. What can I eat?", /./],
  ])("stays when the words about food are held back: %s", async (_name, action, text, said) => {
    const [reply, ...kinds] = await answer("Done. Have satay for lunch.", [action], text);
    expect(kinds).toEqual([action.kind]); expect(reply).toMatch(said); expect(reply).toMatch(satay); expect(reply).not.toMatch(/for lunch/);
  });
  it("tells what else of the message is not done", async () => {
    const list = { kind: "add_to_shopping_list", names: ["Satay"] };
    const [reply, ...kinds] = await answer("Done, and satay is on your list.", [water, list], "Log 2 cups of water and put satay on my shopping list");
    expect(kinds).toEqual(["log_water"]); expect(reply).toContain(OTHERS_NOT_DONE); expect(reply).toMatch(satay);
  });
  it("stands beside a log that waits", async () => {
    const log = { kind: "log_meal", date: DATE, slot: "snack", title: "Satay", items: [{ name: "Satay", grams: 200 }] };
    const [reply, ...kinds] = await answer("Satay and 2 cups of water are logged.", [log, water], "I had satay and 2 cups of water", { confirmsLogs: true });
    expect(kinds).toEqual(["log_meal", "log_water"]); expect(reply).toMatch(/Logging 2 cups/); expect(reply).toContain("The log waits for you");
  });
  it("leaves an answer alone that passes", async () =>
    expect(await answer("Logged 2 cups of water.", [water], "Log 2 cups of water")).toEqual(["Logged 2 cups of water.", "log_water"]));
});
