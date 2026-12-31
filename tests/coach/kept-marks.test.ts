import { beforeEach, describe, expect, it, vi } from "vitest";
import { withoutListMarkConfirmations } from "@/lib/coach/list-mark-confirmation";
import { LIST_MARK_CAP_NOTICE } from "@/lib/coach/turn";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, RESTRICTED, stubCoachEnv, uid } from "./_w4c3_turn_harness";

const REFS = { Paella: uid("71"), "Halloumi, fried": uid("72"), Satay: uid("73"), "Peanut butter": uid("74") } as const;
type Food = keyof typeof REFS;
type Status = "avoid" | "eats";
/** One turn of an account with food rules: what the model wrote, with its actions. */
async function answer(reply: string, actions: object[], on: Partial<Record<Food, Status>> = {}, text = "Change my food lists") {
  const rows = Object.entries(on).map(([name, status]) => ({ user_id: "u1", food_ref_id: REFS[name as Food], status }));
  const { client } = makeDb({ ...RESTRICTED, user_food_prefs: rows, food_refs: Object.entries(REFS).map(([name, id]) => ({ id, kind: "user", user_food_id: id, user_foods: { name } })) }, { spend: true });
  const hit = (name: Food) => ({ foodRefId: REFS[name], name, verdict: on[name] === "avoid" ? "blocked" : "unverified", prefStatus: on[name] ?? null, kcal: 150, protein: 8, carbs: 18, fat: 5 });
  const searchFoods = async (_user: string, query: string) => (Object.keys(REFS) as Food[]).filter((name) => query.toLowerCase().includes(name.split(",")[0].toLowerCase())).map(hit);
  const out = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text } as never,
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
  it("says that it takes three at a time", async () => {
    const [said, ...kinds] = await answer("No paella, satay or halloumi for you any more.", [on, { kind: "add_to_avoid", name: "Satay" }, { kind: "add_to_avoid", name: "Halloumi, fried" }]);
    expect(said).toContain(LIST_MARK_CAP_NOTICE); expect(kinds).toEqual(["add_to_avoid", "add_to_avoid", "add_to_avoid"]);
  });
});
it("reads the words that the prompt asks for as the change itself", () => {
  const said = "Paella is ready to come off your Avoid list. Tap Confirm to save it.";
  expect(withoutListMarkConfirmations(said, [off])).toBe("Tap Confirm to save it.");
  for (const other of [[], [on], [{ ...off, name: "Halloumi" }]]) expect(withoutListMarkConfirmations(said, other)).toBe(said);
});
