import { describe, expect, it, vi } from "vitest";
import { adviseMealComponentRole, MEAL_COMPONENT_ROLES, nutrientBuckets, type RolePort } from "@/lib/coach/role-advice";
import { SUGGEST_BUDGET_MS, suggestOptions, type SuggestPorts } from "@/lib/coach/suggest";
import { RULE_REVIEW_SUGGEST_MESSAGE, SUGGEST_TIMEOUT_MESSAGE } from "@/lib/coach/suggest-messages";
import { jsonOf, withFakeTimers } from "./_w4c3_suggest_harness";

describe("suggest role advice and rule review", () => {
  it("advises confirmable meal component role, honors stored role/none, and computes buckets", async () => {
    const food = { foodRefId: "food-1", name: "Tahini", description: "Sesame seed paste", prepState: "ready to eat",
      proteinPer100g: 17, carbsPer100g: 6, fatPer100g: 54, storedRole: null };
    const choiceAnswer = (choice: keyof typeof MEAL_COMPONENT_ROLES) => ({
      meal_component_role: { type: "choice" as const, choice, confidence: 0.92,
        probabilities: Object.fromEntries(Object.keys(MEAL_COMPONENT_ROLES).map((k) => [k, k === choice ? 1 : 0])) },
    });
    const spy = vi.fn(async (_s: unknown, _q: Record<string, { criteria: Record<string, string> }>,
      _o: { purpose: string; userId: string; deadlineMs: number }) => choiceAnswer("fat_source"));
    const port: RolePort = (p, o) => spy(p.state, p.questions, { ...o, purpose: p.purpose }) as ReturnType<RolePort>;
    expect(await adviseMealComponentRole(food, { userId: "u1", systemOne: port })).toEqual({
      foodRefId: "food-1", suggestedRole: "fat_source", proposedRole: "fat", currentRole: null,
      reason: MEAL_COMPONENT_ROLES.fat_source, confidence: 0.92, requiresConfirmation: true,
    });
    expect(spy).toHaveBeenCalledOnce();
    const [state, questions, options] = spy.mock.calls[0];
    expect(state).toEqual({ food: { name: "Tahini", description: "Sesame seed paste", prepState: "ready to eat" },
      nutrientBuckets: { protein: "source", carb: "low", fat: "dense" } });
    expect(Object.keys(questions.meal_component_role.criteria)).toEqual(Object.keys(MEAL_COMPONENT_ROLES));
    expect(options).toMatchObject({ purpose: "meal-component-role", userId: "u1" });
    spy.mockClear();
    expect(await adviseMealComponentRole({ ...food, storedRole: "protein" }, { userId: "u1", systemOne: port })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(await adviseMealComponentRole(food,
      { userId: "u1", systemOne: (async () => choiceAnswer("none")) as unknown as RolePort })).toBeNull();
    expect(nutrientBuckets({ proteinPer100g: 20, carbsPer100g: 10, fatPer100g: 4.9 }))
      .toEqual({ protein: "dense", carb: "source", fat: "low" });
  });

  it("gates suggestions while rule review is pending, forwards signal, and times out cleanly", async () => {
    const rp = (ruleReviewRequired: NonNullable<SuggestPorts["ruleReviewRequired"]>): SuggestPorts => ({
      userId: "historical-account", profile: { avoid_allergens: ["gluten"], avoid_food_ref_ids: [], banned_categories: [] },
      target: vi.fn(async () => ({ kcal: 600, protein: 40, carbs: 60, fat: 20 })),
      eatsNames: vi.fn(async () => ["Chicken breast"]), searchFoods: vi.fn(async () => []),
      suggestionEvidence: async () => ({ status: "ready", preferenceFlags: [], byIdentity: {} }), ruleReviewRequired,
    });
    const pending = rp(async () => true);
    const blocked = await suggestOptions({ kind: "meal", count: 3 }, pending);
    expect([blocked.length, blocked.message]).toEqual([0, RULE_REVIEW_SUGGEST_MESSAGE]);
    expect(jsonOf(blocked)).toEqual({ cards: [], message: RULE_REVIEW_SUGGEST_MESSAGE });
    expect(pending.eatsNames).not.toHaveBeenCalled();
    expect(pending.searchFoods).not.toHaveBeenCalled();
    const seen: { userId?: string; signal?: AbortSignal } = {};
    const done = rp(async (userId, signal) => { seen.userId = userId; seen.signal = signal; return false; });
    expect((await suggestOptions({ kind: "meal", count: 3 }, done)).message).not.toBe(RULE_REVIEW_SUGGEST_MESSAGE);
    expect(done.eatsNames).toHaveBeenCalled();
    expect([seen.userId, seen.signal instanceof AbortSignal]).toEqual([done.userId, true]);
    let resolveRead!: (v: boolean) => void;
    const inflight = rp(() => new Promise((r) => { resolveRead = r; }));
    const waiting = suggestOptions({ kind: "meal", count: 3 }, inflight);
    await Promise.resolve();
    expect(inflight.eatsNames).not.toHaveBeenCalled();
    resolveRead(false); await waiting;
    expect(inflight.eatsNames).toHaveBeenCalled();
    const hang = rp(() => new Promise<boolean>(() => {}));
    const timedHang = await withFakeTimers(SUGGEST_BUDGET_MS, () => suggestOptions({ kind: "meal", count: 3 }, hang));
    expect([timedHang.length, timedHang.message]).toEqual([0, SUGGEST_TIMEOUT_MESSAGE]);
    expect(hang.eatsNames).not.toHaveBeenCalled();
    const aborting = rp((_u, s) => new Promise((_r, rej) => s?.addEventListener("abort", () =>
      rej(Object.assign(new Error("constraint profile read aborted"), { name: "AbortError" })), { once: true })));
    const timedAbort = await withFakeTimers(SUGGEST_BUDGET_MS, () => suggestOptions({ kind: "meal", count: 3 }, aborting));
    expect([timedAbort.length, timedAbort.message]).toEqual([0, SUGGEST_TIMEOUT_MESSAGE]);
  });
});
