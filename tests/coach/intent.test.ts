import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { systemOneMock } = vi.hoisted(() => ({ systemOneMock: vi.fn() }));
vi.mock("@/lib/ai/typesafe", () => ({
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  noul: (instructions: string, criteria?: Record<string, string>) => ({ type: "noul", instructions, ...(criteria ? { criteria } : {}) }),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    systemOneMock(p.state, p.questions, { ...o, purpose: p.purpose }),
}));
import { isNutritionTrendCommand } from "@/lib/coach/chart-grammar";
import { chartSpanDays, classifyIntent, extractNumbers, hintLine, isFastPathEligible, minArgumentConfidence, shiftsMeals } from "@/lib/coach/intent";

const ch = (choice: string, confidence: number) => ({ type: "choice", choice, probabilities: { [choice]: confidence }, confidence });
const nl = (noul: number) => ({ type: "noul", noul });
const ans = (intent: string, confidence = 0.96, over: Record<string, unknown> = {}) => ({
  intent: ch(intent, confidence), direction: ch("later", 0.98), scope: ch("remaining", 0.94),
  suggest_kind: ch("meal", 0.9), suggest_count: ch("3", 0.9), suggest_slot: ch("none", 0.99),
  fit_remaining: nl(0.1), mentions_specific_foods: nl(0.1), mentions_size: nl(0.1),
  time_amount_stated: nl(0.99), water_amount_stated: nl(0.99), weight_stated: nl(0.99), ...over });
const ctx = { now: "2026-09-19T10:00:00-06:00", userId: "u1" };
const cls = async (msg: string, intent: string, conf = 0.96, over: Record<string, unknown> = {}, extra: object = {}) => {
  systemOneMock.mockResolvedValue(ans(intent, conf, over));
  return classifyIntent(msg, { ...ctx, ...extra });
};

