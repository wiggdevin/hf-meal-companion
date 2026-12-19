import { describe, expect, it } from "vitest";
import { estimateExpenditure, isQualifiedDay, toDayNumber, type IntakeDay } from "@/lib/expenditure";
import { cycleAwareSlope } from "@/lib/expenditure-cycle";
import { buildScenario, replayScenario, toScenarioDay, trainingStep, underLogging, waterSwing, waterSwingControl }
  from "@/lib/expenditure.fixtures";
import { dayDelta, flat, sine } from "./_fixtures";

const T = 2130;
const badEligible = (runs: ReturnType<typeof replayScenario>, truth: (d: number) => number) =>
  runs.filter((r) => r.result.proposalEligible && r.result.tdeeKcal !== null
    && Math.abs(r.result.tdeeKcal - truth(toScenarioDay(r.date))) > 150).length;

describe("acceptances 1–5 — day 0, flat, wrong seeds, known loss, water swing", () => {
  it("AC 1–2: persona day 0 and flat 2,000 kcal converging by day 42", () => {
    expect(estimateExpenditure({ asOf: "2026-06-01", weighIns: [], intake: [], seedKcal: 1873, bmrKcal: 1338 }))
      .toMatchObject({ status: "burn_in", phase: "starting", tdeeKcal: null, tdeeLowKcal: 1590, tdeeHighKcal: 2150 });
    const d42 = dayDelta(replayScenario(flat("flat-2000", 9001, 2000), { seedKcal: 1873, bmrKcal: 1338 }), 42);
    expect([d42.dataWeight, d42.tdeeKcal !== null,
      Math.abs((d42.tdeeKcal as number) - (d42.observedLongKcal as number)) <= 10,
      Math.abs((d42.tdeeKcal as number) - 2000) <= 80]).toEqual([1, true, true, true]);
  });

  it.each([["low-seed", 9002, 1500], ["high-seed", 9003, 2500]] as const)(
    "AC 3: %s (±25 % seed) lands <= 60 kcal from 2,000 by day 50", (label, seed, seedKcal) => {
      expect(Math.abs((dayDelta(replayScenario(flat(label, seed, 2000), { seedKcal, bmrKcal: 1338 }), 50)
        .tdeeKcal as number) - 2000)).toBeLessThanOrEqual(60);
    });

  it("AC 4–5: known loss within ±60 and water swing < 60 vs matched control", () => {
    const d42 = dayDelta(replayScenario(flat("known-loss", 9004, 2350, { intake: () => 1800 }),
      { seedKcal: 2350, bmrKcal: 1338 }), 42);
    expect([d42.tdeeKcal !== null, Math.abs((d42.tdeeKcal as number) - 2350) <= 60]).toEqual([true, true]);
    const runs = replayScenario(waterSwing()), ctrl = replayScenario(waterSwingControl());
    runs.forEach((r, i) => {
      if (r.result.tdeeKcal !== null && ctrl[i].result.tdeeKcal !== null) {
        expect(Math.abs(r.result.tdeeKcal - ctrl[i].result.tdeeKcal)).toBeLessThan(60);
      }
    });
    expect(runs.filter((r, i) => r.result.proposalEligible && !ctrl[i].result.proposalEligible)).toEqual([]);
  });
});

