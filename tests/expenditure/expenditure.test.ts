import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  blockedFrom, clause, ENGINE_VERSION, estimateExpenditure, isQualifiedDay, startingRange, toDayNumber,
  type ExpenditureInput, type IntakeDay, type WeighIn,
} from "@/lib/expenditure";
import { lineAt, theilSen } from "@/lib/expenditure-slope";
import { BASE_KG, BMR_KCAL, lcg, PRIOR_KCAL, replayScenario, SCENARIOS, steadyState, toScenarioDay, waterSwing }
  from "@/lib/expenditure.fixtures";
import { AS_OF, daysAgo, flat } from "./_fixtures";

const weighIns = (days: number): WeighIn[] =>
  Array.from({ length: days }, (_, i) => ({ date: daysAgo(days - i), kg: 57.5 - (days - i) * 0.005 }));
const intake = (days: number, kcal = 2100): IntakeDay[] =>
  Array.from({ length: days }, (_, i) => ({ date: daysAgo(days - i), kcal, energyCoverage: 1 }));
const input = (over: Partial<ExpenditureInput> = {}): ExpenditureInput =>
  ({ asOf: AS_OF, weighIns: weighIns(40), intake: intake(40), seedKcal: PRIOR_KCAL, bmrKcal: BMR_KCAL, ...over });
const age = (date: string) => toDayNumber(AS_OF) - toDayNumber(date);

describe("theilSen, lcg and fixtures", () => {
  it("recovers lines, resists spikes/typos, deduplicates days and rejects < 2 days", () => {
    const exact = theilSen(Array.from({ length: 28 }, (_, day) => ({ day, kg: 70 - 0.07 * day })))!;
    expect(exact.slopeKgPerDay).toBeCloseTo(-0.07, 10);
    expect(lineAt(exact, 27)).toBeCloseTo(70 - 0.07 * 27, 10);
    expect(exact).toMatchObject({ points: 28, spanDays: 27 });
    const spike = theilSen(Array.from({ length: 28 }, (_, day) => ({ day, kg: 70 + (day >= 25 ? 1.5 : 0) })))!;
    expect([Math.abs(spike.slopeKgPerDay) < 0.01, Math.abs(spike.slopeKgPerDay * 7700) < 80,
      theilSen([{ day: 3, kg: 70 }, { day: 3, kg: 71 }]), theilSen([]),
      theilSen([{ day: 0, kg: 70 }, { day: 0, kg: 72 }, { day: 10, kg: 72 }])!.slopeKgPerDay])
      .toEqual([true, true, null, null, 0]);
    const typo = Array.from({ length: 20 }, (_, day) => ({ day, kg: 60 + 0.02 * day }));
    typo[10] = { day: 10, kg: 6.0 };
    expect(theilSen(typo)!.slopeKgPerDay).toBeCloseTo(0.02, 3);
  });

  it("lcg is deterministic in [0,1) without Math.random; six 90d scenarios replay deterministically", () => {
    expect(Array.from({ length: 5 }, lcg(42))).toEqual(Array.from({ length: 5 }, lcg(42)));
    const stream = lcg(7);
    for (let i = 0; i < 500; i += 1) { const v = stream(); expect(v >= 0 && v < 1).toBe(true); }
    expect(readFileSync("lib/expenditure.fixtures.ts", "utf8")).not.toContain("Math.random");
    expect(SCENARIOS.map((s) => s.label)).toEqual([
      "steady state", "1.5 kg water swing over 3 days", "±0.8 kg on a 28-day cycle",
      "+250 kcal/day step", "+15 kcal/day/week ramp", "under-logging: 3 qualified days a week"]);
    SCENARIOS.forEach((s) => expect(s.intake.length).toBeGreaterThanOrEqual(90));
    expect(JSON.stringify(steadyState())).toBe(JSON.stringify(steadyState()));
    expect(waterSwing().weighIns.reduce((m, w) => Math.max(m, w.kg), 0) - BASE_KG).toBeCloseTo(1.5, 1);
    const runs = replayScenario(steadyState());
    expect([runs.length > 60, runs[0].result.status, runs.at(-1)?.result.status]).toEqual([true, "burn_in", "estimating"]);
  });
});

