import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ENGINE_VERSION, estimateExpenditure, isQualifiedDay } from "@/lib/expenditure";
import { HELD_WITHOUT_PROFILE_REASON, latestEstimate, runEstimate, timeZoneFor } from "@/lib/server/expenditure";
import { eatenSlotIds, intakeDays } from "@/lib/server/expenditure-intake";
import { activityCtx, AS_OF, daysAgo, EXP2_NULLS, withEnv } from "./_fixtures";
import { fakeDb, type Row } from "./_harness";

vi.mock("@/lib/expenditure", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/expenditure")>()),
  estimateExpenditure: vi.fn((await importOriginal<typeof import("@/lib/expenditure")>()).estimateExpenditure),
}));
const PROFILE: Row = { sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 60,
  body_fat_pct: null, activity_level: "moderate", time_zone: "America/Denver" };
const totalsRows = (days: number): Row[] => Array.from({ length: days }, (_, i) => {
  const local_date = daysAgo(days - i);
  return [{ local_date, nutrient_code: "energy_kcal", amount: 2100, coverage: 1 },
    { local_date, nutrient_code: "protein", amount: 135, coverage: 1 }];
}).flat();
const adminWith = (rows: Row[], estimates: Row[] = [], settings: Row | null = null,
  markedDates: string[] = [], planDays?: Row[], logs: Row[] = []) => fakeDb({
  daily_energy: rows.filter((r) => r.nutrient_code === undefined || r.nutrient_code === "energy_kcal")
    .map(({ nutrient_code: _code, ...row }) => row),
  user_settings: settings ? [settings] : [], expenditure_estimates: estimates, log_entries: logs,
  plan_days: planDays ?? markedDates.map((d) => ({ local_date: d, day_complete_at: `${d}T21:00:00Z` })),
});
const series = (from: number, to: number, step: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => ({ date: daysAgo(from - i), kg: 57.5 - (from - i) * step }));
const weighIns = vi.fn(async () => series(40, 1, 0.004));
const activityDays = vi.fn(async () => Array.from({ length: 35 }, (_, i) => ({
  local_date: daysAgo(35 - i), steps: 35 - i <= 7 ? 4_000 : 8_000, active_kcal: 300, sleep_minutes: null,
  body_mass_kg: null, resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {} })));
const rpcRow = (rpc: ReturnType<typeof vi.fn>) => rpc.mock.calls[0][1].p_row;
const lastEst = () => vi.mocked(estimateExpenditure).mock.calls.at(-1)![0];

