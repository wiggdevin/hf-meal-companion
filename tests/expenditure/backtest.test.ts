import { describe, expect, it, vi } from "vitest";
import * as fixtures from "@/lib/expenditure.fixtures";
import {
  BASE_TDEE, cycleSwing, intakeErrorScenarios, rampUp, replayScenario as replay, SCENARIOS, START_DATE,
  steadyState, toScenarioDay, trainingStep, underLogging, waterSwing, waterSwingControl, type Scenario,
} from "@/lib/expenditure.fixtures";
import { dayDelta } from "./_fixtures";

/** Re-declared from spec (scripts/backtest-estimator.ts asserts agreement). */
export const ARTEFACT_MAX_KCAL = 60, STEP_MIN_MOVE_KCAL = 200, STEP_WITHIN_DAYS = 28, RAMP_MAX_KCAL = 120;
const replays = new Map<string, ReturnType<typeof replay>>();
const replayScenario = (s: Scenario, opts: Parameters<typeof replay>[1] = {}) => {
  const key = JSON.stringify([s, opts]), hit = replays.get(key) ?? replay(s, opts);
  replays.set(key, hit); return hit;
};
const control = replayScenario(steadyState());
const maxAbsDeviation = (runs: ReturnType<typeof replayScenario>, against = control) =>
  runs.reduce((worst, r) => {
    const b = against.find((x) => x.date === r.date)?.result;
    return b?.tdeeKcal != null && r.result.tdeeKcal != null ? Math.max(worst, Math.abs(r.result.tdeeKcal - b.tdeeKcal)) : worst;
  }, 0);

describe("claims 1–3, 6, 12 — artefacts, cycle, under-logging, step and ramp", () => {
  it("1a: water swing stays < 60 kcal and never eligible without matched control", () => {
    const runs = replayScenario(waterSwing()), matched = replayScenario(waterSwingControl());
    expect(maxAbsDeviation(runs, matched)).toBeLessThan(ARTEFACT_MAX_KCAL);
    expect(runs.filter((r, i) => r.result.proposalEligible && !matched[i].result.proposalEligible)).toEqual([]);
  });

  it("1b/6: 28-day cycle range holds truth on day 42; eligible nights within 28 d stay <= 75", () => {
    const runs = replayScenario(cycleSwing()), d42 = dayDelta(runs, 42);
    expect([d42.tdeeLowKcal !== null && d42.tdeeLowKcal <= BASE_TDEE,
      d42.tdeeHighKcal !== null && d42.tdeeHighKcal >= BASE_TDEE]).toEqual([true, true]);
    const elig = runs.filter((r) => r.result.proposalEligible);
    for (let i = 0; i < elig.length; i += 1) {
      for (let j = i + 1; j < elig.length; j += 1) {
        if (Math.abs(toScenarioDay(elig[i].date) - toScenarioDay(elig[j].date)) > 28) continue;
        const ti = (elig[i].result.tdeeKcal as number) - BASE_TDEE, tj = (elig[j].result.tdeeKcal as number) - BASE_TDEE;
        if (Math.sign(ti) !== Math.sign(tj) && ti !== 0 && tj !== 0) expect(Math.abs(ti) + Math.abs(tj)).toBeLessThanOrEqual(75);
      }
    }
  }, 20_000);

  it("2, 3a, 3b/12: under-logging holds, step >= 200 in 28 d, ramp stays < 120", () => {
    const under = replayScenario(underLogging()), after90 = under.filter((r) => toScenarioDay(r.date) >= 90);
    expect(under.filter((r) => toScenarioDay(r.date) < 80 && r.result.status === "estimating").at(-1)?.result.tdeeKcal).not.toBeNull();
    const held = after90.filter((r) => r.result.status === "held"), val = held[0].result.tdeeKcal;
    expect([after90.length > 0, dayDelta(under, 119).status, held.length > 0,
      held.every((r) => r.result.tdeeKcal === val), after90.some((r) => r.result.status === "burn_in"), val])
      .toEqual([true, "held", true, true, false, under.filter((r) => r.result.status === "estimating").at(-1)?.result.tdeeKcal]);
    const step = replayScenario(trainingStep());
    const at60 = dayDelta(step, 60).tdeeKcal as number, at88 = dayDelta(step, 60 + STEP_WITHIN_DAYS).tdeeKcal as number;
    expect([at60 !== null, at88 !== null, at88 - at60 >= STEP_MIN_MOVE_KCAL]).toEqual([true, true, true]);
    for (const r of replayScenario(rampUp())) {
      if (!r.result.proposalEligible || r.result.tdeeKcal === null) continue;
      const day = toScenarioDay(r.date);
      expect(Math.abs(r.result.tdeeKcal - (BASE_TDEE + (day >= 60 ? ((day - 60) * 15) / 7 : 0)))).toBeLessThan(RAMP_MAX_KCAL);
    }
  });
});

describe("§4.3 bounds — exit-record script agrees and renders without re-simulating", () => {
  it("matches scripts/backtest-estimator.ts bounds and renders supplied evidence", async () => {
    const script = await import("../../scripts/backtest-estimator");
    const { ENGINE_VERSION } = await import("@/lib/expenditure");
    expect([script.ARTEFACT_MAX_KCAL, script.STEP_MIN_MOVE_KCAL, script.STEP_WITHIN_DAYS, script.RAMP_MAX_KCAL,
      script.recordPath("2026-11-14")]).toEqual([ARTEFACT_MAX_KCAL, STEP_MIN_MOVE_KCAL, STEP_WITHIN_DAYS, RAMP_MAX_KCAL,
      `docs/evals/2026-11-14-${ENGINE_VERSION}-backtest.md`]);
    const errors = intakeErrorScenarios();
    const evidence = {
      scenarios: SCENARIOS.map((s) => ({ label: s.label, runs: replayScenario(s) })),
      waterControl: replayScenario(waterSwingControl()),
      intakeErrors: (["constantBias", "methodSwitch", "randomError", "omittedFat", "falseComplete"] as const)
        .map((k) => ({ label: errors[k].label,
          runs: replayScenario(errors[k], { marksStartedOn: k === "falseComplete" ? START_DATE : null }) })),
    };
    const noReplay = vi.spyOn(fixtures, "replayScenario").mockImplementation(() => {
      throw new Error("report rendering replayed the engine instead of using supplied evidence");
    });
    let record: string;
    try { record = script.renderRecord("2026-11-14", evidence); } finally { noReplay.mockRestore(); }
    for (const t of [`Engine \`${ENGINE_VERSION}\``, "| constant −15 % logged intake | 1810 | -320 |",
      "| −15 % logging bias from day 45 | 1810 | -320 |", "| 120 kcal/day cooking fat omitted | 2010 | -120 |",
      "not clinical validation"]) expect(record).toContain(t);
  });
});
