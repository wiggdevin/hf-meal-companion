import { describe, expect, it } from "vitest";
import { intakeErrorScenarios, replayScenario, START_DATE, toScenarioDay } from "@/lib/expenditure.fixtures";
import { dayDelta, flat } from "./_fixtures";

const scenarios = intakeErrorScenarios();
type Key = keyof typeof scenarios;
const runs = Object.fromEntries(Object.entries(scenarios).map(([k, s]) =>
  [k, replayScenario(s, { marksStartedOn: k === "falseComplete" || k === "incompleteControl" ? START_DATE : null })])) as
  Record<Key, ReturnType<typeof replayScenario>>;
const mature = (k: Key) => runs[k].filter((r) => toScenarioDay(r.date) >= 42);
const on = (k: Key, day: number) => dayDelta(runs[k], day);

describe("offline intake-error propagation — numerical limits, not clinical validation", () => {
  it("separates logging bias and false complete marks from tissue mass", () => {
    const biased = flat("biased log", 3001, 2130, { days: 3, loggedIntake: (_d, e) => e * 0.85 });
    expect([biased.intake.map((d) => d.kcal), biased.weighIns.map((d) => d.kg)])
      .toEqual([[1811, 1811, 1811], [57.6, 57.6, 57.6]]);
    const marked = flat("false mark", 3002, 2130, { days: 1, loggedIntake: () => 1600,
      energyCoverage: () => 0.75, userMarkedComplete: () => true });
    expect([marked.intake, marked.weighIns[0].kg]).toEqual([
      [{ date: "2026-06-01", kcal: 1600, energyCoverage: 0.75, userMarkedComplete: true }], 57.6]);
  });

  it("reproduces probes, propagates constant −15 % bias and omitted fat without blocking", () => {
    expect(intakeErrorScenarios()).toEqual(scenarios);
    for (const s of Object.values(scenarios)) {
      expect([s.weighIns.length, s.weighIns.every((r) => r.kg === 57.6)]).toEqual([120, true]);
    }
    expect(new Set(scenarios.randomError.intake.map((d) => d.kcal)).size).toBeGreaterThan(1);
    expect([mature("control").length,
      mature("control").every((r) => r.result.tdeeKcal === 2130 && r.result.proposalEligible)]).toEqual([79, true]);
    expect(scenarios.constantBias.intake.every((d) => d.kcal === 1811)).toBe(true);
    for (const { result } of mature("constantBias")) {
      expect(result).toMatchObject({ tdeeKcal: 1810, proposalEligible: true, reviewFlag: null });
      expect(result.tdeeKcal! - 2130).toBe(-320);
    }
    expect(runs.constantBias.filter((r) => toScenarioDay(r.date) < 39).every((r) => !r.result.proposalEligible)).toBe(true);
    expect(scenarios.omittedFat.intake.every((d) => d.kcal === 2010)).toBe(true);
    for (const { result } of mature("omittedFat")) expect(result).toMatchObject({ tdeeKcal: 2010, proposalEligible: true });
  });

  it("method switch steps −320 kcal (day 59 blocked); random error stays in ±125/±5", () => {
    expect([scenarios.methodSwitch.intake.slice(0, 45).every((d) => d.kcal === 2130),
      scenarios.methodSwitch.intake.slice(45).every((d) => d.kcal === 1811), on("methodSwitch", 45).tdeeKcal])
      .toEqual([true, true, 2130]);
    for (const { date, result } of mature("methodSwitch")) {
      expect(result.tdeeKcal).not.toBeNull();
      expect([result.tdeeKcal! - 2130 >= -320 && result.tdeeKcal! - 2130 <= 0, result.proposalEligible])
        .toEqual([true, toScenarioDay(date) !== 59]);
    }
    expect(on("methodSwitch", 59).reason).toContain("disagree");
    for (const { result } of runs.methodSwitch.filter((r) => toScenarioDay(r.date) >= 73)) {
      expect(result).toMatchObject({ tdeeKcal: 1810, proposalEligible: true });
    }
    expect(scenarios.randomError.intake.every((d) => Math.abs(d.kcal - 2130) <= 120)).toBe(true);
    for (const { date, result } of mature("randomError")) {
      const day = toScenarioDay(date);
      const mean = scenarios.randomError.intake.slice(day - 28, day).reduce((sum, r) => sum + r.kcal, 0) / 28;
      expect(result.tdeeKcal).not.toBeNull();
      expect([Math.abs(result.tdeeKcal! - 2130) <= 125, Math.abs(result.tdeeKcal! - mean) <= 5, result.proposalEligible])
        .toEqual([true, true, true]);
    }
  });

  it("false completeness admits 24 omitted days and biases mature TDEE by 110–130 kcal", () => {
    expect([scenarios.falseComplete.intake.filter((d) => d.kcal === 1530).length,
      scenarios.falseComplete.intake.every((d) => d.userMarkedComplete)]).toEqual([24, true]);
    for (const { date, result } of mature("falseComplete")) {
      expect(result).toMatchObject({ qualifiedDays: 28, proposalEligible: true });
      expect(result.tdeeKcal).not.toBeNull();
      expect(result.tdeeKcal! - 2130 >= -130 && result.tdeeKcal! - 2130 <= -110).toBe(true);
      const honest = on("incompleteControl", toScenarioDay(date));
      expect([[22, 23].includes(honest.qualifiedDays), honest.tdeeKcal, honest.proposalEligible]).toEqual([true, 2130, true]);
    }
  });
});
