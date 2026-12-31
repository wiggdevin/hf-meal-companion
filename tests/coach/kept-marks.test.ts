import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { withoutListMarkConfirmations } from "@/lib/coach/list-mark-confirmation";
import { OTHERS_NOT_DONE } from "@/lib/coach/reask";
import { LIST_MARK_CAP_NOTICE } from "@/lib/coach/turn";
import { keptMarks } from "@/lib/server/coach-turn/kept-marks";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, RESTRICTED, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const REFS = { Paella: uid("71"), "Halloumi, fried": uid("72"), Satay: uid("73"), "Peanut butter": uid("74"), "Cheese, feta": uid("75") } as const;
type Food = keyof typeof REFS;
/** What the food rules know of Paella: nothing is against it, and it is on the Avoid list. */
const read = vi.hoisted(() => ({ paella: false }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => { const own = await orig<typeof import("@/lib/coach/suggest-policy")>();
  return { ...own, loadSuggestionEvidence: async (...args: Parameters<typeof own.loadSuggestionEvidence>) => !read.paella ? own.loadSuggestionEvidence(...args)
    : { status: "ready", preferenceFlags: [], byIdentity: { [`ref:${REFS.Paella}`]: { allergenTags: [], allergenEvidence: {}, checkedAllergens: ["gluten", "dairy", "apple", "peanut", "egg"], ingredientsText: null, foodName: "Paella", foodBrand: null,
      policyCategories: [], facets: { human_food: { p: 0.99 } }, noCook: null, onEatsList: false, onAvoidList: true, role: null } } } }; });
type Status = "avoid" | "eats";
/** One turn of an account with food rules: what the model wrote, with its actions. */
async function answer(reply: string, actions: object[], on: Partial<Record<Food, Status>> = {}, text = "Change my food lists", req: object = {}) {
  const rows = Object.entries(on).map(([name, status]) => ({ user_id: "u1", food_ref_id: REFS[name as Food], status }));
  const { client } = makeDb({ ...RESTRICTED, user_food_prefs: rows, food_refs: Object.entries(REFS).map(([name, id]) => ({ id, kind: "user", user_food_id: id, user_foods: { name } })) }, { spend: true });
  const hit = (name: Food) => ({ foodRefId: REFS[name], name, verdict: on[name] === "avoid" ? "blocked" : "unverified", prefStatus: on[name] ?? null, kcal: 150, protein: 8, carbs: 18, fat: 5 });
  const searchFoods = async (_user: string, query: string) => (Object.keys(REFS) as Food[]).filter((name) => name.split(", ").some((part) => query.toLowerCase().includes(part.toLowerCase()))).map(hit);
  const out = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text, ...req } as never,
    { generate: (async () => finalStep(reply, { actions })) as never, ports: { ...basePorts(), searchFoods } as never, classifyIntent: noClassify(), verifyReply: noVerify() }) as unknown as { actions: { kind: string }[]; messages: { content: string }[] };
  return [replyOf(out), ...out.actions.map((a) => a.kind)];
}
const off = { kind: "remove_from_avoid", name: "Paella" }, on = { kind: "add_to_avoid", name: "Paella" };

