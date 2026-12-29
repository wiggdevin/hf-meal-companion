import { describe, expect, it } from "vitest";
import { assertSupported, toGeminiSchema } from "@/lib/ai/json-schema";
import { initialChatState, nextChatState } from "@/lib/coach/chat-state";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { isReask, reaskMessage, reaskNextStep, REASK_SOMETHING_ELSE, REASK_TAIL } from "@/lib/coach/reask";
import {
  abortMessage, LIST_MARK_CAP_NOTICE, LIST_MARK_CAP_NOTICE_MIXED, LIST_MARK_CAP_NOTICE_REMOVE,
  listMarkCapNotice, planTurn, sanitiseReply, TURN_LIMITS, turnStepSchema, turnStepWireSchema,
} from "@/lib/coach/turn";
import { EMPTY_WIRE_STEP, turnStepWireSchemaFor } from "@/lib/coach/wire";
import { parseRulesStamp, pastBoundary, type RulesStamp } from "@/lib/foods/world/rules-stamp";

const state = (over: Partial<Parameters<typeof planTurn>[0]> = {}) => ({
  toolCallsUsed: 0, startedAt: 1_000, now: 1_000, limits: TURN_LIMITS, ...over,
});

describe("TURN_LIMITS and planTurn", () => {
  const move = [{ kind: "move_slot" as const, date: "2026-09-16", slot: "meal-3" as const, time: "19:30" }];
  const gd = { kind: "tool", calls: [{ name: "get_day", args: {} }] };
  it("keeps limits at 10 tool calls / 30 s and readable abort messages", () => {
    expect([TURN_LIMITS.maxToolCalls, TURN_LIMITS.wallClockMs]).toEqual([10, 30_000]);
    expect(abortMessage("max_tool_calls")).toContain("pin that one down");
    expect(abortMessage("wall_clock")).toContain("took too long");
    expect(abortMessage("anything else")).toMatch(/[a-z]/);
  });
  it("handles planTurn limits, aborts, trimming, and actions", () => {
    for (const [over, input, expected] of [
      [{}, gd, gd], [{ toolCallsUsed: TURN_LIMITS.maxToolCalls }, gd, { kind: "abort", reason: "max_tool_calls" }],
      [{ toolCallsUsed: TURN_LIMITS.maxToolCalls - 1 },
        { kind: "tool", calls: [{ name: "get_day", args: {} }, { name: "get_targets", args: {} }] },
        { kind: "abort", reason: "max_tool_calls" }],
      [{ now: 1_000 + TURN_LIMITS.wallClockMs }, { kind: "final", text: "hi" }, { kind: "abort", reason: "wall_clock" }],
      [{}, { kind: "tool", calls: [] }, { kind: "abort", reason: "empty_tool_step" }],
      [{}, { kind: "final", text: "  eat rice  ", suggestions: [{ name: "rice", grams: 150 }] },
        { kind: "final", text: "eat rice", suggestions: [{ name: "rice", grams: 150 }] }],
      [{}, { kind: "final", text: "  I moved dinner.  ", actions: move }, { kind: "final", text: "I moved dinner.", actions: move }],
      [{}, { kind: "abort", reason: "cannot answer" }, { kind: "abort", reason: "cannot answer" }],
    ] as const) expect(planTurn(state(over), input as never)).toEqual(expected);
  });

  it("handles listMarkCapNotice caps, kinds, removals, mixed, and non-drop wording", () => {
    const mk = (kind: string, name: string) => ({ kind, name });
    const eats = (n: string) => mk("add_to_eats", n), rm = (n: string) => mk("remove_from_eats", n);
    for (const [actions, expected] of [
      [[eats("a"), eats("b"), eats("c")], LIST_MARK_CAP_NOTICE], [[eats("a"), eats("b")], null],
      [[], null], [undefined, null], [[eats("a"), eats("b"), { kind: "log_meal" }], null],
      [[mk("add_to_avoid", "a"), mk("add_to_avoid", "b"), mk("add_to_avoid", "c")], LIST_MARK_CAP_NOTICE],
      [[rm("a"), rm("b"), mk("remove_from_avoid", "c")], LIST_MARK_CAP_NOTICE_REMOVE],
      [[eats("a"), rm("b"), eats("c")], LIST_MARK_CAP_NOTICE_MIXED],
    ] as const) expect(listMarkCapNotice(actions as never)).toBe(expected);
    expect(LIST_MARK_CAP_NOTICE_REMOVE).toContain("remove the rest");
    expect(LIST_MARK_CAP_NOTICE_REMOVE).not.toMatch(/\badd the rest\b/);
    expect(LIST_MARK_CAP_NOTICE_MIXED).not.toMatch(/\badd the rest\b|\bremove the rest\b/);
    expect(LIST_MARK_CAP_NOTICE).not.toMatch(/added the first|\bdropped\b/i);
  });
});

