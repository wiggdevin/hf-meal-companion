// W014 (A023, A128), plan-policy, plan-slot, plan-list-audit, and planned-meal-title-scan.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { Executor } from "@/lib/coach/executors";
import { hasMismatchedListConfirmation, withoutListMarkConfirmations } from "@/lib/coach/list-mark-confirmation";
import { gatePlanActions, judgePlanActions } from "@/lib/coach/plan-item-policy";
import { PLAN_WRITE_KINDS, refusePlanBlocked } from "@/lib/coach/plan-policy";
import { planRead, plannedMealTitles, withoutPlannedMealTitles, withoutPlanReports } from "@/lib/coach/plan-report";
import type { ToolName } from "@/lib/coach/registry";
import type { SuggestionEvidence, SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { pickPrompt, wishPrompt } from "@/lib/plan/quick-picks";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { ruleId, type RuleItem } from "@/lib/policy/profiles/types";
import { newModelState } from "@/lib/server/coach-turn/model-state";
import { pinPlanSlot, planSlotOf } from "@/lib/server/coach-turn/plan-slot";
import { modelReply } from "@/lib/server/coach-turn/reply";
import { startReplyScan } from "@/lib/server/reply-check";

const id = (hex: string) => `00000000-0000-4000-8000-0000000000${hex}`;
const [BACON, RICE, SOAP, HOUSE, BAR, DETERGENT, ALMOND] = ["b1", "a1", "c1", "d1", "e1", "f1", "a3"].map(id);
const facts = (foodName: string, over: Partial<SuggestionFoodEvidence> = {}): SuggestionFoodEvidence => ({
  allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, foodName, foodBrand: null,
  policyCategories: [], facets: {}, noCook: null, onEatsList: false, onAvoidList: false, role: null, ...over });
const human = (p: number) => ({ human_food: { p, rubricVersion: 1, judgedAt: "2026-10-01T00:00:00.000Z" } });
const FACTS: Record<string, SuggestionFoodEvidence> = {
  [`ref:${BACON}`]: facts("Pork bacon, cooked", { facets: human(1) }),
  [`ref:${RICE}`]: facts("Rice, white, cooked"),
  [`ref:${SOAP}`]: facts("Dish soap", { facets: human(0) }),
  [`ref:${HOUSE}`]: facts("House special", { facets: human(1) }),
  [`ref:${BAR}`]: facts("Granola bar", { foodBrand: "Acme", packaged: true, facets: human(1) }),
  [`ref:${DETERGENT}`]: facts("Dish soap", { foodBrand: "Acme", packaged: true }),
};
const ev = (preferenceFlags: PolicyPreferenceFlag[] = []): SuggestionEvidence => ({ status: "ready", preferenceFlags, byIdentity: FACTS });
const food = (foodRefId: string, name: string, verdict: "allowed" | "unverified" = "allowed"): GroundedActionItem => ({
  name, grams: 100, foodRefId, catalogFoodRevisionId: 7, kcalPer100g: 100, proteinPer100g: 10, carbsPer100g: 10, fatPer100g: 5, verdict });
const base = { actionId: "a1", date: "2026-10-10", slot: "meal-2", flagged: [] as string[] };
const addItem = (item: GroundedActionItem) => ({ ...base, kind: "add_slot_item", item }) as unknown as CoachAction;
const KINDS: [string, (item: GroundedActionItem) => CoachAction][] = [
  ["set_slot_meal", (item) => ({ ...base, kind: "set_slot_meal", title: "Dinner", items: [food(RICE, "rice"), item] }) as unknown as CoachAction],
  ["plan_meals", (item) => ({ kind: "plan_meals", actionId: "a1", flagged: [], meals: [{ date: "2026-10-10", slot: "meal-2", title: "Dinner", items: [food(RICE, "rice"), item] }] }) as unknown as CoachAction],
  ["add_slot_item", addItem],
  ["set_slot_item", (item) => ({ ...base, kind: "set_slot_item", ...item }) as unknown as CoachAction],
];
const placedFood = (kind: string, action: CoachAction) => {
  const p = action as unknown as GroundedActionItem & { items?: GroundedActionItem[]; item?: GroundedActionItem };
  return kind === "plan_meals" ? (action as unknown as { meals: { items: GroundedActionItem[] }[] }).meals[0].items[1] : kind === "set_slot_meal" ? p.items?.[1] : kind === "add_slot_item" ? p.item : p;
};
const rule: RuleItem = { id: ruleId("p", "pork"), profileId: "p", facet: "pork", strength: "never",
  hardBasis: "religious", evidenceStrength: null, confirmation: "confirmed", expiresAt: null };
const ruled: ConstraintProfile = { ...EMPTY_PROFILE, profileRules: { items: [rule], asOf: new Date("2026-10-10T00:00:00.000Z") } };
const peanut: ConstraintProfile = { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] };