describe("a change of the food lists", () => {
  stubCoachEnv({}, () => { vi.stubGlobal("fetch", vi.fn()); }, () => { vi.unstubAllGlobals(); });
  beforeEach(() => { resetRateLimits(); });
  it.each([
    ["Paella is ready to come off your Avoid list. Tap Confirm to save it.", "Paella is ready to come off your Avoid list. Tap Confirm to save it."],
    ["Taking paella off your Avoid list is ready. Tap Confirm.", "Removing Paella from your Avoid list. Nothing is saved until you tap Confirm."],
    ["Sure, you can have paella again once you confirm.", "Removing Paella from your Avoid list. Nothing is saved until you tap Confirm."],
  ])("takes a food off Avoid with its card: %s", async (reply, said) => expect(await answer(reply, [off], { Paella: "avoid" })).toEqual([said, "remove_from_avoid"]));
  it.each(["Got it, no paella from now on.", "Paella goes on your Avoid list.", "I'll keep paella out of your meals."])("puts a food on Avoid: %s", async (reply) =>
    expect(await answer(reply, [on])).toEqual(["Adding Paella to your Avoid list.", "add_to_avoid"]));
  it("takes a food off Favored", async () =>
    expect(await answer("Got it, paella is no favorite any more.", [{ kind: "remove_from_eats", name: "Paella" }], { Paella: "eats" })).toEqual(["Paella is no longer favored.", "remove_from_eats"]));
  it("still leaves out the rest of the answer, and names only that", async () => {
    const [said, ...kinds] = await answer("I'll keep paella out of your meals. Have satay tonight.", [on]);
    expect(said).toMatch(/^Adding Paella to your Avoid list\. I couldn’t check satay against your food rules yet, so I left it out\./); expect(said).not.toMatch(/tonight|Add paella/i); expect(kinds).toEqual(["add_to_avoid"]);
  });
  it("knows the food by its short name", async () =>
    expect(await answer("No halloumi from now on, I promise.", [{ kind: "add_to_avoid", name: "Halloumi, fried" }])).toEqual(["Adding Halloumi, fried to your Avoid list.", "add_to_avoid"]));
  it("knows the food when the catalogue puts its kind first", async () => {
    expect(await answer("Sure, you can have feta again once you confirm.", [{ kind: "remove_from_avoid", name: "Cheese, feta" }], { "Cheese, feta": "avoid" }))
      .toEqual(["Removing Cheese, feta from your Avoid list. Nothing is saved until you tap Confirm.", "remove_from_avoid"]);
  });
  it("says that it takes three at a time", async () => {
    const [said, ...kinds] = await answer("No paella, satay or halloumi for you any more.", [on, { kind: "add_to_avoid", name: "Satay" }, { kind: "add_to_avoid", name: "Halloumi, fried" }]);
    expect(said).toContain(LIST_MARK_CAP_NOTICE); expect(kinds).toEqual(["add_to_avoid", "add_to_avoid", "add_to_avoid"]);
  });
  it("says it once when the same food comes two times", async () =>
    expect((await answer("No more paella, I promise.", [on, on]))[0]).toBe("Adding Paella to your Avoid list."));
  it("says that the other changes of the message are not done", async () => {
    const list = { kind: "add_to_shopping_list", names: ["Satay"] };
    const [said, ...kinds] = await answer("No paella from now on, and satay is on your list.", [on, list], {}, "Paella on Avoid, satay on my shopping list");
    expect(said).toContain(`Adding Paella to your Avoid list. ${OTHERS_NOT_DONE} I couldn’t check satay`); expect(kinds).toEqual(["add_to_avoid"]);
  });
  it("still says what it did not find", async () => {
    const [said, ...kinds] = await answer("How about satay instead?", [on, { kind: "add_to_avoid", name: "Blorp" }], {}, "No paella and no blorp");
    expect(said).toMatch(/^Adding Paella to your Avoid list\. .*could not find "Blorp"/); expect(kinds).toEqual(["add_to_avoid"]);
  });
  it("puts a food of the Avoid list on Favored with its card", async () => {
    read.paella = true; onTestFinished(() => { read.paella = false; });
    expect(await answer("Paella is a favorite now.", [{ kind: "add_to_eats", name: "Paella" }], { Paella: "avoid" })).toEqual(["Adding Paella to your Favored list. Nothing is saved until you tap Confirm.", "add_to_eats"]);
  });
  it("keeps what was found about a food on the log that waits", async () => {
    const log = { kind: "log_meal", date: "2026-11-15", slot: "snack", title: "Paella", items: [{ name: "Paella", grams: 200 }] };
    const [said, ...kinds] = await answer("Paella is logged, and I'll keep it out of your meals.", [log, on], {}, "I had paella and hated it. Log it and put it on Avoid.", { confirmsLogs: true, now: "2026-11-15T09:14:00Z", tz: "UTC" });
    expect(said).toContain("I couldn’t check Paella against your food rules. The log waits for you"); expect(said).not.toContain("finish checking"); expect(kinds).toEqual(["log_meal", "add_to_avoid"]);
  });
});
it("reads the words that the prompt asks for as the change itself", () => {
  const said = "Paella is ready to come off your Avoid list. Tap Confirm to save it.";
  expect(withoutListMarkConfirmations(said, [off])).toBe("Tap Confirm to save it.");
  for (const other of [[], [on], [{ ...off, name: "Halloumi" }]]) expect(withoutListMarkConfirmations(said, other)).toBe(said);
});
it("makes no favorite of a name with a rule or an Avoid mark against another kind of it", () => {
  const curry = { kind: "add_to_eats", name: "Curry, vegetable", verdict: "allowed" } as never;
  const of = (reason: string | null, mark = curry) => keptMarks([mark], { textChecks: [], replaced: { by: "reply_scan", reasons: [], incomplete: false, held: [{ name: "curry", reason }] } }, { question: "", today: "2026-11-15" }).marks.length;
  expect([of("allergen:peanut"), of("avoid_list"), of(null), of("avoid_list", { kind: "add_to_eats", name: "Curry", verdict: "blocked" } as never)]).toEqual([0, 0, 1, 1]);
});
