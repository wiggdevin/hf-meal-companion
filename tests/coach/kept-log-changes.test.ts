/** "Delete the satay from my log", from a person with food rules: nobody has checked satay, and it goes all the same. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OTHERS_NOT_DONE } from "@/lib/coach/reask";
import { keptMarks } from "@/lib/server/coach-turn/kept-marks";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, RESTRICTED, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const [SATAY, RICE, LAKSA, ENTRY] = [uid("73"), uid("74"), uid("75"), uid("55")], DATE = "2026-11-15";
const NAMES: Record<string, string> = { [SATAY]: "Satay", [RICE]: "Rice", [LAKSA]: "Laksa" };
const item = (id: string, seq: number, food_ref_id: string) => ({ id: uid(id), seq, qty: 1, unit: "g", grams: 100, food_ref_id, food_revision_id: 7, snapshot: {}, nutrition_partial: null });
/** One turn of an account with food rules that has a meal on its log. Nobody has checked satay or laksa. `what`: what this phone calls the meal. */
async function answer(reply: string, actions: object[], text: string, { foods = [SATAY], what = "Satay at 08:30", ...req }: { foods?: string[]; what?: string | null; confirmsLogs?: boolean } = {}) {
  const { client } = makeDb({ ...RESTRICTED, food_refs: Object.entries(NAMES).map(([id, name]) => ({ id, kind: "user", catalog_food_id: null, user_food_id: id, user_foods: { name } })),
    log_entries: [{ id: ENTRY, user_id: "u1", title: null, method: "text", media_ref: null, deleted_at: null, eaten_at: `${DATE}T08:30:00Z`, local_date: DATE, slot: "extra", note: null, log_items: foods.map((id, i) => item(`8${i}`, i, id)) }] }, { spend: true });
  const hit = (name: string, id: string) => ({ foodRefId: id, name, verdict: "unverified", prefStatus: null, kcal: 150, protein: 8, carbs: 18, fat: 5 });
  const searchFoods = async (_user: string, query: string) => (/satay/i.test(query) ? [hit("Satay", SATAY)] : /laksa/i.test(query) ? [hit("Laksa", LAKSA)] : /rice/i.test(query) ? [{ ...hit("Rice", RICE), verdict: "allowed" }] : []);
  const out = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text, now: `${DATE}T09:14:00Z`, tz: "UTC", ...(what ? { recentEntries: [{ entryId: ENTRY, what }] } : {}), ...req } as never,
    { generate: (async () => finalStep(reply, { actions })) as never, ports: { ...basePorts(), searchFoods } as never, classifyIntent: noClassify(), verifyReply: noVerify() }) as unknown as { actions: { kind: string }[] };
  return [replyOf(out as never), ...out.actions.map((a) => a.kind)];
}
const gone = { kind: "delete_entry", entryId: ENTRY }, laksa = /I couldn’t check laksa against your food rules yet, so I left it out\./;

