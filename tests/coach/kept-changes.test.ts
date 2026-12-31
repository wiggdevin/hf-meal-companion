import { beforeEach, describe, expect, it, vi } from "vitest";
import { typedDish } from "@/lib/coach/held-log-step";
import { OTHERS_NOT_DONE, REST_INCOMPLETE } from "@/lib/coach/reask";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, RESTRICTED, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const SATAY = uid("73"), DATE = "2026-11-15";
/** One turn of an account with food rules. Nobody has checked satay against them. */
async function answer(reply: string, actions: object[], text: string, req: object = {}, replyCheck?: object) {
  const { client } = makeDb({ ...RESTRICTED, food_refs: [{ id: SATAY, kind: "user", user_food_id: SATAY, user_foods: { name: "Satay" } }] }, { spend: true });
  const searchFoods = async (_user: string, query: string) => (/satay/i.test(query) ? [{ foodRefId: SATAY, name: "Satay", verdict: "unverified", prefStatus: null, kcal: 150, protein: 8, carbs: 18, fat: 5 }] : []);
  const out = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text, now: `${DATE}T09:14:00Z`, tz: "UTC", ...req } as never,
    { generate: (async () => finalStep(reply, { actions })) as never, ports: { ...basePorts(), searchFoods } as never, classifyIntent: noClassify(), verifyReply: noVerify(), ...(replyCheck ? { replyCheck: replyCheck as never } : {}) }) as unknown as { actions: { kind: string }[] };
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
    ["the time of a meal", { kind: "move_slot", date: DATE, slot: "meal-3", time: "19:30" }, "Dinner at 19:30 today. What can I eat?", /^Moving meal 3 to 19:30\./],
    ["a goal", { kind: "update_profile", goal: "maintain" }, "My goal is to maintain my weight now. What can I eat?", /maint/i],
    ["a height", { kind: "update_profile", heightCm: 165 }, "I am 165 cm. What can I eat?", /height/],
    ["a goal and a height", { kind: "update_profile", goal: "maintain", heightCm: 165 }, "I am 165 cm and want to maintain. What can I eat?", /^Goal: maintenance\. It also saves your height\./],
    ["water of yesterday", { ...water, date: "2026-11-14" }, "Log 2 cups of water for yesterday. What can I eat?", /^Logging 2 cups \(16 oz\) of water for Sat, Nov 14\./],
    ["a meal that was eaten", { kind: "mark_eaten", date: DATE, slot: "meal-2" }, "I ate my lunch. What can I eat for dinner?", /^Marking meal 2 on Sun, Nov 15 as eaten\./],
    ["a meal that was not eaten", { kind: "mark_not_eaten", date: DATE, slot: "meal-2" }, "I did not eat my lunch. What can I eat?", /as not eaten\./],
    ["a skipped meal that comes back", { kind: "restore_slot", date: DATE, slot: "meal-2" }, "Bring lunch back. What can I eat?", /^Bringing back meal 2/],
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
  it("says two cups when it logs two cups", async () => {
    const [reply, ...kinds] = await answer("Done. Have satay for lunch.", [{ ...water, ml: 240 }, { ...water, ml: 240 }], "I had a cup of water at 8 and one at 10. What can I eat?");
    expect(kinds).toEqual(["log_water", "log_water"]); expect(reply).toMatch(/^Logging 1 cup \(8 oz\) of water, 2 times\./);
  });
  it("does not ask for the whole message again, because the water is logged", async () => {
    const down = { searchFoods: async () => { throw new Error("down"); }, profileRules: async () => null }; vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await answer("Done. Have satay for lunch.", [water], "Log 2 cups of water. What can I eat?", {}, down)).toEqual([`Logging 2 cups (16 oz) of water. ${REST_INCOMPLETE}`, "log_water"]);
  });
  it("says no food that the model wrote into the name of a workout", async () => {
    const run = (name: string) => answer("Done. Have satay for lunch.", [{ kind: "log_workout", date: DATE, name, minutes: 30 }], "I ran for 30 minutes. What can I eat?");
    expect((await run("Run, then satay for lunch"))[0]).toMatch(/^Logging Cardio\./); expect((await run("Run"))[0]).toMatch(/^Logging Run\./);
  });
  it("tells what is not done beside a record that stays", async () => {
    const log = { kind: "log_meal", date: DATE, slot: "snack", title: "Satay", items: [{ name: "Satay", grams: 200 }] };
    const [reply, ...kinds] = await answer("Satay and water are logged, and satay is on your list.", [log, water, { kind: "add_to_shopping_list", names: ["Satay"] }], "I had satay. Put satay on my shopping list, log 2 cups of water.");
    expect(kinds).toEqual(["log_meal", "log_water"]); expect(reply).toContain("Your food record is ready."); expect(reply).toContain(OTHERS_NOT_DONE);
  });
  it("leaves an answer alone that passes", async () =>
    expect(await answer("Logged 2 cups of water.", [water], "Log 2 cups of water")).toEqual(["Logged 2 cups of water.", "log_water"]));
});
it.each(["Log a 30 minute run. What can I eat?", "Log 45 minutes of yoga", "Log 5 km on the bike"])("offers no food search for a workout: %s", (said) => expect(typedDish(said)).toBeNull());