describe("runEstimate, seeds, latestEstimate and intakeDays (A155)", () => {
  it("upserts daily_energy, honors TZ fallback, port check, marks and R8 gaps", async () => {
    const { admin, rpc } = adminWith(totalsRows(40), [], PROFILE);
    const res = await runEstimate(admin, "u1", AS_OF, { weighIns, activityDays, timeZone: "America/Denver" });
    expect([res.status, res.engineVersion, rpc.mock.calls[0][0], rpc.mock.calls[0][1].p_user_id])
      .toEqual(["estimating", ENGINE_VERSION, "upsert_expenditure_estimate", "u1"]);
    expect(rpcRow(rpc)).toMatchObject({ local_date: AS_OF, status: "estimating", engine_version: ENGINE_VERSION,
      learning_days_remaining: 0, phase: "adaptive", seed_source: "live_profile", activity_context: expect.objectContaining({
        band: "lower", timeZone: "America/Denver", smoothing: "base", targetAdjustmentKcal: 0 }) });
    await withEnv({ HEALTH_TZ: "America/Chicago" }, async () => {
      await expect(timeZoneFor(adminWith([], [], { time_zone: "America/Denver" }).admin, "u1")).resolves.toBe("America/Denver");
      await expect(timeZoneFor(adminWith([], [], { time_zone: "Not/A_Time_Zone" }).admin, "u1")).resolves.toBe("America/Chicago");
      const fb = adminWith(totalsRows(40), [], PROFILE);
      await runEstimate(fb.admin, "u1", AS_OF, { weighIns, activityDays, timeZone: "Not/A_Time_Zone" });
      expect(rpcRow(fb.rpc).activity_context.timeZone).toBe("America/Chicago");
    });
    await withEnv({ HEALTH_TZ: "Also/Invalid" }, async () => {
      await expect(timeZoneFor(adminWith([], [], {}).admin, "u1")).resolves.toBe("UTC");
    });
    await expect(runEstimate(adminWith(totalsRows(40), [], PROFILE).admin, "u1", AS_OF)).rejects.toMatchObject({ status: 503 });
    const noEnergy = adminWith(totalsRows(40).filter((r) => r.nutrient_code !== "energy_kcal"), [], PROFILE);
    await runEstimate(noEnergy.admin, "u1", AS_OF, { weighIns });
    expect(rpcRow(noEnergy.rpc).status).toBe("burn_in");
    const md = daysAgo(5), marked = adminWith(totalsRows(40).map((r) =>
      r.local_date === md && r.nutrient_code === "energy_kcal" ? { ...r, coverage: 0.2 } : r), [], PROFILE, [md]);
    await runEstimate(marked.admin, "u1", AS_OF, { weighIns });
    expect(rpcRow(marked.rpc).status).not.toBe("burn_in");
    const gapRows = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => ({
      local_date: daysAgo(from - i), nutrient_code: "energy_kcal", amount: 2100, coverage: 1 }));
    const shortGap = await runEstimate(adminWith(gapRows(80, 21), [], PROFILE).admin, "u1", AS_OF,
      { weighIns: async () => series(80, 21, 0.001) });
    const longGap = await runEstimate(adminWith(gapRows(226, 202), [], PROFILE).admin, "u1", AS_OF,
      { weighIns: async () => series(226, 202, 0) });
    expect([shortGap.status, shortGap.tdeeKcal !== null, longGap.dataWeight > 0]).toEqual(["held", true, true]);
    expect(longGap).toMatchObject({ status: "held", phase: "provisional", tdeeKcal: 1850, proposalEligible: false });
  });

  it("holds without profile, seeds 1,320/1,848, reads selected energy, drops null days, no constants", async () => {
    const fresh = adminWith(totalsRows(40), [], null);
    expect(await runEstimate(fresh.admin, "u1", AS_OF, { weighIns })).toMatchObject({
      status: "held", tdeeKcal: null, confidence: 0, reason: HELD_WITHOUT_PROFILE_REASON });
    expect(rpcRow(fresh.rpc)).toMatchObject({ status: "held", tdee_kcal: null, reason: HELD_WITHOUT_PROFILE_REASON });
    const walk = adminWith(totalsRows(40), [{ local_date: "2026-09-10", status: "estimating", tdee_kcal: 2050 }], null);
    expect(await runEstimate(walk.admin, "u1", AS_OF, { weighIns })).toMatchObject({
      status: "held", tdeeKcal: null, reason: HELD_WITHOUT_PROFILE_REASON, learningDaysRemaining: 21 });
    expect(walk.rpc).toHaveBeenCalledOnce();
    vi.mocked(estimateExpenditure).mockClear();
    const res = await runEstimate(adminWith(totalsRows(40), [], PROFILE).admin, "u1", AS_OF, { weighIns });
    expect([res.status, res.tdeeKcal! >= 1660 && res.tdeeKcal! <= 2200]).toEqual(["estimating", true]);
    expect(lastEst()).toMatchObject({ bmrKcal: 1320, seedKcal: 1848 });
    await runEstimate(adminWith([{ local_date: "2026-09-10", amount: 180, items_with_value: 2, items_total: 2,
      coverage: 1, reported_items: 1, calculated_items: 1 }], [], PROFILE).admin, "u1", AS_OF, { weighIns });
    expect(lastEst().intake).toEqual([{ date: "2026-09-10", kcal: 180, energyCoverage: 1, userMarkedComplete: false }]);
    await runEstimate(adminWith([
      { local_date: "2026-09-09", amount: null, items_with_value: 0, items_total: 3, coverage: 0, reported_items: 0, calculated_items: 0 },
      { local_date: "2026-09-10", amount: 80, items_with_value: 1, items_total: 1, coverage: 1, reported_items: 0, calculated_items: 1 },
    ], [], PROFILE, ["2026-09-09"]).admin, "u1", AS_OF, { weighIns });
    expect(lastEst().intake.map((d) => [d.date, d.kcal])).toEqual([["2026-09-10", 80]]);
    expect(readFileSync("lib/server/expenditure.ts", "utf8")).not.toMatch(/PRIOR_KCAL|BMR_KCAL|2130|1372/);
  });

  it("latestEstimate maps rows and intakeDays excludes unlogged/deleted-log eaten slots", async () => {
    await expect(latestEstimate(adminWith([], [], PROFILE).admin, "u1")).resolves.toMatchObject({
      status: "burn_in", tdeeKcal: null, weightTrendKg: null, qualifiedDays: 0, weighInCount: 0, engineVersion: ENGINE_VERSION });
    await expect(latestEstimate(adminWith([], [], null).admin, "u1")).resolves.toMatchObject({
      status: "held", tdeeKcal: null, reason: HELD_WITHOUT_PROFILE_REASON, profileTdeeKcal: null, learningDaysRemaining: 21 });
    const ctx = activityCtx({ asOf: "2026-09-10", timeZone: "UTC", currentStepsAvg: 8_000, currentDays: 7,
      baselineDays: 28, deviationPct: 0, band: "usual", activeKcal7dAvg: null, activeKcalDays: 0, residualKcal: 80, smoothing: "base" });
    await expect(latestEstimate(adminWith([], [{ local_date: "2026-09-10", status: "estimating", tdee_kcal: "2210",
      weight_trend_kg: "57.4", intake_completeness: "0.93", qualified_days: 19, weigh_in_count: 18, confidence: "0.88",
      reason: null, engine_version: ENGINE_VERSION, learning_days_remaining: 0, activity_context: ctx }]).admin, "u1"))
      .resolves.toEqual({ status: "estimating", localDate: "2026-09-10", tdeeKcal: 2210, weightTrendKg: 57.4,
        confidence: 0.88, intakeCompleteness: 0.93, qualifiedDays: 19, weighInCount: 18, reason: null,
        engineVersion: ENGINE_VERSION, profileTdeeKcal: null, learningDaysRemaining: 0, activityContext: ctx, ...EXP2_NULLS });
    const legacy = await latestEstimate(adminWith([], [{ local_date: "2026-09-10", status: "burn_in", tdee_kcal: null,
      weight_trend_kg: null, intake_completeness: "0.4", qualified_days: 8, weigh_in_count: 5, confidence: "0.3",
      reason: "Learning your numbers — 8 of 21 days", engine_version: "exp-1.0.0", learning_days_remaining: null,
      activity_context: null }]).admin, "u1");
    expect([legacy.learningDaysRemaining, "learningDaysRemaining" in legacy]).toEqual([undefined, false]);
    await expect(latestEstimate(adminWith([], [], { sex: "female", birth_year: new Date().getUTCFullYear() - 36, height_cm: 165, weight_kg: 60,
      body_fat_pct: null, activity_level: "moderate" }).admin, "u1"))
      .resolves.toMatchObject({ status: "burn_in", profileTdeeKcal: 1806, learningDaysRemaining: 21 });

    const mark = (eaten_at: string | null) => ({ eaten_at, changed_at: "2026-09-10T12:00:00Z" });
    const energy = ["2026-09-08", "2026-09-09", "2026-09-10"].map((local_date) => ({
      local_date, amount: 1050, items_with_value: 3, items_total: 3, coverage: 1, reported_items: 3, calculated_items: 0 }));
    const read = (planDays: Row[], logs: Row[]) =>
      intakeDays(adminWith(energy, [], null, [], planDays, logs).admin, "u1", "2026-09-01", AS_OF);
    const recipe = await read([{ local_date: "2026-09-10", day_complete_at: null,
      eaten_slots: { "meal-2": mark("2026-09-10T12:00:00Z") } }], []);
    const kept = await read([{ local_date: "2026-09-09", day_complete_at: "2026-09-09T21:00:00Z",
      eaten_slots: { "meal-1": mark("2026-09-09T08:00:00Z"), "meal-2": mark(null) } }],
    [{ local_date: "2026-09-09", slot: "meal-1", deleted_at: null }]);
    expect([(await read([{ local_date: "2026-09-09", day_complete_at: "2026-09-09T21:00:00Z",
      eaten_slots: { "meal-1": mark("2026-09-09T08:00:00Z"), "meal-2": mark("2026-09-09T12:00:00Z") } }],
    [{ local_date: "2026-09-09", slot: "meal-3", deleted_at: null }])).map((d) => d.date),
    recipe.map((d) => d.date), recipe.every((d) => isQualifiedDay(d, AS_OF)), kept.length,
    (await read([{ local_date: "2026-09-09", day_complete_at: null, eaten_slots: { "meal-1": mark("2026-09-09T08:00:00Z") } }],
      [{ local_date: "2026-09-09", slot: "meal-1", deleted_at: "2026-09-09T09:00:00Z" }])).map((d) => d.date).includes("2026-09-09"),
    eatenSlotIds({ "meal-1": mark("2026-09-09T08:00:00Z"), "meal-2": mark(null) }),
    eatenSlotIds(null), eatenSlotIds([])]).toEqual([["2026-09-08", "2026-09-10"], ["2026-09-08", "2026-09-09"],
      true, 3, false, ["meal-1"], [], []]);
    expect(kept.find((d) => d.date === "2026-09-09")).toMatchObject({ kcal: 1050, userMarkedComplete: true });
  });
});