describe("acceptance 6 & GPT-6 Sol fluid-cycle regressions (exp-3.1.0)", () => {
  it.each([[1.2, 28], [0.8, 33]] as const)("±%s kg, %s-day cycle: <= 4 %% / <= 150 eligible", (amp, period) => {
    for (let phase = 0; phase < period; phase += 4) {
      const runs = replayScenario(buildScenario({ label: `cycle-${period}-${phase}`, seed: 9010 + phase,
        tdee: () => T, intake: () => T, artefactKg: sine(amp, period, phase) }), { seedKcal: 1873, bmrKcal: 1338 });
      const d42 = dayDelta(runs, 42);
      expect([Math.abs((dayDelta(runs, 70).fluidCycleDays ?? 0) - period) <= 2,
        (d42.tdeeLowKcal as number) <= T, (d42.tdeeHighKcal as number) >= T]).toEqual([true, true, true]);
      for (const r of runs) {
        if (r.result.tdeeKcal === null) continue;
        if (toScenarioDay(r.date) >= 42) expect(Math.abs(r.result.tdeeKcal - T), `${r.date} p${phase}`).toBeLessThanOrEqual(0.04 * T);
        if (r.result.proposalEligible) expect(Math.abs(r.result.tdeeKcal - T), r.date).toBeLessThanOrEqual(150);
      }
    }
  }, 60_000);

  it("invents no cycle on flat noisy data, never revives stale intake, and guards regressions", () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const pts = buildScenario({ label: `flat-${seed}`, seed: 1200 + seed, tdee: () => T, intake: () => T })
        .weighIns.map((w) => ({ day: toDayNumber(w.date), kg: w.kg })).slice(-56);
      expect(cycleAwareSlope(pts, pts.at(-1)!.day)?.periodDays ?? null).toBeNull();
    }
    const stale = replayScenario(buildScenario({ label: "stale", seed: 1, tdee: () => T,
      intake: (d) => (d >= 80 ? T - 1000 : T), logged: (d) => d < 80, artefactKg: sine(1, 28) }));
    expect([stale.filter((r) => toScenarioDay(r.date) >= 110)
      .every((r) => r.result.status !== "estimating" && r.result.fluidCycleDays === null), badEligible(stale, () => T)])
      .toEqual([true, 0]);
    for (const s of [
      buildScenario({ label: "drop", seed: 2, tdee: () => T, intake: () => T,
        artefactKg: (d) => (d < 70 ? 0 : d < 84 ? (-1.5 * (d - 70)) / 14 : -1.5) }),
      buildScenario({ label: "shift", seed: 3, tdee: () => T, intake: () => T, artefactKg: (d) => (d < 70 ? 0 : 1.5) }),
      buildScenario({ label: "diet", seed: 4, tdee: () => T, intake: (d) => (d < 70 ? T : T - 750) }),
      buildScenario({ label: "step-cycle", seed: 11, days: 140, tdee: () => T, intake: () => T,
        artefactKg: (d) => sine(1.2, 28)(d) + (d >= 85 ? 1.5 : 0) }),
    ]) expect(badEligible(replayScenario(s), () => T), s.label).toBe(0);
    const truth = (d: number) => (d < 60 ? T : T + 250);
    expect([
      replayScenario(buildScenario({ label: "cycle-step", seed: 5, tdee: truth, intake: () => T,
        artefactKg: sine(1.2, 28) })).filter((r) => r.result.proposalEligible
        && (r.result.tdeeKcal as number) > truth(toScenarioDay(r.date)) + 150).length,
      replayScenario(buildScenario({ label: "old-reading", seed: 12, days: 140, tdee: () => T, intake: () => T,
        weighed: (d) => d === 0 || d >= 100, artefactKg: sine(0.8, 28) }))
        .filter((r) => toScenarioDay(r.date) < 138 && r.result.proposalEligible).length,
    ]).toEqual([0, 0]);
    for (const r of replayScenario(flat("band", 13, T, { artefactKg: sine(1.2, 28) }))
      .filter((x) => toScenarioDay(x.date) >= 70)) {
      expect((r.result.tdeeHighKcal as number) - (r.result.tdeeLowKcal as number), r.date).toBeLessThanOrEqual(400);
    }
    for (const r of replayScenario(buildScenario({ label: "sparse", seed: 6, tdee: () => 2000, intake: () => 2000,
      weighed: (d) => d % 7 === 0 || d % 7 === 2 || d % 7 === 4 }), { seedKcal: 1500, bmrKcal: 1338 })
      .filter((x) => toScenarioDay(x.date) >= 50)) {
      expect(Math.abs((r.result.tdeeKcal as number) - 2000), r.date).toBeLessThanOrEqual(80);
    }
  }, 60_000);
});

describe("acceptances 7–11 and 14-equivalent", () => {
  it("AC 7–11 & 14-eq: step, under-logging, R3 marks, determinism, disagree, hold", () => {
    const step = replayScenario(trainingStep()), under = replayScenario(underLogging());
    const after90 = under.filter((r) => toScenarioDay(r.date) > 90);
    expect([(dayDelta(step, 88).tdeeKcal as number) - (dayDelta(step, 60).tdeeKcal as number) >= 200,
      under.filter((r) => toScenarioDay(r.date) < 80 && r.result.status === "estimating").at(-1)?.result.tdeeKcal,
      dayDelta(under, 119).status, dayDelta(under, 119).tdeeKcal,
      after90.filter((r) => r.result.status === "held").every((r) => r.result.tdeeKcal === 2110),
      Math.min(...after90.filter((r) => r.result.status === "estimating").map((r) => r.result.tdeeKcal as number))])
      .toEqual([true, 2140, "held", 2110, true, 2100]);
    const day = (date: string, over: Partial<IntakeDay> = {}): IntakeDay => ({ date, kcal: 2000, energyCoverage: 1, ...over });
    const inp = { asOf: "2026-09-11", weighIns: [{ date: "2026-08-01", kg: 60 }, { date: "2026-08-10", kg: 59.5 }],
      intake: [{ date: "2026-08-05", kcal: 2000, energyCoverage: 1 }], seedKcal: 2000, bmrKcal: 1400 };
    expect([isQualifiedDay(day("2026-06-20"), "2026-07-10", "2026-07-01"),
      isQualifiedDay(day("2026-07-05", { userMarkedComplete: false }), "2026-07-10", "2026-07-01"),
      isQualifiedDay(day("2026-07-05", { userMarkedComplete: true }), "2026-07-10", "2026-07-01"),
      estimateExpenditure(inp)]).toEqual([true, false, true, estimateExpenditure(inp)]);
    const dis = replayScenario(flat("disagreement", 9020, 2500, { tdee: (d) => (d >= 86 ? 2500 : 2100), days: 100 }));
    expect([dis.at(-1)?.result.proposalEligible, /disagree/.test(dis.at(-1)?.result.reason ?? "")]).toEqual([false, true]);
    const s = flat("adaptive-hold", 9100, 2100), asOf = "2026-07-31", cutoff = toDayNumber(asOf);
    const weighIns = s.weighIns.filter((w) => toDayNumber(w.date) < cutoff);
    const base = estimateExpenditure({ asOf, weighIns, seedKcal: 2100, bmrKcal: 1400,
      intake: s.intake.filter((d) => toDayNumber(d.date) < cutoff) });
    const held = estimateExpenditure({ asOf, weighIns, seedKcal: 2100, bmrKcal: 1400,
      intake: s.intake.map((d, i) => (i >= 32 && i < 60 ? { ...d, kcal: 600, energyCoverage: 0.3 } : d))
        .filter((d) => toDayNumber(d.date) < cutoff) });
    expect([base.status, base.tdeeKcal, held.status, held.tdeeKcal, (held.tdeeKcal as number) >= (base.tdeeKcal as number)])
      .toEqual(["estimating", 2100, "held", base.tdeeKcal, true]);
  });
});