describe("a change to a meal on the log", () => {
  stubCoachEnv({}, () => { vi.stubGlobal("fetch", vi.fn()); }, () => { vi.unstubAllGlobals(); });
  beforeEach(() => { resetRateLimits(); });
  it.each([
    ["deleted", gone, "Deleted the satay from your log.", "Delete the satay from my log", "Deleting Satay at 08:30."],
    ["moved", { kind: "move_entry", entryId: ENTRY, at: "07:45" }, "Moved the satay to 7:45.", "I had the satay at 7:45", "Moving Satay at 08:30 to 07:45."],
    ["corrected", { kind: "correct_amount", entryId: ENTRY, items: [{ name: "Satay", grams: 200 }] }, "Your satay is 200 g now.", "It was 200 g of satay", "Correcting Satay at 08:30."],
    ["given a note", { kind: "note_meal", entryId: ENTRY, how: "add", note: "too salty" }, "Added a note to the satay.", "Note on the satay: too salty", "Adding a note to Satay at 08:30."],
  ])("is done although nobody checked its food: %s", async (_name, action, reply, text, said) => {
    expect(await answer(reply, [action], text)).toEqual([said, action.kind]);
  });
  it("is done when the answer names another food that nobody checked, and only that one is told", async () => {
    const [said, ...kinds] = await answer("Deleted the satay. Have laksa instead.", [gone], "Delete the satay from my log. What can I eat instead?");
    expect(kinds).toEqual(["delete_entry"]); expect(said).toMatch(/^Deleting Satay at 08:30\. /); expect(said).toMatch(laksa); expect(said).not.toMatch(/satay against|instead/);
  });
  it("knows the foods of a meal that is called by their number", async () => {
    expect(await answer("Deleted the rice and the satay.", [gone], "Delete my breakfast", { foods: [RICE, SATAY], what: null })).toEqual(["Deleting 2 items at 08:30.", "delete_entry"]);
    const [said] = await answer("Deleted it. Have laksa instead.", [gone], "Delete my breakfast. What can I eat?", { foods: [RICE, SATAY], what: null }); expect(said).toMatch(laksa);
  });
  it("waits when the answer logs a meal too, because it can belong to that log", async () => {
    const log = { kind: "log_meal", date: DATE, slot: "snack", title: "Laksa", items: [{ name: "Laksa", grams: 200 }] };
    const [said, ...kinds] = await answer("Satay is out and laksa is in.", [gone, log], "Delete the satay from my log. I had laksa.", { confirmsLogs: true });
    expect(kinds).not.toContain("delete_entry"); expect(said).not.toMatch(/Deleting/);
  });
  it("takes one food out of the meal", async () => {
    const out = { kind: "remove_logged_food", entryId: ENTRY, items: [{ name: "Satay" }] };
    expect(await answer("I took the satay out of your breakfast.", [out], "I did not eat the satay", { foods: [RICE, SATAY], what: "Breakfast at 08:30" })).toEqual(["Taking Satay out of Breakfast at 08:30.", "remove_logged_food"]);
  });
  it("tells what else is not done", async () => {
    const [said, ...kinds] = await answer("Done, and satay is on your list.", [gone, { kind: "add_to_shopping_list", names: ["Laksa"] }], "Delete the satay from my log and put laksa on my shopping list");
    expect(kinds).toEqual(["delete_entry"]); expect(said).toContain(OTHERS_NOT_DONE);
  });
  it("answers a question about the food that goes", async () => {
    const [said, ...kinds] = await answer("Deleted it. Satay is fine tomorrow.", [gone], "Delete the satay from my log. Can I have satay tomorrow?");
    expect(kinds).toEqual(["delete_entry"]); expect(said).toMatch(/^Deleting Satay at 08:30\. I couldn\u2019t check satay against your food rules yet/);
    expect(await answer("Deleted the satay.", [gone], "Can you delete the satay from my log?")).toEqual(["Deleting Satay at 08:30.", "delete_entry"]);
  });
  it("leaves an answer alone that passes", async () => expect(await answer("Deleted it.", [gone], "Delete my breakfast")).toEqual(["Deleted it.", "delete_entry"]));
  it("keeps a rest day beside food talk that is held back", async () => {
    const [said, ...kinds] = await answer("Today is a rest day. Have laksa for lunch.", [{ kind: "set_day_type", date: DATE, dayAs: "rest" }], "Make today a rest day. What can I eat?");
    expect(kinds).toEqual(["set_day_type"]); expect(said).toMatch(/^Setting Sun, Nov 15 as a rest day\. /); expect(said).toMatch(laksa);
  });
});
it("tells the rule that a food breaks when it stays on the log, and not when it goes", () => {
  const told = (action: object, reason: string | null, name = "satay") => keptMarks([{ actionId: "a1", flagged: [], entryId: ENTRY, what: "Satay at 08:30", ...action } as never],
    { textChecks: [], replaced: { by: "reply_scan", reasons: [], incomplete: false, held: [{ name, reason }] } }, { question: "", today: DATE }).others.length;
  const moved = { kind: "move_entry", at: "07:45" }, out = (name: string) => ({ kind: "remove_logged_food", foods: [{ name, itemId: RICE }] });
  expect([told(gone, "allergen:peanut"), told(moved, "allergen:peanut"), told(moved, "avoid_list"), told(moved, null), told(moved, null, "chicken satay"), told(moved, null, "laksa")]).toEqual([0, 1, 0, 0, 1, 1]);
  expect(told({ kind: "note_meal", how: "add", note: "No laksa next time", at: { entryId: ENTRY } }, null, "laksa"), "a food of their note").toBe(0);
  expect([told(out("Satay"), "allergen:peanut"), told(out("Rice"), "allergen:peanut"), told(out("Rice"), null)]).toEqual([0, 1, 0]);
});
it.each(["set_slot_meal", "plan_meals", "add_slot_item", "save_recipe"])("deletes no meal whose food was to go elsewhere, when that is not done: %s", (kind) => {
  const { marks, rest } = keptMarks([{ ...gone, actionId: "a1", flagged: [], what: "Satay at 08:30" }, { kind, actionId: "a2", flagged: [] }] as never,
    { textChecks: [], replaced: { by: "reply_scan", reasons: [], incomplete: false, held: [{ name: "laksa", reason: null }] } }, { question: "", today: DATE });
  expect(marks).toEqual([]); expect(rest).toHaveLength(2);
});
