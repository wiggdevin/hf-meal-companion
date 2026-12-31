/** New targets and a meal on several days wait for a tap, and neither the words of the answer nor an old card hide that. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { needsConfirmation, promisesCard, proposalLines, proposalTitle, waitingText } from "@/lib/coach/actions/confirm";
import { initialChatState, nextChatState, SUPERSEDED_COPY, type ChatState } from "@/lib/coach/chat-state";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";
import { groundPorts } from "./action-golden/ground-corpus";

vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
const DAY = "2027-03-08", act = (body: object, actionId = crypto.randomUUID()) => ({ actionId, flagged: [], ...body }) as unknown as CoachAction;
const targets = (kcal: number) => act({ kind: "set_targets", dayType: "both", kcal });
const WEEK = ["08", "09", "10", "11", "12"].map((d) => `2027-03-${d}`);
const meal = (dates: string[], over: object = {}) => act({ kind: "set_slot_meal", slot: "meal-1", from: dates[0], title: "Eggs", items: [], dates, ...over });

describe("what the card says", () => {
  it("names every day up to four, then the first and the last one", () => {
    expect(proposalTitle(meal(WEEK.slice(0, 2)))).toBe("Meal 1 on 2 days: Eggs"); expect(proposalLines(meal(WEEK.slice(0, 2)))[0]).toBe("Mon, Mar 8 · Tue, Mar 9");
    expect(proposalLines(meal(WEEK, { weekdays: [0, 1, 2, 3, 4, 5, 6] }))[0]).toBe("Mon, Mar 8 to Fri, Mar 12");
    expect(proposalLines(meal(WEEK, { weekdays: [5, 4, 3, 2, 1] }))[0]).toBe("Mon, Mar 8 to Fri, Mar 12, only Mon, Tue, Wed, Thu, Fri"); expect(proposalLines(meal(WEEK))[0]).toBe("Mon, Mar 8 to Fri, Mar 12");
    expect([proposalTitle(meal(WEEK.slice(0, 1))), proposalLines(meal(WEEK.slice(0, 1)))]).toEqual([null, []]);
  });
  it("leaves out the targets of now when the account has none", () => {
    expect(proposalLines(targets(2000), { activeTargetProfile: null })).toEqual([]); expect(proposalTitle(targets(2000))).toBeNull();
  });
  it("shows units and body facts as before", () => {
    const units = act({ kind: "update_profile", weightUnit: "kg" }); expect([needsConfirmation(units), proposalTitle(units), proposalLines(units)]).toEqual([false, null, []]);
  });
});

describe("a second proposal", () => {
  const turn = (state: ChatState, id: string, seq: number, ...actions: CoachAction[]) => nextChatState(state, { type: "turn", response: { threadId: "t1", suggestions: [], actions, draft: null, deflected: false,
    toolsUsed: [], model: { provider: "gemini", modelId: "m" }, messages: [{ id, role: "assistant", content: "Ready.", seq }] } });
  const states = (state: ChatState) => state.actions.map((e) => e.status);
  it("takes the place of the first one for the same thing, and of no other", () => {
    const first = turn(initialChatState("t1"), "m1", 2, targets(2000), meal(WEEK), meal(WEEK, { slot: "meal-3" })); expect(states(first)).toEqual(["proposed", "proposed", "proposed"]);
    const next = turn(first, "m2", 4, targets(1900), meal([...WEEK, "2027-03-13"], { title: "Oats" })); expect(states(next)).toEqual(["dismissed", "dismissed", "proposed", "proposed", "proposed"]);
    expect(next.actions[0].reason).toBe(SUPERSEDED_COPY);
  });
  const both = (first: object, second: object) => states(turn(turn(initialChatState("t1"), "m1", 2, act(first)), "m2", 4, act(second)));
  it.each([
    ["the other day type", { kind: "set_targets", dayType: "training", kcal: 2300 }, { kind: "set_targets", dayType: "rest", kcal: 2000 }],
    ["one of two day types", { kind: "set_targets", dayType: "both", kcal: 2300 }, { kind: "set_targets", dayType: "rest", kcal: 2000 }],
    ["protein after calories", { kind: "set_targets", dayType: "both", kcal: 2000 }, { kind: "set_targets", dayType: "both", proteinG: 150 }],
    ["activity after the goal", { kind: "update_profile", goal: "lose_fat" }, { kind: "update_profile", activityLevel: "light" }],
    ["other days", { ...meal(WEEK.slice(0, 3)) }, { ...meal(WEEK.slice(3)) }], ["some of the days", { ...meal(WEEK) }, { ...meal(WEEK.slice(0, 2)) }],
  ])("keeps the first one when the second does not set all of it: %s", (_what, first, second) => { expect(both(first, second)).toEqual(["proposed", "proposed"]); });
  it.each([
    ["both day types after one", { kind: "set_targets", dayType: "rest", kcal: 2000 }, { kind: "set_targets", dayType: "both", kcal: 1900 }],
    ["an automatic one", { kind: "set_targets", dayType: "both", kcal: 2000 }, { kind: "set_targets", dayType: "both", kcal: null }],
    ["another goal", { kind: "update_profile", goal: "lose_fat" }, { kind: "update_profile", goal: "maintain", activityLevel: "light" }],
  ])("drops the first one when the second sets all of it: %s", (_what, first, second) => { expect(both(first, second)).toEqual(["dismissed", "proposed"]); });
  it("stays beside another one of the same answer, and beside a change of one day", () => {
    expect(states(turn(initialChatState("t1"), "m1", 2, targets(2000), targets(1900)))).toEqual(["proposed", "proposed"]);
    expect(states(turn(turn(initialChatState("t1"), "m1", 2, meal(WEEK)), "m2", 4, meal(WEEK.slice(0, 1))))).toEqual(["proposed", "pending"]);
  });
});

describe("what the answer says", () => {
  beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); }); afterEach(() => { vi.unstubAllEnvs(); });
  const TARGETS = { kind: "set_targets", numericArgs: [2000, 0], stringArgs: ["both"] }, WATER = { kind: "log_water", numericArgs: [480] };
  const answer = async (user: string, text: string, ...actions: object[]) => {
    const request = { threadId: null, messageId: crypto.randomUUID(), text: "please change that", now: `${DAY}T18:00:00.000Z`, tz: "UTC" };
    const out = await runFakeTurn(makeFakeDb({}).client, user, request as never, { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions }) as never,
      ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0,
    }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
    expect(out.actions).toHaveLength(actions.length); return out.messages.findLast((m) => m.role === "assistant")!.content;
  };
  it("that nothing is saved before the tap", async () => {
    expect(await answer("u-c1", "Set both days to 2,000 kcal.", TARGETS)).toBe("Set both days to 2,000 kcal. Nothing is saved until you tap Confirm.");
    expect(waitingText("Eggs for two days.", [meal(WEEK.slice(0, 2))])).toBe("Eggs for two days. Nothing is saved until you tap Confirm.");
  });
  it("the same for a food that leaves Avoid with no model", async () => {
    const said = "Take salmon off my avoid list", request = { threadId: null, messageId: crypto.randomUUID(), text: said, now: `${DAY}T18:00:00.000Z`, tz: "UTC" };
    const generate = vi.fn(), out = await runFakeTurn(makeFakeDb({}).client, "u-c6", request as never, { generate: generate as never,
      classifyIntent: vi.fn().mockResolvedValue({ intent: "remove_from_avoid", confidence: 0.99, args: { name: "salmon" }, argConfidence: { name: 0.99 }, raw: {} }) as never,
      ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { messages: { content: string }[] };
    expect(generate).not.toHaveBeenCalled(); expect(out.messages.at(-1)!.content).toBe("Removing Salmon, Atlantic from your Avoid list. Nothing is saved until you tap Confirm.");
  });
  it("that one part waits, when the rest is saved", async () => {
    expect(await answer("u-c3", "Logged 2 cups of water and set both days to 2,000 kcal.", WATER, TARGETS)).toMatch(/kcal\. One part waits: tap Confirm to save it\.$/);
  });
  it("how many parts wait, and ends the sentence before it", () => {
    const water = act({ kind: "log_water", ml: 480 }), goal = act({ kind: "update_profile", goal: "lose_fat" });
    expect(waitingText("2,000 kcal on both days", [targets(2000)])).toBe("2,000 kcal on both days. Nothing is saved until you tap Confirm.");
    expect(waitingText("Logged the water.", [water, goal, targets(2000)])).toBe("Logged the water. 2 parts wait: tap Confirm on each to save it."); expect(waitingText("", [targets(2000)])).toBe("Nothing is saved until you tap Confirm.");
  });
  it("no Confirm that is not there: the model is asked again, and then the answer says that nothing is saved", async () => {
    const asked = async (text: string, user: string, ...replies: object[]) => {
      const generate = vi.fn(); for (const r of replies) generate.mockResolvedValueOnce({ kind: "final", ...r });
      const request = { threadId: null, messageId: crypto.randomUUID(), text, now: `${DAY}T18:00:00.000Z`, tz: "UTC" };
      const out = await runFakeTurn(makeFakeDb({}).client, user, request as never, { generate: generate as never, verifyReply: async () => ({ flagged: false, p: 0 }),
        ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { calls: generate.mock.calls.length, actions: out.actions.length, said: out.messages.findLast((m) => m.role === "assistant")!.content };
    };
    const ask = asked.bind(null, "set my training day calories to 2300");
    const empty = { text: "2,000 kcal is ready. Tap **Confirm** to save it.", actions: [] };
    expect(await ask("u-c7", empty, { ...empty, actions: [TARGETS] })).toEqual({ calls: 2, actions: 1, said: empty.text });
    expect(await ask("u-c8", empty, empty)).toMatchObject({ calls: 2, actions: 0, said: expect.stringMatching(/^There is nothing to confirm here, and nothing changed\. Tell me once more/) });
    expect([promisesCard(empty.text, "2,000 kcal. Nothing is saved until you tap Confirm."), promisesCard("Please confirm the weight.", null)], "its card is still there").toEqual([false, false]);
    expect(["Press Confirm to save it.", "Hit the Confirm button.", "Click on Confirm."].map((said) => promisesCard(said, null))).toEqual([true, true, true]);
    // A new food rule comes with a card of its own, and the Confirm on that one is no action.
    const rule = { text: "Your vegetarian diet is ready to save as a rule. Tap Confirm on the card.", actions: [] };
    expect(await asked("I am vegetarian", "u-c9", rule, rule)).toEqual({ calls: 1, actions: 0, said: rule.text });
  });
  it("nothing more when it says so already, or when nothing waits", async () => {
    expect(await answer("u-c4", "2,000 kcal is ready. Tap Confirm to save it.", TARGETS)).toBe("2,000 kcal is ready. Tap Confirm to save it.");
    expect(await answer("u-c5", "Logged 2 cups of water.", WATER)).toBe("Logged 2 cups of water."); expect(waitingText("Eggs today.", [meal(WEEK.slice(0, 1))])).toBe("Eggs today.");
  });
});