describe("sanitiseReply", () => {
  it("keeps the corrected final sentence after leaked formatting self-talk", () => {
    expect(sanitiseReply("Logged 170g steak and 150g eggs for meal-1.─────────────── wait no special "
      + "formatting extra chars: Logged 170g steak and 150g eggs for meal 1."))
      .toBe("Logged 170g steak and 150g eggs for meal 1.");
  });
  it.each(["How much steak and how many eggs?", 'I could not find "x" — what should I log it as?',
    "Rice is fine. No format change is needed.", "rice — 150 g"])(
    "keeps prose intact: %s", (reply) => expect(sanitiseReply(reply)).toBe(reply));
  it("drops internal tool names and keeps bare 'lookup'", () => {
    expect(sanitiseReply("Would you like me to build options using compose_meal for each slot?"))
      .toBe("Would you like me to build options for each slot?");
    for (const name of ["search_foods", "draft_log_entry", "suggest_options", "get_day"]) {
      expect(sanitiseReply(`I will call ${name} to check that.`)).not.toContain(name);
    }
    expect(sanitiseReply("Let me do a quick lookup on that.")).toBe("Let me do a quick lookup on that.");
    expect(sanitiseReply("I will do that using lookup.")).not.toContain("lookup");
  });
});

describe("turnStepSchema and wire form", () => {
  it("accepts three kinds, lowers flat wire schema, and refuses the union", () => {
    expect([{ kind: "final", text: "x" }, { kind: "tool", calls: [{ name: "get_day", args: {} }] },
      { kind: "abort", reason: "x" }, { kind: "write", text: "x" }]
      .map((v) => turnStepSchema.safeParse(v).success)).toEqual([true, true, true, false]);
    expect(() => assertSupported(turnStepWireSchema)).not.toThrow();
    const json = toGeminiSchema(turnStepWireSchema);
    expect(json).toMatchObject({ type: "object", required: ["kind"],
      properties: { kind: { type: "string", enum: ["tool", "final", "abort"] } } });
    expect(JSON.stringify(json)).not.toMatch(/oneOf|anyOf|\$ref|exclusiveMinimum|exclusiveMaximum|"const"/);
    expect(() => assertSupported(turnStepSchema)).toThrow(/oneOf/);
  });
  it("parses valid flat variants and rejects invalid ones", () => {
    for (const c of [
      { kind: "tool", calls: [{ name: "get_day", args: { date: "2026-09-11" } }] },
      { kind: "final", text: "eat rice", suggestions: [{ name: "rice", grams: 150, foodRefId: null }] },
      { kind: "abort", reason: "cannot answer" },
      { kind: "final", text: "I logged breakfast.", actions: [{ kind: "log_meal", date: "2026-09-16",
        slot: "meal-1", items: [{ name: "steak", grams: 170 }] }] },
    ]) expect(turnStepWireSchema.safeParse(c)).toEqual({ success: true, data: c });
    for (const bad of [{ kind: "final" }, { kind: "abort" }, { kind: "write", text: "x" },
      { kind: "final", text: "x", suggestions: [{ name: "rice", foodRefId: "not-a-uuid" }] },
      { kind: "final", text: "logged", actions: [{ kind: "set_slot_item", date: "2026-09-16",
        slot: "meal-1", name: "steak", grams: 0 }] },
    ]) expect(turnStepWireSchema.safeParse(bad).success).toBe(false);
    const miss = turnStepWireSchema.safeParse({ kind: "final", text: "logged",
      actions: [{ kind: "log_meal", date: "2026-09-16", slot: "meal-1", at: "9am", items: [{ name: "steak", grams: 170 }] }] });
    expect(!miss.success && miss.error.issues.length).toBe(1);
  });
});