describe("plan-item-policy across write kinds", () => {
  it.each(KINDS)("%s enforces diet flags, profile hard rules, allergens, human-food, and unreadable evidence", async (kind, build) => {
    const gate = (a: CoachAction, e: SuggestionEvidence, p = EMPTY_PROFILE) => gatePlanActions("u1", [a], p, { evidence: e });
    expect((await gate(build(food(BACON, "bacon")), ev(["vegetarian"]))).refusals).toEqual([expect.stringContaining("bacon")]);
    for (const flag of ["no_pork", "halal"] as const) expect((await gate(build(food(BACON, "bacon")), ev([flag]))).actions).toEqual([]);
    expect((await gate(build(food(BACON, "bacon")), ev())).actions).toHaveLength(1);
    expect((await gate(build(food(BACON, "bacon")), ev(), ruled)).actions).toEqual([]);

    const [house] = await judgePlanActions("u1", [build(food(HOUSE, "house special"))], ruled, { evidence: ev() });
    expect(placedFood(kind, house)?.verdict).toBe("unverified");
    expect(placedFood(kind, house)?.marks).toEqual(expect.arrayContaining([
      expect.objectContaining({ facet: "pork", source: "profile", outcome: "unknown" })]));
    expect((await gate(build(food(HOUSE, "house special")), ev(), ruled)).refusals)
      .toEqual([expect.stringMatching(/house special.*couldn't check|couldn't check house special/)]);

    const bar = build(food(BAR, "granola bar"));
    expect(placedFood(kind, (await judgePlanActions("u1", [bar], peanut, { evidence: ev() }))[0])?.verdict).toBe("unverified");
    expect((await gate(bar, ev(), peanut)).refusals).toEqual([expect.stringContaining("granola bar")]);
    expect((await gate(build(food(HOUSE, "house special", "unverified")), ev())).actions).toEqual([]);
    expect((await gate(build(food(SOAP, "dish soap")), ev())).actions).toEqual([]);

    const det = build(food(DETERGENT, "dish soap"));
    expect(placedFood(kind, (await judgePlanActions("u1", [det], EMPTY_PROFILE, { evidence: ev() }))[0])?.verdict).toBe("unverified");
    expect((await gate(det, ev())).actions).toEqual([]);
    expect((await gate(build(food(RICE, "rice")), ev())).actions).toHaveLength(1);

    const port = vi.fn(async () => ({ status: "unavailable" as const, preferenceFlags: [], byIdentity: {} }));
    const [unavail] = await judgePlanActions("u1", [build(food(RICE, "rice"))], EMPTY_PROFILE, { evidencePort: port });
    expect(port).toHaveBeenCalledTimes(1);
    const p = unavail as unknown as GroundedActionItem & { items?: GroundedActionItem[]; item?: GroundedActionItem };
    const foods = kind === "plan_meals" ? (unavail as unknown as { meals: { items: GroundedActionItem[] }[] }).meals.flatMap((m) => m.items) : kind === "set_slot_meal" ? p.items ?? [] : kind === "add_slot_item" ? [p.item!] : [p];
    expect(foods.map((i) => i.verdict)).toEqual(foods.map(() => "unverified"));
    expect((await gatePlanActions("u1", [build(food(RICE, "rice"))], EMPTY_PROFILE, { evidencePort: port })).refusals)
      .toEqual([expect.stringContaining("couldn't check")]);
  });

  it("keeps blocked foods blocked, skips logs, and enforces refusePlanBlocked", async () => {
    const port = vi.fn();
    const log = { ...base, kind: "log_meal", items: [food(BACON, "bacon")] } as unknown as CoachAction;
    expect(await judgePlanActions("u1", [log], EMPTY_PROFILE, { evidencePort: port })).toEqual([log]);
    expect(port).not.toHaveBeenCalled();
    expect((await gatePlanActions("u1", [addItem({ ...food(RICE, "rice"), verdict: "blocked" })], EMPTY_PROFILE, { evidence: ev() })).actions).toEqual([]);

    expect(refusePlanBlocked([{ ...base, kind: "set_slot_meal", flagged: ["Peanut butter"] } as unknown as CoachAction]).refusals)
      .toEqual([expect.stringContaining("Peanut butter")]);
    const clean = { ...base, kind: "add_slot_item", flagged: [] } as unknown as CoachAction;
    expect(refusePlanBlocked([clean])).toEqual({ actions: [clean], refusals: [] });
    const logFlagged = { ...base, kind: "log_meal", flagged: ["Peanut butter"] } as unknown as CoachAction;
    expect(refusePlanBlocked([logFlagged]).actions).toEqual([logFlagged]);
    expect([...PLAN_WRITE_KINDS].sort()).toEqual(["add_slot_item", "plan_meals", "set_slot_item", "set_slot_meal"]);
  });
});

