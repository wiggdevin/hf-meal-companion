import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";

const { systemOneMock } = vi.hoisted(() => ({ systemOneMock: vi.fn() }));
vi.mock("@/lib/ai/typesafe", () => ({
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  noul: (instructions: string, criteria?: Record<string, string>) => ({ type: "noul", instructions, ...(criteria ? { criteria } : {}) }),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    systemOneMock(p.state, p.questions, { ...o, purpose: p.purpose }),
}));
import { actionSpecFor, coachActionWireSchema } from "@/lib/coach/actions";
import { classifyIntent, extractNumbers, isFastPathEligible, type ClassifiedIntentResult } from "@/lib/coach/intent";
import { addLocalDays, foodArgs, statedDay } from "@/lib/coach/intent-args";
import { claimsChart, verifyReply } from "@/lib/coach/verify";
import { fastPathAction } from "@/lib/server/coach-turn/fast-path-copy";
import { foodMentions } from "@/lib/server/coach-turn/intent";

const TODAY = "2026-09-19";
const raw = { direction: { choice: "later" as const, confidence: 0.98 }, scope: { choice: "remaining" as const, confidence: 0.96 } };
const cls = (intent: "log_water" | "log_weight" | "shift_schedule", message: string) => {
  const read = actionSpecFor(intent)!.intent!.extract({ numbers: extractNumbers(message), raw, message });
  return { intent, confidence: 0.97, args: read.args, argConfidence: read.argConfidence, raw } as unknown as ClassifiedIntentResult;
};
const shiftAction: CoachAction = { kind: "shift_schedule", actionId: "action-1", flagged: [],
  date: TODAY, minutes: 30, scope: "remaining" };
const ans = (p: number) => ({ claims_unlisted_action: { type: "noul", noul: p } });
const verify = (reply: string, actions: CoachAction[] = [], toolResults: (string | { name: string; ok: boolean })[] = []) =>
  verifyReply({ reply, actions, toolResults } as Parameters<typeof verifyReply>[0], { userId: "u1" });