describe("intent pre-pass", () => {
  beforeEach(() => { vi.stubEnv("TYPESAFE_API_KEY", "test-key"); systemOneMock.mockReset(); });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects multi-clause command and handles unavailable SystemOne", async () => {
    systemOneMock.mockResolvedValue(ans("shift_schedule"));
    expect(await classifyIntent("I woke up late, can you move all my meals by 30 minutes?", ctx)).toBeNull();
    expect(systemOneMock).not.toHaveBeenCalled();
    systemOneMock.mockResolvedValue(null);
    await expect(classifyIntent("move my meals by 30 minutes", ctx)).resolves.toBeNull();
  });

  it("classifies schedule shifts, confidence gates, written hour, and missing amount", async () => {
    const r = (await cls("move all my meals by 30 minutes", "shift_schedule"))!;
    expect(r).toMatchObject({ intent: "shift_schedule", confidence: 0.96,
      args: { minutes: 30, direction: "later", scope: "remaining" }, argConfidence: { minutes: 1, direction: 0.98, scope: 0.94 } });
    expect(minArgumentConfidence(r)).toBe(0.94); expect(isFastPathEligible(r)).toBe(true);
    expect(systemOneMock).toHaveBeenCalledOnce();
    expect(systemOneMock.mock.calls[0][0]).not.toHaveProperty("userId");
    expect(systemOneMock.mock.calls[0][2]).toEqual({ purpose: "coach-intent", userId: "u1", deadlineMs: 3_000 });

    expect((await cls("push everything back an hour", "shift_schedule", 0.97, { scope: ch("all", 0.97) }))?.args)
      .toEqual({ minutes: 60, direction: "later", scope: "all" });
    const miss = (await cls("move my meals later", "shift_schedule", 0.98, { time_amount_stated: nl(0.05) }))!;
    expect(miss.args).toEqual({ direction: "later", scope: "remaining", missing: ["minutes"] });
    expect(isFastPathEligible(miss)).toBe(false);
    const low = (await cls("move my meals later by 30 minutes", "shift_schedule", 0.6))!;
    expect(isFastPathEligible(low)).toBe(false);
    expect(hintLine(low)).toContain("Likely intent: shift_schedule (0.60)"); expect(hintLine(low)).toContain("minutes=30");
    expect(isFastPathEligible((await cls("move my meals later by 30 minutes", "shift_schedule", 0.94))!)).toBe(false);
    const lowArg = (await cls("move my meals later by 30 minutes", "shift_schedule", 0.96, { scope: ch("remaining", 0.85) }))!;
    expect(lowArg.argConfidence).toMatchObject({ minutes: 1, direction: 0.98, scope: 0.85 });
    expect(isFastPathEligible(lowArg)).toBe(false);
    for (const [text, moves] of [["push my workout back 30 minutes", false], ["push everything back 30 minutes", true]] as const) expect(isFastPathEligible(r, text), text).toBe(moves);
  });

  it.each([
    "push everything back 30 minutes", "move all my meals by 30 minutes", "Push back lunch by an hour", "shift my schedule 30 minutes later", "delay dinner half an hour", "can you move the rest of my day back an hour?", "push it back 30 min",
    "bring my snack forward 20 minutes", "I'm running late, push 30 minutes", "running 30 minutes late today", "my gym session ran long, push everything back 45 minutes", "my ride is late, push my meals back 30 minutes", "my run is 30 minutes later, move my meals too",
    "push everything after my workout back an hour", "move today’s meals up 30 minutes", "push my post-workout meal back an hour", "shift the whole day by 30 minutes", "moving breakfast an hour later", "everything 30 minutes later please", "push my day back an hour",
    "move it later by 30 minutes", "the gym ran over, lunch 30 minutes later", "my shift ran over, push everything back 30 minutes", "lunch is too early, move it an hour later", "push it all back an hour", "30 minutes later please",
    "Can you please push it back 30 minutes?", "I woke up late, push it back an hour", "I'm late, move it an hour","shifting my meals an hour later",
  ])("moves the meals for: %s", (text) => { expect(shiftsMeals(text)).toBe(true); });
  it.each([
    "push my workout back 30 minutes", "move the gym an hour later", "move leg day back 30 minutes", "push my cardio back an hour", "move yoga an hour later", "push my swim back 30 minutes", "push my exercise back an hour",
    "push my workout 30 minutes later so I can eat first", "move my run an hour later, after lunch", "move my run an hour later after lunch", "push back training by an hour", "my workout is 30 minutes later today", "shift my training schedule 30 minutes",
    "push my bedtime back 30 minutes", "Can you delay the pilates class by an hour? I want lunch first", "push my workout until dinner",
    "push back pilates by an hour", "the gym is 30 minutes later today", "my session starts 30 minutes later", "cardio 30 minutes later please",
    "I can't make the gym at 5, push it back 30 minutes", "my run is too early, move it an hour later", "reschedule my pilates 30 minutes later", "start my hike 30 minutes later", "I'll train an hour later today", "do push day an hour later", "move my lunch run back 30 minutes",
    "my call is too early, move it an hour later", "my run is at lunch, move it an hour later",
  ])("does not move the meals for: %s", (text) => { expect(shiftsMeals(text)).toBe(false); });

  it("handles suggestions, slots, named foods, and recipe search", async () => {
    const gen = (await cls("make me 5 suggestions from my eats list", "suggest_options", 0.97,
      { suggest_count: ch("5", 0.99), mentions_specific_foods: nl(0.03), mentions_size: nl(0.04) }))!;
    expect(gen.args).toEqual({ kind: "meal", count: 5, fitRemaining: false }); expect(isFastPathEligible(gen)).toBe(true);
    const slotted = (await cls("suggest three options for meal 2", "suggest_options", 0.97,
      { suggest_slot: ch("meal-2", 0.99), mentions_specific_foods: nl(0.02), mentions_size: nl(0.02) }))!;
    expect(slotted.args).toEqual({ kind: "meal", count: 3, fitRemaining: false, slot: "meal-2" });
    expect(isFastPathEligible(slotted)).toBe(true);
    expect((await cls("make me three suggestions from my Eats list", "suggest_options", 0.97, { suggest_slot: ch("meal-2", 0.99) }))?.args)
      .toEqual({ kind: "meal", count: 3, fitRemaining: false });
    expect(isFastPathEligible((await cls("a chicken wrap that fits my macros", "suggest_options", 0.97,
      { mentions_specific_foods: nl(0.99), mentions_size: nl(0.02), fit_remaining: nl(0.98) }))!)).toBe(false);
    const rec = (await cls("find a chicken stew recipe", "suggest_options", 0.97,
      { suggest_kind: { type: "choice", choice: "recipe", confidence: 0.98 }, mentions_specific_foods: nl(0.99), mentions_size: nl(0.01) }))!;
    expect(rec.args).toMatchObject({ kind: "recipe" }); expect(isFastPathEligible(rec, "find a chicken stew recipe")).toBe(true);
    expect(isFastPathEligible((await cls("suggest three meal options", "suggest_options", 0.91))!)).toBe(true);
    const amb = (await cls("suggest three meal options", "suggest_options", 0.91, { mentions_specific_foods: nl(0.15) }))!;
    expect(amb.argConfidence).toMatchObject({ mentionsSpecificFoods: 0.85 }); expect(isFastPathEligible(amb)).toBe(false);
  });

  it.each(["meal-4", "meal-5", "meal-6"] as const)("accepts named slot %s", async (slot) => {
    systemOneMock.mockReset();
    const r = (await cls(`suggest options for ${slot}`, "suggest_options", 0.97, { suggest_slot: ch(slot, 0.99) }))!;
    expect(systemOneMock.mock.calls[0][1].suggest_slot.criteria).toHaveProperty(slot);
    expect(r.args).toMatchObject({ kind: "meal", slot }); expect(isFastPathEligible(r)).toBe(true);
  });

  it.each([
    "set two slices of toast, bacon and eggs as my breakfast for the next month",
    "change next Tuesday's lunch to grilled chicken and rice",
    "set my breakfast to oatmeal with blueberries every weekday for the next two weeks",
  ])("routes plan_meal without fast path: %s", async (msg) => {
    const r = (await cls(msg, "plan_meal", 0.99))!;
    expect(r).toMatchObject({ intent: "plan_meal", args: {} }); expect(isFastPathEligible(r, msg)).toBe(false);
    expect(hintLine(r)).toContain("Likely intent: plan_meal (0.99)");
    expect(systemOneMock.mock.calls.at(-1)?.[1].intent.criteria.plan_meal).toMatch(/set|planned/i);
  });

  it.each([
    ["shift_schedule", "move my meals by 30 minutes", "time_amount_stated", { minutes: 30 }],
    ["log_water", "log 2 cups of water", "water_amount_stated", { ml: 480 }],
    ["log_weight", "I weigh 128 lb", "weight_stated", { kg: 58.06 }],
  ] as const)("trusts code-extracted amount for %s even when noul is low", async (intent, msg, key, expected) => {
    const r = (await cls(msg, intent, 0.97, { [key]: nl(0.02) }))!;
    expect(r.args).toMatchObject(expected); expect(isFastPathEligible(r)).toBe(true);
  });

  it("handles water/weight/avoid winners and multi-number disambiguation", async () => {
    const av = (await cls("add watermelon to my avoid list", "add_to_avoid", 0.96, {}, { foodsMentioned: ["watermelon"] }))!;
    expect(av.args).toEqual({ name: "watermelon" }); expect(isFastPathEligible(av)).toBe(true);
    const w = (await cls("log 2 cups of water", "log_water", 0.97))!;
    expect(w.args).toEqual({ ml: 480 }); expect(w.argConfidence.ml).toBe(1); expect(isFastPathEligible(w)).toBe(true);
    expect((await cls("I weigh 128 lb today", "log_weight"))?.args).toEqual({ kg: 58.06 });
    for (const [conf, ok, missing] of [[0.7, false, ["ml"]], [0.95, true, undefined]] as const) {
      systemOneMock.mockReset();
      const r = (await cls("In 30 min, log 2 cups of water", "log_water", 0.97, {
        which_number: { type: "choice", choice: "2 cups", probabilities: { "2 cups": conf, "30 min": 0.01, none: 0.01 }, confidence: conf },
      }))!;
      expect(r.args).toMatchObject({ ml: 480 }); expect(r.args.missing).toEqual(missing);
      expect(r.argConfidence.ml).toBe(conf); expect(isFastPathEligible(r)).toBe(ok);
      expect(systemOneMock.mock.calls[0][1].which_number.criteria).toEqual({
        "30 min": "The amount written as '30 min'.", "2 cups": "The amount written as '2 cups'.",
        none: "None of these numbers supplies the winning intent's amount." });
    }
  });

  it.each([
    ["show my weight trend", { chart: "weight_trend" }, true],
    ["how am I doing this week", { chart: "kcal_week" }, true],
    ["show my macros", { chart: "macros_today" }, true],
    ["show my calories this week", { chart: "kcal_week" }, true],
    ["how has my protein been this month", { chart: "macros_trend", days: 30, focus: "protein" }, true],
    ["show my macros over the last 2 weeks", { chart: "macros_trend", days: 14 }, true],
    ["chart my carbs for the past fortnight", { chart: "macros_trend", days: 14, focus: "carbs" }, true],
    ["how has my protein been", { chart: "macros_trend", days: 14, focus: "protein" }, true],
    ["my fat intake over the last ninety days", { chart: "macros_trend", days: 90, focus: "fat" }, true],
    ["calories last 7 days", { chart: "kcal_week", days: 7 }, true],
    ["show my calories for the past seven days", { chart: "kcal_week", days: 7 }, true],
    ["my calories lately", { chart: "kcal_week", days: 14 }, true],
    ["protein trend", { chart: "macros_trend", days: 14, focus: "protein" }, true],
    ["show my protein over the last one week", { chart: "macros_trend", days: 7, focus: "protein" }, true],
    ["calories last 30 days", { chart: "kcal_week", days: 30 }, true],
    ["show my calories this month", { chart: "kcal_week", days: 30 }, true],
    ["kcal over the past three weeks", { chart: "kcal_week", days: 21 }, true],
    ["calories over the last 200 days", { chart: "kcal_week", days: 90 }, false],
    ["protein over the last 2 days", { chart: "macros_trend", days: 7, focus: "protein" }, false],
    ["show my macros today", { chart: "macros_today" }, false],
    ["chart my training by day", { chart: "training_trend", days: 14 }, true],
    ["chart my training", { chart: "training_trend" }, true],
    ["show my carbs chart", { chart: "macros_trend", days: 14, focus: "carbs" }, false],
    ["protein chart", { chart: "macros_trend", days: 14, focus: "protein" }, false],
    ["fat chart", { chart: "macros_trend", days: 14, focus: "fat" }, false],
    ["how is my protein been", { chart: "macros_trend", days: 14, focus: "protein" }, false],
    ["how are my macros been", { chart: "macros_trend", days: 14 }, false],
    ["protein over the past day", { chart: "macros_trend", days: 7, focus: "protein" }, false],
    ["calories over the last day", { chart: "kcal_week", days: 7 }, false],
  ] as const)("chart request %s", async (msg, args, checkFast) => {
    const r = (await cls(msg, "show_chart", 0.93))!;
    expect(r.args).toEqual(args);
    if (checkFast) expect(isFastPathEligible(r, msg)).toBe(true);
    if ("days" in args) expect(hintLine(r)).toContain(`days=${args.days}`);
  });

  it("handles trend matrix, body-fat exclusions, and chartSpanDays", async () => {
    const subjects = ["my protein", "carbs", "my fat intake", "macros", "my calories", "kcal"];
    const windows = ["", " lately", " daily", " over the past day", " for the last 2 days",
      " over the past 3 weeks", " this month", " a day", " over time"];
    const phrases = subjects.flatMap((s) => windows.flatMap((w) => [
      `show me ${s} chart${w}`, `${s} trend${w}`, `chart ${s}${w}`, `how has ${s} been${w}`, `how is ${s} been${w}`]))
      .filter(isNutritionTrendCommand);
    expect(phrases.length).toBeGreaterThan(150);
    for (const msg of phrases) {
      const args = (await cls(msg, "show_chart", 0.93))?.args as { chart?: string; days?: number };
      expect(args?.chart, msg).toMatch(/^(?:kcal_week|macros_trend|macros_today)$/);
      if (args.days !== undefined) { expect(args.days, msg).toBeGreaterThanOrEqual(7); expect(args.days, msg).toBeLessThanOrEqual(90); }
    }
    for (const msg of ["how has my body fat been this month", "show my fat loss over the last 30 days"]) {
      expect((await cls(msg, "show_chart", 0.93))?.args).not.toMatchObject({ chart: "macros_trend" });
    }
    expect(chartSpanDays("protein a day over the last 2 weeks")).toBe(14);
    expect(chartSpanDays("how much protein a day")).toBeNull();
    expect(chartSpanDays("this week and the last month")).toBe(30);
    expect(chartSpanDays("show my macros")).toBeNull();
  });
});

describe("extractNumbers", () => {
  it.each([
    ["wait 30 minutes", [{ value: 30, unit: "min", raw: "30 minutes" }]],
    ["push it 2 h", [{ value: 2, unit: "hour", raw: "2 h" }]],
    ["an hour later", [{ value: 1, unit: "hour", raw: "an hour" }]],
    ["half an hour later", [{ value: 30, unit: "min", raw: "half an hour" }]],
    ["drink a cup", [{ value: 1, unit: "cup", raw: "a cup" }]],
    ["drink 250 ml", [{ value: 250, unit: "ml", raw: "250 ml" }]],
    ["drink 12 oz", [{ value: 12, unit: "oz", raw: "12 oz" }]],
    ["I weigh 58 kg", [{ value: 58, unit: "kg", raw: "58 kg" }]],
    ["I weigh 128 lb", [{ value: 128, unit: "lb", raw: "128 lb" }]],
    ["make 5 suggestions", [{ value: 5, unit: null, raw: "5" }]],
  ] as const)("normalizes %s", (msg, expected) => expect(extractNumbers(msg)).toEqual(expected));
});