describe("estimateExpenditure — states, bounds, R3, blockedFrom and review fixes", () => {
  it("burn-in, persona day 0, R8 held windows and E2 starting gate", () => {
    const r = estimateExpenditure(input({ weighIns: weighIns(10), intake: intake(10) }));
    expect(r).toMatchObject({ status: "burn_in", phase: "starting", tdeeKcal: null, dataWeight: 0,
      weightTrendKg: null, proposalEligible: false, engineVersion: ENGINE_VERSION,
      reason: "Starting estimate — learning from your days, 10 of 14 counted" });
    expect({ tdeeLowKcal: r.tdeeLowKcal, tdeeHighKcal: r.tdeeHighKcal }).toEqual(startingRange(PRIOR_KCAL));
    expect(estimateExpenditure({ asOf: "2026-06-01", weighIns: [], intake: [], seedKcal: 1873, bmrKcal: 1338 }))
      .toMatchObject({ status: "burn_in", phase: "starting", tdeeKcal: null, tdeeLowKcal: 1590, tdeeHighKcal: 2150 });
    expect(estimateExpenditure(input({ intake: intake(40).map((d) =>
      (age(d.date) <= 7 && age(d.date) % 2 === 1 ? { ...d, kcal: 600, energyCoverage: 0.4 } : d)) })))
      .toMatchObject({ status: "estimating", phase: "adaptive", proposalEligible: true });
    const stale = estimateExpenditure(input({ weighIns: weighIns(60),
      intake: intake(60).map((d) => (age(d.date) <= 30 ? { ...d, kcal: 600, energyCoverage: 0.4 } : d)) }));
    expect([["held", "burn_in"].includes(stale.status), stale.proposalEligible]).toEqual([true, false]);
    const thin = estimateExpenditure(input({ weighIns: weighIns(40).filter((w) => age(w.date) > 10 || age(w.date) % 4 === 0) }));
    expect(["held", "estimating"]).toContain(thin.status);
    if (thin.status === "held") expect([/Holding the last estimate/.test(thin.reason ?? ""), thin.tdeeKcal !== null]).toEqual([true, true]);
    const empty = estimateExpenditure(input({ weighIns: [], intake: intake(20) }));
    expect(empty).toMatchObject({ status: "burn_in", phase: "starting", tdeeKcal: null,
      proposalEligible: false, reason: "Starting estimate — 0 of 6 weigh-in days in the last 14" });
    expect({ tdeeLowKcal: empty.tdeeLowKcal, tdeeHighKcal: empty.tdeeHighKcal }).toEqual(startingRange(PRIOR_KCAL));
    expect(estimateExpenditure(input({ weighIns: weighIns(40).filter((w) => age(w.date) % 7 === 0) })))
      .toMatchObject({ status: "burn_in", tdeeKcal: null });
    const held = estimateExpenditure(input({ weighIns: weighIns(90).filter((w) => age(w.date) > 60), intake: intake(90) }));
    expect([held.status, held.phase, held.tdeeKcal !== null, /^Holding the starting estimate/.test(held.reason ?? "")])
      .toEqual(["held", "provisional", true, true]);
  });

  it("estimating, BMR bounds, R3 marks, blockedFrom, review fixes 3/5/6 and clause", () => {
    const r = estimateExpenditure(input());
    expect(r).toMatchObject({ status: "estimating", phase: "adaptive", intakeCompleteness: 1, weighInCompleteness: 1,
      qualifiedDays: 28, weighInCount: 28, proposalEligible: true, reviewFlag: null, reason: null });
    expect((r.tdeeKcal as number) % 10).toBe(0);
    expect(r.weightTrendKg).toBeCloseTo(57.495, 2);
    expect(r.confidence).toBeCloseTo(r.dataWeight, 10);
    expect(estimateExpenditure(input())).toEqual(r);
    expect(estimateExpenditure(input({ intake: intake(40, 6000) }))).toMatchObject({
      reviewFlag: "bmr_bounds", tdeeKcal: Math.round((2.2 * BMR_KCAL) / 10) * 10, proposalEligible: false });
    const low = estimateExpenditure(input({ intake: intake(40, 1200), seedKcal: 1300 }));
    expect([low.reviewFlag, (low.tdeeKcal as number) >= Math.round((0.9 * BMR_KCAL) / 10) * 10]).toEqual(["bmr_bounds", true]);
    const high = estimateExpenditure(input({ intake: intake(40, 3000) }));
    expect([high.reviewFlag, high.tdeeKcal !== null]).toEqual([null, true]);
    const m1 = daysAgo(5), m2 = daysAgo(20);
    expect(estimateExpenditure(input({ marksStartedOn: m1, intake: intake(40).map((d) =>
      toDayNumber(d.date) >= toDayNumber(m1) ? { ...d, energyCoverage: 0.2, userMarkedComplete: true } : d) }))
      .qualifiedDays).toBe(28);
    expect(estimateExpenditure(input({ marksStartedOn: m2, intake: intake(40).map((d) =>
      toDayNumber(d.date) >= toDayNumber(m2) ? { ...d, userMarkedComplete: false } : d) }))
      .qualifiedDays).toBeLessThan(28);
    const reason = "Fat floor needs +210 kcal, above the 150 kcal weekly step";
    expect(blockedFrom(r, reason)).toMatchObject({ status: "blocked", reason,
      tdeeKcal: r.tdeeKcal, confidence: r.confidence, dataWeight: r.dataWeight });
    const eligible = replayScenario(flat("steady", 31, 2000), { seedKcal: 2000, bmrKcal: 1400 })
      .find((run) => run.result.proposalEligible);
    expect(eligible).toBeDefined();
    expect(blockedFrom(eligible!.result, "floor")).toMatchObject({ status: "blocked", proposalEligible: false });
    expect(toScenarioDay(replayScenario(flat("steady", 32, 2000), { seedKcal: 2000, bmrKcal: 1400 })
      .find((run) => run.result.proposalEligible)!.date)).toBeLessThanOrEqual(40);
    expect([
      isQualifiedDay({ date: "2026-09-01", kcal: Number.NaN, energyCoverage: 1, userMarkedComplete: true }, "2026-09-10"),
      isQualifiedDay({ date: "2026-09-01", kcal: 2000, energyCoverage: Number.NaN }, "2026-09-10"),
      clause("Weigh-ins cover 19 of 24 days"), clause("3 of 10 counted days in the last 14"), clause(null),
    ]).toEqual([false, false, "weigh-ins cover 19 of 24 days", "3 of 10 counted days in the last 14", ""]);
  });
});