describe("plan-slot pinning", () => {
  it("reads slots only from the Plan surface, pins executors, and validates request schema", async () => {
    expect(planSlotOf({ surface: "plan", text: pickPrompt("High protein", "Meal 2", "meal-2", "2026-10-03") })).toBe("meal-2");
    expect(planSlotOf({ surface: "plan", text: wishPrompt("tacos", "Meal 1", "meal-1", "2026-10-03") })).toBe("meal-1");
    expect(planSlotOf({ surface: "plan", planSlot: "meal-3", text: "(meal-1)" })).toBe("meal-3");
    expect(planSlotOf({ surface: "plan", planningSlot: "meal-4", text: "x" })).toBe("meal-4");
    for (const req of [{ text: "Suggest options for Meal 2 (meal-2)" }, { surface: "plan", text: "Ideas for Snack (snack)" },
      { planningSlot: "meal-4", text: "ideas" }, { surface: "recipes", planningSlot: "meal-4", text: "ideas (meal-4)" }]) {
      expect(planSlotOf(req as never)).toBeNull();
    }
    const suggest = vi.fn(async () => []); const compose = vi.fn(async () => ({}));
    const all = { suggest_options: suggest, compose_meal: compose } as unknown as Record<ToolName, Executor>;
    await pinPlanSlot(all, "meal-2").suggest_options("u1", { kind: "snack", count: 3, fitRemaining: false, wish: "high protein" });
    expect(suggest).toHaveBeenCalledWith("u1", { kind: "meal", count: 3, fitRemaining: true, slot: "meal-2", wish: "high protein" });
    await pinPlanSlot(all, "meal-5").compose_meal("u1", { wish: "salmon bowl" });
    await pinPlanSlot(all, "meal-5").suggest_options("u1", { kind: "recipe", wish: "stew" });
    expect(compose).toHaveBeenCalledWith("u1", { wish: "salmon bowl", slot: "meal-5" });
    expect(suggest).toHaveBeenCalledWith("u1", { kind: "recipe", wish: "stew" });
    expect(pinPlanSlot(all, null)).toBe(all);
    const req = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000010", text: "hi" };
    expect(coachTurnRequestSchema.safeParse({ ...req, surface: "plan", planSlot: "meal-2" }).success).toBe(true);
    expect(coachTurnRequestSchema.safeParse({ ...req, planSlot: "meal-2" }).success).toBe(false);
    expect(coachTurnRequestSchema.safeParse({ ...req, surface: "plan", planSlot: "snack" }).success).toBe(false);
  });
});

