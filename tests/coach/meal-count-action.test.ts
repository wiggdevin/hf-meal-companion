/** "I want 5 meals a day": what the server reads, what it hands to the phone, and that the words ask for no five ideas. */
import { describe, expect, it, vi } from "vitest";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { countFirst, FEWEST_MEALS, MOST_MEALS } from "@/lib/coach/actions/set-meal-count";
import { misread, namesMealCount } from "@/lib/coach/intent";
import { actionsInScope } from "@/lib/coach/scope";
import { MAX_MEALS_PER_DAY, MIN_MEALS_PER_DAY } from "@/lib/settings/meal-count-change";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAY = "2027-03-08", NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const read = (wire: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "set_meal_count", ...wire });

describe("on the server", () => {
  it("reads the number, and no date or meal comes along", () => {
    expect(read({ numericArgs: [5] }).data).toEqual({ kind: "set_meal_count", count: 5 });
    expect(read({ numericArgs: [3], date: DAY, slot: "meal-1" }).data).toEqual({ kind: "set_meal_count", count: 3 });
    for (const wire of [{}, { numericArgs: [] }, { numericArgs: [0] }, { numericArgs: [2.5] }, { numericArgs: [-3] }]) expect(read(wire).success, JSON.stringify(wire)).toBe(false);
  });
  it("asks again for a number that the plan cannot have", async () => {
    expect([FEWEST_MEALS, MOST_MEALS]).toEqual([MIN_MEALS_PER_DAY, MAX_MEALS_PER_DAY]);
    const ground = (count: number) => groundActions("u1", [{ kind: "set_meal_count", count }] as never, NO_RULES, groundPorts());
    for (const count of [1, 7]) expect(await ground(count)).toMatchObject({ actions: [], clarifications: ["Your plan can have 2 to 6 meals a day, so nothing changed. Which number do you want?"] });
    for (const count of [2, 6]) expect(await ground(count)).toMatchObject({ actions: [{ kind: "set_meal_count", count }], clarifications: [] });
  });
  it("goes before the times, so that a new meal can get one, and the last number wins", () => {
    const times = { kind: "set_meal_times" }, [three, five] = [3, 5].map((count) => ({ kind: "set_meal_count", count }));
    expect(countFirst([times, three, five])).toEqual([five, times]); expect(countFirst([times])).toEqual([times]);
  });
  it("works from every page, not from the card of one meal on one day", () => {
    const kept = (scope: object) => actionsInScope([{ kind: "set_meal_count" as const }], scope as never).length;
    expect([kept({ kind: "global" }), kept({ kind: "page", page: "foods" }), kept({ kind: "component", slotId: "meal-2", date: DAY })]).toEqual([1, 1, 0]);
  });
});

describe("the words", () => {
  it.each(["I want 5 meals a day", "give me four meals per day", "can you do 3 bigger meals a day?", "six small meals every day please", "plan 5 meals for me each day", "2 meals daily", "I'd like more meals a day"])(
    "ask for another plan: %s", (text) => { expect(namesMealCount(text)).toBe(true); expect(misread({ intent: "suggest_options" }, text)).toBe(true); });
  it.each(["suggest 5 meals", "give me 3 meal ideas for today", "show me four recipes", "I drink 5 glasses of water a day", "what are 3 good meals? I train every day"])(
    "still ask for ideas: %s", (text) => { expect(namesMealCount(text)).toBe(false); expect(misread({ intent: "suggest_options" }, text)).toBe(false); });
  it("leave the other quick reads alone", () => { expect(misread({ intent: "log_food" }, "I want 5 meals a day")).toBe(false); });
});

it("hands the number over in a turn, marks of the old plan first, and says so when it cannot be", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const said = "Five it is, from today on.";
  const turn = async (user: string, actions: object[], scope?: object) => {
    const request = { threadId: null, messageId: crypto.randomUUID(), text: "I want 5 meals a day", now: `${DAY}T18:00:00.000Z`, tz: "UTC", ...(scope ? { scope } : {}) };
    const out = await runFakeTurn(makeFakeDb({}).client, user, request as never, {
      generate: vi.fn().mockResolvedValue({ kind: "final", text: said, actions }) as never,
      ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0,
    }) as unknown as { actions: { kind: string }[]; messages: { role: string; content: string }[] };
    return { actions: out.actions, answer: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  const count = (n: number) => ({ kind: "set_meal_count", numericArgs: [n] });
  try {
    const open = await turn("u-c1", [{ kind: "set_meal_times", stringArgs: ["meal-5 20:00"] }, count(5)]);
    expect(open.actions.map((a) => a.kind)).toEqual(["set_meal_count", "set_meal_times"]); expect(open.actions[0]).toMatchObject({ count: 5 }); expect(open.answer).toContain(said);
    const many = await turn("u-c2", [count(8)]); expect(many.actions).toEqual([]); expect(many.answer).toContain("Your plan can have 2 to 6 meals a day"); expect(many.answer).not.toContain(said);
    const card = await turn("u-c3", [count(5)], { kind: "component", slotId: "meal-4", date: DAY });
    expect(card.actions).toEqual([]); expect(card.answer).not.toContain(said); expect(card.answer).toContain("from this meal card I can only change this meal on this day");
  } finally { vi.unstubAllEnvs(); }
});
