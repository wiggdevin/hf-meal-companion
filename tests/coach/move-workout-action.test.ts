/** The coach moves a planned workout: what the server reads, checks against the phone's plan, and asks back. */
import { describe, expect, it, vi } from "vitest";
import { actionsInScope, scopeDropNotice } from "@/lib/coach/scope";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

// 2027-03-08 is a Monday.
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", FIRST = "Upper Body", SECOND = "Lower Body";

describe("on the server", () => {
  const ground = (input: object, training?: object) => groundActions("u1", [{ kind: "move_workout", ...input } as never], {} as never, groundPorts({ training: training as never }));
  const plan = { days: [{ date: MON, workout: FIRST }, { date: WED, workout: SECOND }], workouts: [] };
  it("names the workout from the phone's plan, and asks back when the day holds none or cannot be", async () => {
    expect((await ground({ from: MON, to: TUE, everyWeek: true }, { plan, today: MON })).actions).toEqual([{ actionId: "g1", kind: "move_workout", from: MON, to: TUE, everyWeek: true, workout: FIRST, flagged: [] }]);
    expect((await ground({ from: WED, to: TUE }, { plan, today: MON })).actions, "a day sooner").toHaveLength(1);
    for (const [input, training, said] of [[{ from: MON, to: TUE }, undefined, "could not see the training plan"], [{ from: MON, to: TUE }, { today: MON }, "could not see the training plan"], [{ from: TUE, to: WED }, { plan, today: MON }, "no workout on Tue, Mar 9"],
      [{ from: MON, to: MON }, { plan, today: MON }, "I moved nothing. The workout is on that day already."], [{ from: MON, to: MON, everyWeek: true }, { plan, today: MON }, "I moved nothing. The workout is on that day already."],
      [{ from: MON, to: "2027-02-30" }, { plan, today: MON }, "not in the calendar"], [{ from: WED, to: MON }, { plan, today: TUE }, "That day is over"], [{ from: MON, to: WED }, { plan, today: TUE }, `I did not move ${FIRST}. ${SECOND} is on that day, and the old day is over. Pick a free day.`], [{ from: MON, to: "2027-03-15", everyWeek: true }, { plan, today: MON }, "less than a week away"]] as const)
      expect(await ground(input, training), said).toEqual({ actions: [], clarifications: [expect.stringContaining(said)] });
  });
  it("names the workout of a later week when this week's stands on another day", async () => {
    const days = [{ date: TUE, workout: SECOND }, { date: "2027-03-22", workout: FIRST }], every = { from: MON, to: TUE, everyWeek: true };
    expect((await ground(every, { plan: { days, workouts: [] }, today: MON })).actions).toEqual([expect.objectContaining({ workout: FIRST, everyWeek: true })]);
    expect((await ground({ ...every, everyWeek: undefined }, { plan: { days, workouts: [] }, today: MON })).clarifications[0], "one time means this day").toContain("no workout on Mon, Mar 8");
    expect((await ground(every, { plan, today: WED })).actions, "this week's day is over, the next weeks move").toHaveLength(1);
  });
  it("reads the provider's shape, with today for a day that is left out, and no other word for how often", () => {
    const read = (over: object) => coachActionWireSchemaFor(MON).safeParse({ kind: "move_workout", ...over }).data;
    expect(read({ from: WED, stringArgs: [TUE, "once"] })).toEqual({ kind: "move_workout", from: WED, to: TUE });
    expect(read({ stringArgs: [TUE, "weekly"] })).toEqual({ kind: "move_workout", from: MON, to: TUE, everyWeek: true });
    expect([read({ from: WED, stringArgs: [TUE, "monthly"] }), read({ from: WED }), read({ from: "Monday", stringArgs: [TUE] })]).toEqual([undefined, undefined, undefined]);
  });
  it("belongs to the main coach and the Today page, not to a meal card", () => {
    const action = { kind: "move_workout" as const, from: MON, to: TUE };
    expect([undefined, { kind: "page", page: "today" }, { kind: "page", page: "foods" }, { kind: "component", slotId: "meal-1", date: MON }].map((scope) => actionsInScope([action], scope as never).length)).toEqual([1, 1, 0, 0]);
    expect(scopeDropNotice({ kind: "page", page: "foods" }, ["move_workout"])).toContain("Ask on Today or the main coach");
    expect(buildSystemPrompt({ today: MON, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/move_workout \{ from[\s\S]*Call get_training first/);
  });
  it("carries the plan of the question to the answer, and the person's own date", async () => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const turn = async (req: object, to = TUE) => {
        const out = await runFakeTurn(makeFakeDb({ tables: {} }).client, "u-move", { threadId: null, messageId: crypto.randomUUID(), text: "I can't train Monday, move it", now: "2027-03-09T02:00:00Z", tz: "America/Denver", ...req } as never,
          { generate: vi.fn().mockResolvedValue({ kind: "final", text: "Moved it.", actions: [{ kind: "move_workout", from: MON, stringArgs: [to, "once"] }] }) as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: MON, nutrients: [] }) } as never, now: () => 0 });
        return JSON.stringify(out);
      };
      expect(await turn({ trainingPlan: plan })).toContain(`"workout":"${FIRST}"`);
      const blind = await turn({}); expect(blind).toContain("could not see the training plan"); expect(blind).not.toContain(`"workout"`);
      expect(await turn({ trainingPlan: plan }, "2027-03-07"), "it is still Monday in Denver").toContain("That day is over");
      expect(await turn({ trainingPlan: plan, scope: { kind: "page", page: "today", date: "2027-03-20" } }), "the day on screen is not today").toContain(`"workout":"${FIRST}"`);
    } finally { vi.unstubAllEnvs(); }
  });
});