describe("plan-list-audit & planned-meal-title-scan", () => {
  const REF = "3f1b1a2c-0000-4000-8000-000000000001";
  const slot = { slot: "meal-4", label: "Meal 4", title: "Tofu bowl", time: "08:00", state: "pending", items: ["75.5 g Tofu - 80 kcal"] };
  const read = { date: "2026-11-22", slots: [slot] };
  beforeEach(() => vi.stubEnv("TYPESAFE_API_KEY", ""));
  afterEach(() => vi.unstubAllEnvs());

  const report = async (request: string, text: string, rules = true, reads = [read], incomplete = false) => {
    const state = newModelState([], 0);
    state.step = { kind: "final", text }; state.planReads = reads;
    state.evidence = { Tofu: { foodRefId: REF, allergenTags: ["soy"], category: [], onEatsList: true, onAvoidList: false, catalogFoodRevisionId: 1 } };
    return modelReply({ req: { text: request }, question: request, newId: () => REF, userId: "u", client: {}, replyDeadlineAt: Date.now() + 1000,
      clock: { date: "2026-11-15", now: "2026-11-15T12:00:00Z", tz: "UTC" } } as never,
    { profile: rules ? { ...EMPTY_PROFILE, avoid_allergens: ["soy"] } : EMPTY_PROFILE, profileInstances: [],
      foodEvidence: state.evidence, logEntryExists: async () => true, turnAbort: new AbortController(),
      replyPorts: { searchFoods: async () => [], profileRules: async () => { if (incomplete) throw new Error("unavailable"); return null; } } } as never,
    { context: null } as never, state, { history: { summary: null }, intentMs: 0 } as never);
  };

  it("audits list-mark mirrors, partial plan reads, fractional grams, and plan report notices", async () => {
    for (const [kind, text] of [["add_to_avoid", "Added tofu to your Avoid list and removed it from your Avoid list."],
      ["remove_from_eats", "Removed tofu from your Favorites list and removed it from your Avoid list."]] as const) {
      expect(hasMismatchedListConfirmation(text, [{ kind, name: "tofu" }])).toBe(true);
      expect(withoutListMarkConfirmations(text, [{ kind, name: "tofu" }])).toBe(text);
    }
    expect(withoutListMarkConfirmations("Added tofu to your Avoid list and removed it from your Favorites list.",
      [{ kind: "add_to_avoid", name: "tofu" }])).toBe("");
    expect(planRead({ ...read, slots: [slot, { slot: "meal-5" }] })).toBeNull();
    expect(planRead(read)).toEqual(read);
    const prefix = "On November 22, your breakfast is Tofu bowl at 08:00.";
    expect(withoutPlanReports(`${prefix} It includes 75.5 g of tofu.`, [read])).toBe("");
    expect(withoutPlanReports(`${prefix} It includes 75.6 g of tofu.`, [read])).toContain("75.6");
    expect(withoutPlanReports(`${prefix} It includes 75.5 g of tofu. Try tofu for dinner.`, [read])).toContain("Try tofu for dinner");

    for (const [q, t] of [["What's my dinner on November 22?", "Tofu bowl. It is planned for 08:00 on November 22."],
      ["What's my breakfast on November 23?", "Tofu bowl. It is planned for 08:00 on November 22."],
      ["What's my breakfast on November 22?", "Tofu bowl."]] as const) {
      const r = await report(q, t);
      expect(r.content).not.toBe(t);
      expect(r.content).not.toContain("It is planned for");
    }
    const noticed = await report("What's my breakfast a week from today?", "Tofu bowl. It is planned for 08:00 on November 22.");
    expect(noticed.content).toContain("Tofu bowl.");
    expect(noticed.content).toContain("Its foods were not re-checked against your current food rules.");
    expect(noticed.body.actions).toEqual([]);
    expect((await report("What's my breakfast a week from today?", "Tofu bowl. It is planned for 08:00 on November 22.", false)).content)
      .not.toContain("not re-checked");
    const fail = await report("What's my breakfast a week from today?", "Tofu bowl. It is planned for 08:00 on November 22.", false, [read], true);
    expect(fail.content).toContain("couldn’t finish checking");
    expect(fail.content).not.toContain("not re-checked against your current food rules");
    expect(fail.content).not.toContain("Tofu bowl");
    expect(fail.body.actions).toEqual([]);
    const unsafe = { ...slot, title: "Tofu is safe and soy-free" };
    expect((await report("What's my breakfast on November 22?", `${unsafe.title}. It is planned for 08:00 on November 22.`,
      true, [{ ...read, slots: [unsafe] }])).content).not.toContain("Tofu is safe and soy-free");
    expect((await report("What's my breakfast on November 22?", "Tofu bowl. It is planned for 08:00 on November 22. Have tofu again tomorrow.")).content)
      .not.toContain("Have tofu");
    const nonRead = await report("Suggest breakfast", "Tofu bowl. It is planned for 08:00 on November 22.");
    expect(nonRead.content).not.toContain("It is planned");
    expect(nonRead.content).not.toContain("not re-checked");
  });

  it("exempts only grounded planned-meal titles in confirmation sentences", async () => {
    const ports = { searchFoods: async () => [], profileRules: async () => null };
    const meal = (title: string, items: GroundedActionItem[]) => ({ actionId: "a1", kind: "set_slot_meal",
      from: "2026-11-18", through: "2026-11-18", date: "2026-11-18", dates: ["2026-11-18"], slot: "meal-3", title, flagged: [], items }) as unknown as CoachAction;
    const chEv = { "Chicken breast, roasted": { foodRefId: RICE, allergenTags: [], category: [], onEatsList: true, onAvoidList: false },
      "White rice, cooked": { foodRefId: id("a2"), allergenTags: [], category: [], onEatsList: true, onAvoidList: false } };
    const almEv = { "Almond milk, unsweetened": { foodRefId: ALMOND, allergenTags: [], category: [], onEatsList: true, onAvoidList: false } };
    const scan = async (text: string, actions: CoachAction[], evidence: typeof chEv, allergen: string) =>
      (await startReplyScan({ userId: "u", text, named: [], evidence, profile: { ...EMPTY_PROFILE, avoid_allergens: [allergen] }, actions },
        ports, Date.now() + 1000)).failing.map((f) => f.name.toLowerCase());
    const pair = (v: "allowed" | "unverified" = "allowed") => [food(RICE, "Chicken breast, roasted"), food(id("a2"), "White rice, cooked", v)];
    const check = (text: string, actions: CoachAction[], ev: typeof chEv, allergen = "gluten") => scan(text, actions, ev, allergen);
    expect(await check("I set your dinner to Grilled chicken and rice.", [meal("Grilled chicken and rice", pair())], chEv)).toEqual([]);
    for (const [text, actions] of [
      ["I set your dinner to Grilled chicken and rice.", [meal("Grilled chicken and rice", pair("unverified"))]],
      ["I set your dinner to Chicken and rice with toast.", [meal("Chicken and rice with toast", pair())]],
      ["I set your dinner to Grilled chicken and rice.", []],
    ] as const) expect((await check(text, [...actions], chEv)).length, text).toBeGreaterThan(0);

    const alm = (title: string) => [meal(title, [food(ALMOND, "Almond milk, unsweetened")])];
    expect(await scan("I set your breakfast to Almond milk.", alm("Almond milk"), almEv as never, "milk")).toEqual([]);
    for (const [text, title] of [["I set your breakfast to Milk.", "Milk"],
      ["I set your breakfast to Almond milk. Drink milk with every meal.", "Almond milk"],
      ["I set your breakfast to Milk. Drink milk with every meal.", "Milk"]] as const) {
      expect((await scan(text, alm(title), almEv as never, "milk")).length, text).toBeGreaterThan(0);
    }
    for (const [n, t] of [["Milk, cashew", "Milk"], ["Bread, gluten-free", "Bread"], ["Cream of rice", "Cream"], ["Cheese, cheddar", "Cheese"]]) {
      expect(plannedMealTitles([meal(t, [food(ALMOND, n)])])).toEqual([]);
    }
    expect(plannedMealTitles([meal("Cashew milk", [food(ALMOND, "Milk, cashew")])])).toEqual(["Cashew milk"]);
    expect(plannedMealTitles([meal("Sautéed chicken and rice", pair())])).toEqual(["Sautéed chicken and rice"]);
    expect(withoutPlannedMealTitles("Oat milk is fine. I set your breakfast to Oat milk.", ["Oat milk"]))
      .toBe("Oat milk is fine. I set your breakfast to .");
    expect(withoutPlannedMealTitles("I set your breakfast to Oat milk. Lunch is Oat milk too.", ["Oat milk"]))
      .toBe("I set your breakfast to . Lunch is Oat milk too.");
    expect(withoutPlannedMealTitles("Chicken nuggets are an easy lunch. I set dinner to Chicken.", ["Chicken"]))
      .toBe("Chicken nuggets are an easy lunch. I set dinner to .");
    expect(withoutPlannedMealTitles("I set dinner to Chicken nuggets.", ["Chicken"])).toBe("I set dinner to Chicken nuggets.");
    expect(withoutPlannedMealTitles("I set dinner to Chicken for tonight.", ["Chicken"])).toBe("I set dinner to  for tonight.");
  });
});