describe("rules stamp ledger and parser", () => {
  const OLD: RulesStamp = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null };
  const action = { kind: "add_slot_item", actionId: "a1", date: "2026-12-13", slot: "meal-1", flagged: [],
    item: { name: "Salmon" } } as unknown as CoachAction;
  const answer = { threadId: "t1", suggestions: [], actions: [action], draft: null, deflected: false,
    toolsUsed: [], model: { provider: "gemini", modelId: "" },
    messages: [{ id: "m-assistant", role: "assistant", content: "Planned", seq: 2 }] } as CoachTurnResponse;
  const turn = (rules?: RulesStamp | null) => nextChatState(initialChatState("t1"),
    { type: "turn", response: { ...answer, ...(rules === undefined ? {} : { rules }) } });
  it("tracks stamps on own actions, matching card taps, missing stamps, and reset", () => {
    expect(turn(OLD).actions[0].rules).toEqual(OLD);
    const tap = (id: string) => nextChatState(turn(OLD), { type: "compose_action", messageId: id,
      action: { ...action, actionId: "tapped" } as CoachAction }).actions.at(-1)?.rules;
    expect([tap("m-assistant"), tap("m-older")]).toEqual([OLD, undefined]);
    expect(turn(null).actions[0]).not.toHaveProperty("rules");
    expect(turn().actions[0]).not.toHaveProperty("rules");
    expect(nextChatState(turn(OLD), { type: "reset" }).rulesByMessage).toBeUndefined();
  });
  it("parses valid stamps, checks boundary instant, and rejects damaged values", () => {
    for (const raw of [undefined, { ...OLD, rulesVersion: "4" }, { rulesVersion: 4, evidenceVersion: 9 },
      { ...OLD, ruleBoundaryAt: "soon" }]) expect(parseRulesStamp(raw)).toBeNull();
    const dated = { ...OLD, ruleBoundaryAt: "2026-12-14T00:00:00.000Z" };
    expect(parseRulesStamp(dated)).toEqual(dated);
    expect([pastBoundary(dated, Date.parse("2026-12-13T23:59:59.999Z")),
      pastBoundary(dated, Date.parse(dated.ruleBoundaryAt)), pastBoundary(OLD, Date.now())])
      .toEqual([false, true, false]);
  });
});

describe("reaskNextStep and reaskMessage", () => {
  const lists = (names: string[] = [], complete = true) => ({ names, complete });
  const open = (name: string, reason: string | null = null) => ({ name, reason, offerEats: true as const });
  it("filters, deduplicates, caps at two, and checks list completeness", () => {
    expect(reaskNextStep([open("watermelon")], lists()))
      .toEqual({ foods: ["watermelon"], options: ["Add watermelon to Eats", REASK_SOMETHING_ELSE] });
    expect(reaskNextStep([open("salmon", "unchecked_id")], lists())?.foods).toEqual(["salmon"]);
    expect(reaskNextStep([{ name: "pork chops", reason: "unchecked_id" }], lists())).toBeNull();
    expect(reaskNextStep([{ name: "ice cream", reason: "allergen:dairy" }], lists())).toBeNull();
    expect(reaskNextStep([{ name: "ice cream", reason: "allergen:dairy" }, open("spaghetti")], lists())?.foods)
      .toEqual(["spaghetti"]);
    expect(reaskNextStep([open("Ice  cream"), { name: "ice cream", reason: "allergen:dairy" }], lists())).toBeNull();
    for (const [f, list] of [["Watermelon", ["watermelon"]], ["watermelon", ["Watermelon, raw"]],
      ["strawberry", ["Strawberries, raw"]], ["pork loin", ["Pork, fresh, loin"]]] as const) {
      expect(reaskNextStep([open(f)], lists([...list]))).toBeNull();
    }
    expect(reaskNextStep([open("watermelon"), open("rice")], lists(["Watermelon, raw"]))?.foods).toEqual(["rice"]);
    expect(reaskNextStep([open("watermelon")], lists([], false))).toBeNull();
    expect(reaskNextStep([open("watermelon"), { name: "reply", reason: "reply_check_incomplete" }], lists())).toBeNull();
    expect(reaskNextStep([open("rice"), open("Rice"), open("a very long prepared dish name here"),
      open("chicken"), open("spaghetti")], lists())).toEqual({
      foods: ["rice", "chicken"], options: ["Add rice to Eats", "Add chicken to Eats", REASK_SOMETHING_ELSE] });
  });
  it("formats one, partial, plural, and empty Eats offers", () => {
    const one = reaskMessage([{ name: "watermelon", reason: null }], ["watermelon"]);
    expect(one).toBe("I couldn’t check watermelon against your food rules yet, so I left it out. "
      + `Add it to your Eats and it gets checked against your food rules. ${REASK_TAIL}`);
    expect(isReask(one)).toBe(true);
    const two = [{ name: "watermelon", reason: null }, { name: "rice", reason: null }];
    expect(reaskMessage(two, ["rice"])).toBe("I couldn’t check watermelon and rice against your food rules yet, "
      + `so I left them out. Add rice to your Eats and it gets checked against your food rules. ${REASK_TAIL}`);
    expect(reaskMessage(two, ["watermelon", "rice"]))
      .toContain("Add watermelon and rice to your Eats and they get checked");
    expect(reaskMessage([{ name: "watermelon", reason: null }]))
      .toBe(`I couldn’t check watermelon against your food rules yet, so I left it out. ${REASK_TAIL}`);
  });
});

