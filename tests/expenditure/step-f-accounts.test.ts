import { describe, expect, it, vi } from "vitest";
import { estimateExpenditure } from "@/lib/expenditure";
import { runEstimate } from "@/lib/server/expenditure";
import { AS_OF, daysAgo } from "./_fixtures";
import { fakeDb, type Row } from "./_harness";

vi.mock("@/lib/expenditure", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/expenditure")>()),
  estimateExpenditure: vi.fn((await importOriginal<typeof import("@/lib/expenditure")>()).estimateExpenditure),
}));
const history = (user_id: string, amount: number) => ({
  energy: Array.from({ length: 40 }, (_, i) => ({ user_id, local_date: daysAgo(40 - i), amount,
    coverage: 1, items_with_value: 3, items_total: 3, reported_items: 3, calculated_items: 0 })),
  weights: Array.from({ length: 40 }, (_, i) => ({ date: daysAgo(40 - i), kg: 70 - i * 0.02 })),
});
const profile = (user_id: string, over: Row = {}): Row => ({ user_id, sex: "female", birth_year: 1990,
  height_cm: 168, weight_kg: 70, body_fat_pct: null, activity_level: "light",
  goal: "maintain", goal_rate_bp_week: 0, time_zone: "UTC", ...over });
const revision = (user_id: string, over: Row = {}): Row => ({ user_id, id: `${user_id}-r1`, rev: 1,
  effective_from: "2026-07-01", source: "derived", goal: "maintain", goal_rate_bp_week: 0,
  initial_tdee_kcal: 1900, bmr_kcal: 1450, bmr_method: "mifflin",
  activity_model_version: "activity-2026-09-22", derivation_version: "derive-2026-10-04", ...over });
const db = (tables: Record<string, Row[]>) => fakeDb(tables, { strictEq: true }).admin;

describe("step F / AC 10 — goal, rate and account seed isolation (server path)", () => {
  it.each([["lose_fat", -50], ["lose_fat", -75], ["gain_muscle", 20], ["recomp", 0]] as const)(
    "revision and profile at %s %s bp match maintain", async (goal, bp) => {
      const { energy, weights } = history("u1", 1850), weighIns = vi.fn(async () => weights);
      const run = (over: Row) => runEstimate(db({ user_settings: [profile("u1", over)],
        target_profiles: [revision("u1", over)], daily_energy: energy }), "u1", AS_OF, { weighIns });
      const maintain = await run({});
      expect(maintain).toMatchObject({ status: "estimating", seedSource: "revision" });
      expect(await run({ goal, goal_rate_bp_week: bp })).toEqual(maintain);
    });

  it("keeps frozen seed across later goal/rate revisions and isolates seeds per account", async () => {
    const { energy, weights } = history("u1", 1850), weighIns = vi.fn(async () => weights);
    vi.mocked(estimateExpenditure).mockClear();
    const one = await runEstimate(db({ user_settings: [profile("u1")],
      target_profiles: [revision("u1")], daily_energy: energy }), "u1", AS_OF, { weighIns });
    const two = await runEstimate(db({ user_settings: [profile("u1")],
      target_profiles: [revision("u1"), revision("u1", { id: "u1-r2", rev: 2,
        effective_from: "2026-09-01", goal: "lose_fat", goal_rate_bp_week: -50 })],
      daily_energy: energy }), "u1", AS_OF, { weighIns });
    const inputs = vi.mocked(estimateExpenditure).mock.calls.map(([i]) => i);
    expect([two, inputs.length, inputs[1], Object.keys(inputs[0]).sort()]).toEqual([
      one, 2, inputs[0], ["activityContext", "asOf", "bmrKcal", "intake", "marksStartedOn", "seedKcal", "weighIns"]]);

    const a = history("ua", 2000), b = history("ub", 2000);
    const admin = db({ user_settings: [profile("ua"), profile("ub", { height_cm: 185, weight_kg: 95,
      sex: "male", activity_level: "active" })], target_profiles: [revision("ua")], daily_energy: [...a.energy, ...b.energy] });
    const weighPair = vi.fn(async (_a: unknown, user: string) => (user === "ua" ? a.weights : b.weights));
    vi.mocked(estimateExpenditure).mockClear();
    const firstA = await runEstimate(admin, "ua", AS_OF, { weighIns: weighPair });
    const firstB = await runEstimate(admin, "ub", AS_OF, { weighIns: weighPair });
    const againA = await runEstimate(admin, "ua", AS_OF, { weighIns: weighPair });
    expect(vi.mocked(estimateExpenditure).mock.calls.map(([i]) => [i.seedKcal, i.bmrKcal]))
      .toEqual([[1900, 1450], [2993, 1931], [1900, 1450]]);
    expect(firstA).toMatchObject({ seedSource: "revision" });
    expect(firstB).toMatchObject({ seedSource: "live_profile" });
    expect(againA).toEqual(firstA);
    expect(firstB.tdeeKcal).not.toBe(firstA.tdeeKcal);
  });
});