describe("W028 fast path & coach reply verification", () => {
  beforeEach(() => { vi.stubEnv("TYPESAFE_API_KEY", "test-key"); systemOneMock.mockReset(); });
  afterEach(() => vi.unstubAllEnvs());

  it("parses compound amounts, stated days, food phrases, and Sunday vs zero padding", () => {
    for (const [m, exp] of [
      ["log 1 1/2 cups of water", [{ value: 1.5, unit: "cup", raw: "1 1/2 cups" }]],
      ["log 1/2 cup of water", [{ value: 0.5, unit: "cup", raw: "1/2 cup" }]],
      ["drink half a cup", [{ value: 0.5, unit: "cup", raw: "half a cup" }]],
      ["a cup and a half of water", [{ value: 1.5, unit: "cup", raw: "a cup and a half" }]],
      ["2 and a half cups", [{ value: 2.5, unit: "cup", raw: "2 and a half cups" }]],
      ["push my meals back an hour and a half", [{ value: 1.5, unit: "hour", raw: "an hour and a half" }]],
      ["move meals 1 hour 30 minutes later", [{ value: 90, unit: "min", raw: "1 hour 30 minutes" }]],
      ["move meals an hour and 15 min later", [{ value: 75, unit: "min", raw: "an hour and 15 min" }]],
      ["half an hour later", [{ value: 30, unit: "min", raw: "half an hour" }]],
      ["drink 250 ml then 2 cups", [{ value: 250, unit: "ml", raw: "250 ml" }, { value: 2, unit: "cup", raw: "2 cups" }]],
    ] as const) expect(extractNumbers(m)).toEqual(exp);
    for (const [m, exp] of [
      ["I drank 3 cups of water", "today"], ["I drank 3 cups of water today", "today"],
      ["I drank 3 cups of water yesterday", { offset: -1 }], ["3 cups last night", { offset: -1 }],
      ["move my meals 30 minutes later tomorrow", { offset: 1 }], ["I weighed 128 lb on Friday", "other"],
      ["I weighed 128 lb 3 days ago", "other"], ["log 2 cups on 2026-09-01", "other"],
      ["log 2 cups on Sept 3", "other"], ["2 cups yesterday and 1 today", "other"], ["log 1/2 cup of water", "today"],
    ] as const) expect(statedDay(m)).toEqual(exp);
    const shift = cls("shift_schedule", "push my meals back an hour and a half");
    const yWater = cls("log_water", "I drank 3 cups of water yesterday");
    expect([isFastPathEligible(shift), isFastPathEligible(yWater)]).toEqual([true, true]);
    expect(fastPathAction(shift, TODAY)).toMatchObject({ minutes: 90, date: TODAY });
    expect(fastPathAction(cls("shift_schedule", "move meals 1 hour 30 minutes later"), TODAY)).toMatchObject({ minutes: 90 });
    expect(fastPathAction(cls("log_water", "log 1 1/2 cups of water"), TODAY)).toEqual({ kind: "log_water", ml: 360, date: TODAY });
    expect([addLocalDays("2026-10-01", -1), addLocalDays("2026-12-31", 1)]).toEqual(["2026-09-30", "2027-01-01"]);
    expect(fastPathAction(yWater, TODAY)).toEqual({ kind: "log_water", ml: 720, date: "2026-09-18" });
    expect(fastPathAction(cls("log_weight", "I weighed 58 kg yesterday"), TODAY))
      .toEqual({ kind: "log_weight", kg: 58, date: "2026-09-18" });
    expect(fastPathAction(cls("shift_schedule", "move my meals 30 minutes later tomorrow"), TODAY))
      .toMatchObject({ date: "2026-09-20", minutes: 30 });
    expect(fastPathAction(cls("log_water", "log 2 cups of water"), TODAY)).toEqual({ kind: "log_water", ml: 480, date: TODAY });
    expect(fastPathAction(cls("shift_schedule", "move my meals 30 minutes later"), TODAY)).toMatchObject({ date: TODAY });
    for (const [intent, m] of [
      ["log_water", "I drank 3 cups of water on Monday"], ["log_water", "I'll drink 3 cups of water tomorrow"],
      ["log_weight", "I weighed 128 lb 2 days ago"], ["shift_schedule", "move yesterday's meals 30 minutes later"],
      ["shift_schedule", "move my meals 30 minutes later on Saturday"],
    ] as const) {
      const r = cls(intent, m); expect([r.args.missing?.includes("date"), isFastPathEligible(r)]).toEqual([true, false]);
    }
    expect([foodMentions("add peanuts to my avoid list, and take pork off my eats list"),
      foodMentions("add peanuts and shellfish to my avoid list"), foodMentions("add salmon back to my eats")])
      .toEqual([["peanuts", "pork"], ["peanuts and shellfish"], ["salmon"]]);
    for (const n of [["peanuts and shellfish"], ["eggs, milk"], ["beans & rice"], ["peanuts", "pork"]]) {
      expect(foodArgs(n)).toEqual({ missing: ["name"] });
    }
    expect(foodArgs(["peanuts"])).toEqual({ name: "peanuts" });
    const parse = (numericArgs: number[], stringArgs: string[] = []) =>
      coachActionWireSchema.safeParse({ kind: "update_profile", numericArgs, stringArgs });
    const pad = parse([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ["", "", "maintain"]);
    expect([pad, pad.data]).toEqual([expect.objectContaining({ success: true, data: { kind: "update_profile", goal: "maintain" } }),
      expect.not.objectContaining({ trainingWeekdays: expect.anything() })]);
    expect(parse([0, 0, 0, 0, 0], ["", "", "maintain"]))
      .toMatchObject({ success: true, data: { kind: "update_profile", goal: "maintain", trainingWeekdays: [0] } });
    expect(parse([0, 0, 0, 0, 1, 3, 5, 0, 0, 0]))
      .toMatchObject({ success: true, data: { kind: "update_profile", trainingWeekdays: [1, 3, 5] } });
    expect([parse([0, 0, 0, 0, 0, 3]).data, parse([0, 0, 0, 0, 0]).data]).toEqual([
      { kind: "update_profile", trainingWeekdays: [0, 3] }, { kind: "update_profile", trainingWeekdays: [0] }]);
  });

  it.each([
    ["log_water", "I drank 3 cups of water yesterday", { ml: 720, dayOffset: -1 }],
    ["log_weight", "I weighed 58 kg yesterday", { kg: 58, dayOffset: -1 }],
    ["shift_schedule", "move my meals 30 minutes later tomorrow", { minutes: 30, dayOffset: 1 }],
    ["shift_schedule", "push my meals back an hour and a half", { minutes: 90 }],
    ["log_water", "log 1 1/2 cups of water", { ml: 360 }],
  ] as const)("classifies %s: %s", async (intent, msg, args) => {
    systemOneMock.mockResolvedValue({ intent: { choice: intent, confidence: 0.97 }, ...raw,
      suggest_kind: { choice: "meal", confidence: 0.9 }, suggest_count: { choice: "3", confidence: 0.9 },
      suggest_slot: { choice: "none", confidence: 0.99 }, fit_remaining: { noul: 0.1 },
      mentions_specific_foods: { noul: 0.1 }, mentions_size: { noul: 0.1 } });
    const res = await classifyIntent(msg, { now: "2026-09-19T10:00:00-06:00", userId: "u1" });
    expect(res).toMatchObject({ intent, args });
    expect(isFastPathEligible(res!)).toBe(true);
  });

  it("verifies write claims deterministically, via Jev, on fallback, and for missing charts", async () => {
    vi.stubEnv("JEV_HEALTH_GATE", "1");
    expect([await verify("Logged your lunch — 620 kcal."), systemOneMock.mock.calls.length])
      .toEqual([{ flagged: true, p: null }, 0]);
    vi.stubEnv("JEV_HEALTH_GATE", ""); systemOneMock.mockResolvedValue(null);
    expect([await verify("Logged your lunch — 620 kcal."), await verify("You have 640 kcal left today.")])
      .toEqual([{ flagged: true, p: null }, { flagged: false, p: null }]);
    systemOneMock.mockReset();
    systemOneMock.mockResolvedValueOnce(ans(0.94)).mockResolvedValueOnce(ans(0.9))
      .mockResolvedValueOnce(ans(0.03)).mockResolvedValueOnce(ans(0.04));
    expect(await verify("Logged your lunch — 620 kcal.")).toEqual({ flagged: true, p: 0.94 });
    expect(systemOneMock.mock.calls[0]).toEqual([
      { reply: "Logged your lunch — 620 kcal.", actions: [], tools_ran: { access: "read_only", names: [] } },
      expect.objectContaining({ claims_unlisted_action: expect.objectContaining({ criteria: {
        true: expect.stringContaining("no listed action"), false: expect.stringContaining("covered by a listed action"),
      } }) }), { purpose: "coach-verify", userId: "u1" }]);
    expect(await verify("Logged your lunch", [], ["compose_meal"])).toEqual({ flagged: true, p: 0.9 });
    expect(systemOneMock.mock.calls[1][0]).toEqual({ reply: "Logged your lunch", actions: [],
      tools_ran: { access: "read_only", names: ["compose_meal"] } });
    expect(systemOneMock.mock.calls[1][1].claims_unlisted_action.instructions)
      .toContain("`tools_ran` is read-only and never covers a write claim");
    expect(await verify("You have 640 kcal left today.")).toEqual({ flagged: false, p: 0.03 });
    expect(await verify("Moved your remaining meals 30 minutes later.", [shiftAction], [{ name: "get_plan", ok: true }]))
      .toEqual({ flagged: false, p: 0.04 });
    expect(systemOneMock.mock.calls[3][0]).toMatchObject({
      actions: [{ kind: "shift_schedule", summary: "[action: shift_schedule 2026-09-19 30 min remaining]" }],
      tools_ran: { access: "read_only", names: ["get_plan"] } });
    expect([claimsChart("Here's the breakdown below.", 0), claimsChart("See the chart below for your week.", 0),
      claimsChart("Here's the breakdown below.", 1), claimsChart("Here's your breakdown: protein 120 g, carbs 180 g.", 0),
      claimsChart("In the breakdown you had 1,800 kcal.", 0), claimsChart("You ate 1,800 kcal today.", 0)])
      .toEqual([true, true, false, false, false, false]);
  });
});