describe("zero-gram UI mirrors never become food quantities", () => {
  const TODAY = "2026-11-15", FIN = "final_suggestions_invalid";
  const slotMeal = { kind: "set_slot_meal", from: TODAY, through: "2026-11-28", slot: "meal-1",
    weekdays: [1, 2, 3, 4, 5], title: "Oatmeal with blueberries",
    items: [{ name: "Oatmeal" }, { name: "Blueberries" }] };
  const z = (name = "Oatmeal", foodRefId: string | null = null) => ({ name, foodRefId, grams: 0 });
  const parse = (over: Record<string, unknown>) => turnStepWireSchemaFor(TODAY).safeParse({
    ...EMPTY_WIRE_STEP, kind: "final", text: "The weekday meal is ready.", ...over,
  });
  it("discards redundant zero mirrors, accepts flat provider placeholders, and preserves positive amounts", () => {
    const clean = parse({ actions: [slotMeal], suggestions: [z(), z("Blueberries")] });
    expect(clean.success && clean.data.kind === "final" && clean.data.actions).toMatchObject([slotMeal]);
    expect(clean.success && clean.data.kind === "final" && (clean.data.suggestions ?? [])).toEqual([]);
    const flat = parse({ actions: [{ ...slotMeal, items: [{ name: "Oatmeal", grams: 0 }],
      item: { name: "Oatmeal", grams: 0 }, name: "Oatmeal", grams: 0, entryId: "",
      numericArgs: [], stringArgs: [] }], suggestions: [{ name: "OATMEAL ", grams: 0 }] });
    expect(flat.success && flat.data.kind === "final" && flat.data.actions).toMatchObject([{ items: [{ name: "Oatmeal" }] }]);
    expect(flat.success && flat.data.kind === "final"
      && (flat.data.actions?.[0] as { items?: { grams?: number }[] }).items?.[0]).not.toHaveProperty("grams");
    expect(flat.success && flat.data.kind === "final" && flat.data.suggestions).toBeUndefined();
    const pos = parse({ actions: [slotMeal], suggestions: [{ name: "Oatmeal", grams: 175 }] });
    expect(pos.success && pos.data.kind === "final" && pos.data.suggestions?.[0].grams).toBe(175);
  });
  it("takes a log whose serving the model could not judge, also when the suggestion repeats it", () => {
    const log = parse({ actions: [{ kind: "log_meal", date: TODAY, slot: "meal-1", title: "Oatmeal", items: [{ name: "Oatmeal", grams: 0 }] }], suggestions: [z()] });
    expect(log.success && log.data.kind === "final" && log.data.actions).toEqual([
      { kind: "log_meal", date: TODAY, slot: "meal-1", title: "Oatmeal", items: [{ name: "Oatmeal" }] }]);
  });
  it("rejects invalid zero-mirror/quantity/identity inputs with exact issue codes", () => {
    const cases = [
      [{ suggestions: [z()] }, "p", FIN], [{ actions: [slotMeal], suggestions: [z("Rice")] }, "p", FIN],
      [{ actions: [slotMeal], suggestions: [z("Oatmeal", "")] }, "p", FIN],
      [{ actions: [slotMeal], suggestions: [z("Oatmeal, cooked")] }, "p", FIN],
      [{ actions: [{ kind: "log_meal", date: TODAY, at: "08:00", slot: "meal-1",
        items: [{ name: "Oatmeal", grams: 100 }] }], suggestions: [z()] }, "p", FIN],
      [{ actions: [slotMeal], suggestions: [z("Oatmeal", "3f1b1a2c-0000-4000-8000-000000000001")] }, "p", FIN],
      [{ actions: [{ ...slotMeal, items: [{ name: "Rice milk" }] }], suggestions: [z("Rice")] }, "p", FIN],
      [{ actions: [{ ...slotMeal, slot: "invalid" }], suggestions: [z()] }, "c", "invalid_value"],
      [{ actions: [{ ...slotMeal, items: [] }], suggestions: [z()] }, "p", "action_0_set_slot_meal_unsupported"],
      [{ actions: [{ kind: "add_to_eats", name: "Oatmeal" }], suggestions: [z()] }, "p", FIN],
      [{ actions: [slotMeal], suggestions: [z(), z("Rice")] }, "p", FIN],
      [{ actions: [slotMeal], suggestions: [{ name: "Oatmeal", grams: -1 }] }, "c", "too_small"],
      [{ actions: [slotMeal], suggestions: [{ name: "Oatmeal", grams: 2001 }] }, "c", "too_big"],
    ] as const;
    for (const [input, field, expected] of cases) {
      const result = parse(input as unknown as Record<string, unknown>);
      expect(result.success, JSON.stringify(input)).toBe(false);
      if (!result.success) {
        const issue = result.error.issues[0] as { code: string; params?: { reason?: string } };
        expect(field === "c" ? issue.code : issue.params?.reason).toBe(expected);
      }
    }
  });
});
