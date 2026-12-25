/** "From now on dinner is at 7": what the server reads, what it hands to the phone, and which words go to the model for it. */
import { describe, expect, it, vi } from "vitest";
import { coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { setMealTimes } from "@/lib/coach/actions/set-meal-times";
import { shiftsMeals } from "@/lib/coach/intent";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAY = "2027-03-08", NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const read = (...stringArgs: string[]) => coachActionWireSchemaFor(DAY).safeParse({ kind: "set_meal_times", stringArgs });
const times = (...list: [string, string | null][]) => ({ kind: "set_meal_times", times: list.map(([slot, time]) => ({ slot, time })) });
const card = (...list: [string, string | null][]) => ({ ...times(...list), actionId: "g1", flagged: [] }) as unknown as Parameters<typeof setMealTimes.card.title>[0];

describe("on the server", () => {
  it("reads one time for each meal, and no other day comes along", () => {
    expect(read("meal-2 13:00").data).toEqual(times(["meal-2", "13:00"]));
    expect(read("meal-1 8:30", "Meal-4 at 19:00", "meal-3 auto", "").data).toEqual(times(["meal-1", "08:30"], ["meal-4", "19:00"], ["meal-3", null]));
    expect(read("Meal 1 8 am", "meal-2 12:15 AM", "meal-3: 12 pm", "meal-4 7:30 P.M.").data).toEqual(times(["meal-1", "08:00"], ["meal-2", "00:15"], ["meal-3", "12:00"], ["meal-4", "19:30"]));
  });
  it("uses none when it cannot read one of them, so the model is asked again", () => {
    for (const list of [[], ["lunch 13:00"], ["meal-7 13:00"], ["meal-2 13:00 pm"], ["meal-2 0:30 am"], ["meal-2 1"], ["meal-2 25:00"], ["meal-2 12:75"], ["meal-2"], ["meal-1 08:00", "meal-2 noon"], ["meal-2 13:00", "meal-2 14:00"]]) {
      expect(read(...list).success, list.join()).toBe(false);
    }
  });
  it("hands it to the phone, and says it on the card and in the history", async () => {
    const { actions, clarifications } = await groundActions("u1", [times(["meal-4", "19:00"])] as never, NO_RULES, groundPorts());
    expect(clarifications).toEqual([]); expect(actions).toEqual([{ ...times(["meal-4", "19:00"]), actionId: "g1", flagged: [] }]);
    expect(setMealTimes.replay.safeParse(actions[0]).success).toBe(true);
    const one = card(["meal-4", "19:00"]), two = card(["meal-1", null], ["meal-4", "19:00"]);
    expect([setMealTimes.card.title(one), setMealTimes.card.pending!(one), setMealTimes.card.lines!(one)]).toEqual(["Set meal 4 to 19:00, every day", "Setting meal 4 to 19:00, every day", []]);
    expect([setMealTimes.card.title(two), setMealTimes.card.lines!(two)]).toEqual(["Set 2 meal times, every day",
      [{ name: "meal 1 back to the app's own time", grams: null }, { name: "meal 4 to 19:00", grams: null }]]);
    expect(setMealTimes.history(two)).toBe(" meal-1 auto, meal-4 19:00 every day");
    expect(buildSystemPrompt({ today: DAY, constraints: NO_RULES })).toContain("set_meal_times { stringArgs: [...times] } — the usual time of a meal, every day from now on");
  });
  it("is for Today and Settings, not for the card of one meal on one day", () => {
    const kept = (scope: object) => actionsInScope([{ kind: "set_meal_times" as const }], scope as never).length;
    expect([kept({ kind: "global" }), kept({ kind: "page", page: "today" }), kept({ kind: "page", page: "settings" }), kept({ kind: "page", page: "foods" }),
      kept({ kind: "component", slotId: "meal-2", date: DAY })]).toEqual([1, 1, 1, 0, 0]);
  });
});

describe("words for every day", () => {
  it.each([
    "move all my meals 30 minutes later from now on", "push dinner back an hour every day", "shift my schedule 30 minutes later on weekdays", "move lunch an hour later every Friday",
    "always push breakfast back 30 minutes", "move my meals 30 minutes earlier for good", "from tomorrow on, move dinner an hour later",
  ])("go to the model, not to a shift of this day: %s", (text) => { expect(shiftsMeals(text)).toBe(false); });
  it.each(["push everything back 30 minutes", "move my daily schedule 30 minutes later", "push dinner back an hour today", "shift every meal 30 minutes later"])
    ("stay a shift of this day: %s", (text) => { expect(shiftsMeals(text)).toBe(true); });
});

it("hands the times over in a turn, and says so when they cannot be set from here", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const said = "Seven it is, from here on. Anything else?";
  const turn = async (user: string, scope?: object) => {
    const request = { threadId: null, messageId: crypto.randomUUID(), text: "from now on I have dinner at 7", now: `${DAY}T18:00:00.000Z`, tz: "UTC", ...(scope ? { scope } : {}) };
    const out = await runFakeTurn(makeFakeDb({}).client, user, request as never, {
      generate: vi.fn().mockResolvedValue({ kind: "final", text: said, actions: [{ kind: "set_meal_times", stringArgs: ["meal-4 19:00"] }] }) as never,
      ports: { ...emptyCoachPorts, ...groundPorts(), dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0,
    }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
    return { actions: out.actions, answer: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  try {
    const open = await turn("u-t1"); expect(open.actions).toMatchObject([times(["meal-4", "19:00"])]); expect(open.answer).toContain(said);
    const foods = await turn("u-t2", { kind: "page", page: "foods" }); expect(foods.actions).toEqual([]); expect(foods.answer).not.toContain(said);
    expect(foods.answer).toContain("I did not do that: it cannot be done from the Foods page. Ask on Today or Settings or the main coach.");
  } finally { vi.unstubAllEnvs(); }
});
