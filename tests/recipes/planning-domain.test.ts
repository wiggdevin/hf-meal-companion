/** Pure planning domain tests: accepted overlay, eaten snapshot schema, slot target, and plan commit. */
import { describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { commitRecipeToPlan, type PlanCommitPort, type PlanRecipeRequest } from "@/lib/recipes/plan-commit";
import { authoritativeSlotTarget } from "@/lib/recipes/slot-target";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import { consumedRecipeSnapshotSchema, eatenSlotsSchema } from "@/lib/sync/plan-days-schema";
import type { Store, TargetRevision } from "@/lib/types";
import { acceptedSel, snapLine } from "./_support";
import { recipe } from "./fixture";

const DATE = "2026-10-01";
const sel = acceptedSel({ localDate: DATE, recipeId: "recipe", recipeRevisionId: "revision", exactFitAvailable: false,
  ingredientSnapshot: [{ ...snapLine(1, "Beans", 1, "cup", "beans"), grams: 180, purchaseGrams: 180 },
    { ...snapLine(2, "Salt", 0.25, "tsp", "salt"), grams: 1.5, purchaseGrams: 1.5 }],
  nutritionSnapshot: Object.fromEntries(Object.entries({ kcal: 300, protein: 20, carbs: 40, fat: 8 })
    .map(([k, value]) => [k, { value, status: "estimated", sourceRevisionId: null }])) });
const withDay = (day: Record<string, unknown>) => ({ days: { [DATE]: { date: DATE, ...day } } }) as unknown as Store;
const proj = (day: Record<string, unknown>, list = [sel]) => withAcceptedRecipeSelections(withDay(day), list).days[DATE];

describe("accepted recipe overlay and consumed schema", () => {
  it("projects atomic portions, preserves precedence/baselines, applies newer verdicts, and validates schema", () => {
    const store = withDay({ notes: { "meal-3": "less salt" } });
    const p = withAcceptedRecipeSelections(store, [sel]);
    expect([p.days[DATE].itemOverrides?.["meal-3"]?.title,
      p.days[DATE].itemOverrides?.["meal-3"]?.components.map((r) => [r.name, r.qty, r.unit]),
      p.days[DATE].notes?.["meal-3"], store.days[DATE].itemOverrides]).toEqual(["Stew", [["Stew", 1, "whole"]], "less salt", undefined]);
    const slot = resolveDay(withAcceptedRecipeSelections(defaultStore(), [sel]), DATE).slots
      .find((r) => r.slot === sel.slotId)!;
    expect([slot.meal?.name, slot.meal?.components]).toEqual(["Stew", slot.components]);
    expect(slot.macros).toMatchObject({ kcal: 300, protein: 20, carbs: 40, fat: 8 });

    for (const ch of [{ swaps: { "meal-3": "another-meal" } },
      { itemOverrides: { "meal-3": { baseMealId: "recipe:revision", components: [], cleared: true } } },
      { itemOverrides: { "meal-3": { baseMealId: "recipe:revision", components: [{ name: "Soup", qty: 1,
        unit: "whole", role: "free", macros: { kcal: 200, protein: 10, carbs: 20, fat: 8 } }] } } },
      { eaten: { "meal-3": "2026-10-01T18:00:00Z" } }]) {
      const s = withDay(ch); expect(withAcceptedRecipeSelections(s, [sel]).days[DATE]).toBe(s.days[DATE]);
    }
    expect(withAcceptedRecipeSelections({ days: {} } as unknown as Store, [{ ...sel, nutritionSnapshot: {
      ...sel.nutritionSnapshot, protein: { value: null, status: "unknown" as const, sourceRevisionId: null } } }]).days)
      .toEqual({});

    const clear = { baseMealId: "old-meal", components: [], cleared: true };
    const acc = { ...sel, baselineSwap: null, baselineOverride: clear, acceptedAt: "2026-10-01T12:00:00Z" };
    expect([proj({ updatedAt: "2026-10-01T11:00:00Z", itemOverrides: { "meal-3": clear } }, [acc])
      .itemOverrides?.["meal-3"]?.title, proj({ itemOverrides: { "meal-3": clear } }, [acc])
      .itemOverrides?.["meal-3"]?.title]).toEqual(["Stew", "Stew"]);
    for (const d of [{ updatedAt: "2026-10-01T13:00:00Z", itemOverrides: { "meal-3": clear } },
      { updatedAt: "2026-10-01T11:00:00Z", itemOverrides: { "meal-3": { ...clear, baseMealId: "new-meal" } } }]) {
      const s = withDay(d); expect(withAcceptedRecipeSelections(s, [acc]).days[DATE]).toBe(s.days[DATE]);
    }
    const mut = { ...clear, mutationId: "11111111-1111-4111-8111-111111111111" };
    const mutAcc = { ...acc, baselineOverride: mut };
    expect([proj({ itemOverrides: { "meal-3": mut } }, [mutAcc]).itemOverrides?.["meal-3"]?.title,
      proj({ updatedAt: "2026-10-01T13:00:00Z", itemOverrides: { "meal-3": { ...mut, time: "13:15" } } }, [mutAcc])
        .itemOverrides?.["meal-3"]?.title]).toEqual(["Stew", "Stew"]);
    for (const ov of [{ ...mut, mutationId: "22222222-2222-4222-8222-222222222222" },
      { baseMealId: null, components: [], followPlan: true, mutationId: "33333333-3333-4333-8333-333333333333" }]) {
      const s = withDay({ itemOverrides: { "meal-3": ov } });
      expect(withAcceptedRecipeSelections(s, [mutAcc]).days[DATE]).toBe(s.days[DATE]);
    }
    const base = { baseMealId: null, title: "Snack", components: [] };
    const ruleMark = { verdict: "blocked" as const, reason: "Beans is on your Avoid list." };
    const mp = proj({ updatedAt: "2026-09-30T00:00:00Z", itemOverrides: { "meal-3": { ...base, ruleMark: null,
      ruleMarkEpoch: 0, ruleIngredients: ["Old"] } } }, [{ ...sel, acceptedAt: "2026-10-01T00:00:00Z",
      baselineOverride: base, ruleMark, ruleMarkEpoch: 7 }]).itemOverrides?.["meal-3"];
    expect([mp?.title, mp?.ruleMark, mp?.ruleMarkEpoch, mp?.ruleIngredients]).toEqual(["Stew", ruleMark, 7, ["Beans", "Salt"]]);

    const consumed = { baseMealId: "recipe:revision-1", title: "Stew", components: [{ name: "Stew", qty: 0.25,
      unit: "whole", role: "free", macros: { kcal: 83.2, protein: 5.5, carbs: 9, fat: 2 } }] };
    const mark = { "meal-3": { eaten_at: "2026-09-15T12:00:00Z", changed_at: "2026-09-15T12:00:00Z", consumed } };
    expect([eatenSlotsSchema.safeParse(mark).success,
      eatenSlotsSchema.safeParse({ "meal-3": { eaten_at: null, changed_at: "2026-09-15T13:00:00Z" } }).success,
      eatenSlotsSchema.safeParse({ "meal-3": { eaten_at: null, changed_at: "2026-09-15T13:00:00Z",
        history_epoch: "11111111-1111-4111-8111-111111111111" } }).success,
      eatenSlotsSchema.safeParse({ "meal-3": { ...mark["meal-3"], eaten_at: null } }).success,
      eatenSlotsSchema.safeParse({ "meal-3": { ...mark["meal-3"], history_epoch: "not-a-uuid" } }).success])
      .toEqual([true, true, true, false, false]);
    const comp = consumed.components[0];
    for (const bad of [{ ...consumed, components: [{ ...comp, macros: { kcal: 83.2, protein: 5.5, fat: 2 } }] },
      { ...consumed, components: [{ ...comp, macros: { ...comp.macros, kcal: Infinity } }] },
      { ...consumed, components: [{ ...comp, qty: 21 }] }]) expect(consumedRecipeSnapshotSchema.safeParse(bad).success).toBe(false);
  });
});

describe("authoritativeSlotTarget and plan commit", () => {
  it("reserves eaten snapshots and logs, and commits idempotently with stale/approx guards", async () => {
    const profile = { id: "target-1", rev: 3, input_training_weekdays: [] as number[],
      training_macros: { kcal: 2400, protein: 150, carbs: 280, fat: 70 },
      rest_macros: { kcal: 2100, protein: 150, carbs: 240, fat: 60 } };
    const snap = (kcal: number) => ({ baseMealId: "recipe:overnight-oats", title: "Overnight oats",
      components: [{ name: "Overnight oats", qty: 1, unit: "serving", role: "carb",
        macros: { kcal, protein: 30, carbs: 120, fat: 20 } }] });
    const entry = (kcal: number, slot: "meal-1" | "snack") => ({ id: "e1", foodId: "meal", name: "Logged", qty: 1,
      grams: 200, portionLabel: "Logged", macros: { kcal, protein: 20, carbs: 60, fat: 10 }, at: "2026-10-03T10:00:00Z", slot });
    const aim = (row: unknown, entries?: ReturnType<typeof entry>[]) =>
      authoritativeSlotTarget(profile, "2026-10-03", 3, "meal-2", row as never, entries);
    const plain = { eaten_slots: { "meal-1": { eaten_at: "2026-10-03T08:00:00Z", changed_at: "2026-10-03T08:00:00Z" } } };
    for (const r of [null, plain,
      { eaten_slots: { "meal-1": { eaten_at: null, changed_at: "2026-10-03T08:00:00Z", consumed: snap(900) } } },
      { eaten_slots: { "meal-1": { ...plain.eaten_slots["meal-1"], consumed: { baseMealId: 7, components: "x" } } } },
      { item_overrides: { "meal-2": { followPlan: false, baseMealId: "x", components: [{ name: "Toast", qty: 1,
        unit: "slice", role: "carb", macros: { kcal: 100, protein: 3, carbs: 18, fat: 1 } }] } } }]) {
      expect(aim(r)?.kcal).toBeCloseTo(700, 5);
    }
    const eaten = { eaten_slots: { "meal-1": { ...plain.eaten_slots["meal-1"], consumed: snap(900) } } };
    expect([aim(eaten)?.kcal, aim(eaten)?.protein]).toEqual([expect.closeTo(600, 5), expect.closeTo(60, 5)]);
    const logged = aim(eaten, [entry(800, "snack")])!;
    expect([logged.kcal, logged.kcal <= 400, logged.protein, aim(plain, [entry(500, "meal-1")])?.kcal])
      .toEqual([expect.closeTo(200, 5), true, expect.closeTo(50, 5), expect.closeTo(800, 5)]);

    const req: PlanRecipeRequest = { userId: "account-a", localDate: DATE, slotId: "dinner", recipeId: "stew",
      recipeRevisionId: "stew-v1", servingFraction: 1, acceptApproximate: false, expectedTargetRevision: 4,
      expectedRulesRevision: "rules-2", expectedPlanRevision: 7, idempotencyKey: "commit-1" };
    const target: TargetRevision = { id: "target-id", revision: 4, source: "derived", effectiveFrom: "2026-09-30",
      training: { kcal: 2100, protein: 130, carbs: 230, fat: 70 }, rest: { kcal: 1900, protein: 130, carbs: 190, fat: 65 },
      pins: { trainingKcal: null, restKcal: null, proteinG: null }, inputs: { effectiveDate: "2026-09-30", weightKg: 70,
        weightSource: "onboarding", trainingWeekdays: [], activity: "light", goal: "maintain", goalRateBpWeek: 0,
        formulaName: "mifflin" } };
    const mkPorts = (): PlanCommitPort => {
      let saved: Awaited<ReturnType<PlanCommitPort["saveIfCurrent"]>> | null = null;
      return { findByIdempotencyKey: vi.fn(async () => saved), saveIfCurrent: vi.fn(async (s) => { saved = s; return s; }),
        loadCurrent: vi.fn(async () => ({ recipe: recipe(), target, rulesRevision: "rules-2", profile: EMPTY_PROFILE,
          evidenceBySeq: {}, explicitAvoidFoodRefIds: [], preferenceFlags: [],
          adaptationEvidence: { retainedFractionBySeq: { 1: 1, 2: 1 } } })) };
    };
    const p1 = mkPorts(); const first = await commitRecipeToPlan(req, p1);
    expect([await commitRecipeToPlan(req, p1) === first, p1.saveIfCurrent]).toEqual([true, expect.anything()]);
    expect(p1.saveIfCurrent).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ targetRevisionId: "target-id", targetRevision: 4, rulesRevision: "rules-2",
      recipeRevisionId: "stew-v1", planRevision: 8, exactFitAvailable: true });
    expect(first.ingredientSnapshot.map((l) => l.foodRevisionId)).toEqual([1, 2]);
    await expect(commitRecipeToPlan({ ...req, servingFraction: 1.5 }, p1)).rejects.toThrow(/Idempotency key conflict/);
    const p2 = mkPorts(); const load = p2.loadCurrent as ReturnType<typeof vi.fn>;
    await expect(commitRecipeToPlan({ ...req, expectedTargetRevision: 3 }, p2)).rejects.toThrow(/Target revision changed/);
    await expect(commitRecipeToPlan({ ...req, expectedRulesRevision: "old" }, p2)).rejects.toThrow(/Food rules changed/);
    load.mockResolvedValueOnce({ recipe: recipe({ publicationState: "withdrawn", withdrawalReason: "evidence correction" }),
      target, rulesRevision: "rules-2", profile: EMPTY_PROFILE, evidenceBySeq: {}, explicitAvoidFoodRefIds: [],
      preferenceFlags: [], adaptationEvidence: { retainedFractionBySeq: { 1: 1, 2: 1 } } });
    await expect(commitRecipeToPlan(req, p2)).rejects.toThrow(/withdrawn/);
    expect(p2.saveIfCurrent).not.toHaveBeenCalled();
    load.mockResolvedValue({ recipe: recipe(), target, rulesRevision: "rules-2", profile: EMPTY_PROFILE,
      evidenceBySeq: {}, explicitAvoidFoodRefIds: [], preferenceFlags: [], adaptationEvidence: { retainedFractionBySeq: {} } });
    await expect(commitRecipeToPlan(req, p2)).rejects.toThrow(/approximate plan/);
    const saved = await commitRecipeToPlan({ ...req, acceptApproximate: true }, p2);
    expect([saved.exactFitAvailable, saved.nutritionSnapshot.kcal])
      .toEqual([false, { value: 100, status: "estimated", sourceRevisionId: null }]);
  });
});
