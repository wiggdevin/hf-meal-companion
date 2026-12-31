/** "I want 5 meals a day": what the server reads, what it hands to the phone, and that the words ask for no five ideas. */
import { describe, expect, it, vi } from "vitest";
import { claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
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
  it("goes before the times, so that a new meal can get one", () => {
    const times = { kind: "set_meal_times" }, five = { kind: "set_meal_count", count: 5 };
    expect(countFirst([times, five])).toEqual([five, times]); expect(countFirst([five, { ...five }])).toEqual([five]); expect(countFirst([times])).toEqual([times]);
  });
  it("asks which number to use when there are two", async () => {
    const [joined, ...rest] = countFirst([3, 5].map((count) => ({ kind: "set_meal_count", count }))); expect(rest).toEqual([]);
    expect(await groundActions("u1", [joined] as never, NO_RULES, groundPorts())).toMatchObject({ actions: [], clarifications: ["Every day of your plan has the same number of meals, so nothing changed. Which one do you want, 3 or 5?"] });
    expect(countFirst([{ kind: "set_meal_count", count: 3 }, { kind: "set_meal_times" }, { kind: "log_water" }, { kind: "set_meal_count", count: 5 }]).map((a) => a.kind)).toEqual(["set_meal_count", "log_water"]);
    const [tooMany] = countFirst([5, 8].map((count) => ({ kind: "set_meal_count", count })));
    expect(await groundActions("u1", [tooMany] as never, NO_RULES, groundPorts())).toMatchObject({ actions: [], clarifications: [expect.stringContaining("2 to 6 meals a day")] });
  });
  it("works from every page, not from the card of one meal on one day", () => {
    const kept = (scope: object) => actionsInScope([{ kind: "set_meal_count" as const }], scope as never).length;
    expect([kept({ kind: "global" }), kept({ kind: "page", page: "foods" }), kept({ kind: "component", slotId: "meal-2", date: DAY })]).toEqual([1, 1, 0]);
  });
});

describe("the words", () => {
  it.each(["I want 5 meals a day", "give me four meals per day", "can you do 3 bigger meals a day?", "six small meals every day please", "plan 5 meals for me each day", "2 meals daily", "I'd like more meals a day",
    "make it 5 meals from now on", "switch my plan to 5 meals", "5 meals everyday", "5 meals/day", "I want to eat 5 times a day", "I only eat twice a day", "3 meals and 2 snacks a day", "3 meals and a snack every day",
    "5 meals instead of 4", "Give me 3 meals a day, I train every day",
    "I think 5 meals a day is a good idea, do it", "Is there an option for 5 meals a day?", "I want 5 meals per day, no recipes with fish", "Give me 5 meals a day, show me the new times"])(
    "ask for another plan: %s", (text) => { expect(namesMealCount(text)).toBe(true); expect(misread({ intent: "suggest_options" }, text)).toBe(true); });
  it.each(["suggest 5 meals", "give me 3 meal ideas for today", "show me four recipes", "I drink 5 glasses of water a day", "what are 3 good meals? I train every day",
    "Suggest 3 meals that fit my daily macros", "Give me 2 meals that fit my daily calories", "Give me 3 meals, I train every day", "Suggest one meal I could eat every day", "Give me two meals I can cook each day this week",
    "Give me 5 meal ideas a day", "What are 4 good meals for a day at 2000 kcal?", "Give me 3 meals with my daily oats"])(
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
    const two = await turn("u-c4", [count(3), count(5)]); expect(two.actions).toEqual([]); expect(two.answer).toContain("Which one do you want, 3 or 5?"); expect(two.answer).not.toContain(said);
    const card = await turn("u-c3", [count(5)], { kind: "component", slotId: "meal-4", date: DAY });
    expect(card.actions).toEqual([]); expect(card.answer).not.toContain(said); expect(card.answer).toContain("from this meal card I can only change this meal on this day");
  } finally { vi.unstubAllEnvs(); }
});

it("is a claim when the words say it and no action comes with them", () => {
  for (const text of ["Set your plan to 5 meals a day. Your targets stay the same.", "Changed your plan to 3 meals.", "Changed your plan from 4 to 5 meals a day.", "Changed your plan from 4 meals to 5 meals.", "Set the plan to 5 meals a day.", "Set your daily plan to 5 meals.", "I've set 4 meals per day.", "Switched your plan to 5 meals a day.", "I have set it to five meals."]) expect(claimsAction(text), text).toBe(true);
  for (const text of ["You have 4 meals a day.", "Set aside an hour on Sunday to prep your meals.", "Do you want 5 meals a day?", "Your plan has one number for every day. Should I set 3 or 5 meals a day?", "Should I set 5 meals a day?", "If I set 5 meals a day, each one gets smaller.", "Set a goal of 3 meals a day.",
    "Set aside time for your meals each day.", "Set the oven to 200 and prep up to 4 meals at once."]) expect(claimsAction(text), text).toBe(false);
});
