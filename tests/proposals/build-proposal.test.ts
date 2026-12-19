import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ProposalCard from "@/components/ProposalCard";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import type { TargetProfile } from "@/lib/api-types";
import { ENGINE_VERSION, type ExpenditureResult } from "@/lib/expenditure";
import { buildProposal, proposalActivitySentence } from "@/lib/proposal";
import { HELD_WITHOUT_PROFILE_REASON, heldWithoutProfile } from "@/lib/server/expenditure";
import { toSummary } from "@/lib/server/proposals";

const est = (over: Partial<ExpenditureResult> = {}): ExpenditureResult => ({
  status: "estimating", phase: "adaptive", tdeeKcal: 2200, tdeeLowKcal: 2050, tdeeHighKcal: 2350,
  dataWeight: 1, proposalEligible: true, reviewFlag: null, fluidCycleDays: null, observedShortKcal: 2210,
  observedLongKcal: 2200, weightTrendKg: 57.5, intakeAvgKcal: 2150, intakeCompleteness: 1, weighInCompleteness: 1,
  qualifiedDays: 21, weighInCount: 21, confidence: 1, reason: null, engineVersion: ENGINE_VERSION,
  learningDaysRemaining: 0, ...over,
});
const act = (over: Partial<TargetProfile> = {}): TargetProfile => ({
  id: "p1", user_id: "u1", effective_from: "2026-09-01", rev: 1, kcal_train: 2200, kcal_rest: 1750,
  authored_by: "user", mode: "grams", protein_g: 135, fat_g: 85, carb_g: 200, protein_pct: null, fat_pct: null,
  carb_pct: null, kcal_min: 1650, protein_g_min: 135, fat_g_min: 50, carb_g_min: 0, goal_rate_bp_week: 0,
  max_weekly_kcal_step: 150, notes: null, input_training_weekdays: [1, 3, 4, 5], ...over,
});
const bp = (e: Partial<ExpenditureResult> = {}, a: Partial<TargetProfile> = {}) =>
  buildProposal({ estimate: est(e), active: act(a) });
const derived = (weekdays: number[], kcal_rest: number) => ({
  kcal_train: 2042, kcal_rest, protein_g: 112, fat_g: 70, carb_g: 241, kcal_min: 1200,
  protein_g_min: 112, fat_g_min: 50, carb_g_min: 50, input_training_weekdays: weekdays,
});
const ctx = (over: Partial<ActivityContextV1> = {}): ActivityContextV1 => ({
  version: "activity-1.0.0", asOf: "2026-09-20", timeZone: "America/Denver", currentStepsAvg: 4_800,
  currentDays: 7, baselineStepsAvg: 8_000, baselineDays: 28, deviationPct: -0.4, band: "lower",
  activeKcal7dAvg: 300, activeKcalDays: 7, residualKcal: -122, smoothing: "corroborated", targetAdjustmentKcal: 0, ...over,
});
const mustProp = (out: ReturnType<typeof buildProposal>) => {
  if (out.kind !== "proposal") throw new Error(`expected proposal, got ${out.kind}`);
  return out.proposed;
};

describe("buildProposal", () => {
  it.each(["burn_in", "held", "blocked"] as const)("proposes nothing for status %s", (status) => {
    expect(bp({ status }).kind).toBe("none");
  });

  it.each([
    ["held without profile", heldWithoutProfile(), act(), HELD_WITHOUT_PROFILE_REASON],
    ["ineligible (R4)", est({ tdeeKcal: 2400, proposalEligible: false, reason: "Two and four weeks disagree" }),
      act(), "Two and four weeks disagree"],
    ["move < 75 kcal/day (R4)", est({ tdeeKcal: 2050 }), act(), "Your current targets already fit your estimate"],
    ["null weekdays", est(), act({ input_training_weekdays: null }), "No training schedule on the current target"],
    ["undefined weekdays", est(), act({ input_training_weekdays: undefined }), "No training schedule on the current target"],
    ["rate capped at 20%", est(), act({ kcal_train: 1760, kcal_rest: 1760, protein_g: 135, fat_g: 60, carb_g: 170,
      goal_rate_bp_week: -75 }), "Your current targets already fit your estimate"],
  ])("proposes nothing: %s", (_label, estimate, active, reason) => {
    expect(buildProposal({ estimate, active })).toEqual({ kind: "none", reason });
  });

  it("weights weekly average by training days, fixes protein, caps step, and keeps train/rest ratio", () => {
    expect(bp({ tdeeKcal: 2000 }).kind).toBe("none");
    const two = mustProp(bp({ tdeeKcal: 2000 }, { input_training_weekdays: [2, 6] }));
    expect(two.deltaKcalTrain).toBeGreaterThan(100);
    expect(two.deltaKcalRest).toBeGreaterThan(80);
    expect(mustProp(bp({ tdeeKcal: 2000 }, { input_training_weekdays: [2, 2, 6, 9] }))).toEqual(two);
    const big = mustProp(bp({ tdeeKcal: 3000 }));
    expect(mustProp(bp({ tdeeKcal: 2400 })).proteinG).toBe(135);
    expect(Math.max(Math.abs(big.deltaKcalTrain), Math.abs(big.deltaKcalRest))).toBeLessThanOrEqual(150);
    const ratio = mustProp(bp({ tdeeKcal: 2250 }));
    expect(ratio.kcalTrain / ratio.kcalRest).toBeCloseTo(2200 / 1750, 2);
  });

  it("applies goal_rate_bp_week, enforces floors, blocks above step cap, and resolves percent mode", () => {
    const [flat, cut] = [mustProp(bp()), mustProp(bp({}, { goal_rate_bp_week: -50 }))];
    expect(flat.kcalTrain - cut.kcalTrain).toBeGreaterThan(100);
    const noTrend = bp({ weightTrendKg: null }, { goal_rate_bp_week: -50 });
    expect(noTrend.kind).toBe("none");
    if (noTrend.kind === "none") expect(noTrend.reason).toMatch(/trend/i);
    expect(bp({ weightTrendKg: null }).kind).toBe("proposal");
    const min = mustProp(bp({ tdeeKcal: 1700 }, { kcal_train: 1500, kcal_rest: 1500, protein_g: 135,
      fat_g: 50, carb_g: 128, goal_rate_bp_week: -75, kcal_min: 1650 }));
    expect([min.kcalTrain, min.kcalRest, min.deltaKcalTrain]).toEqual([1650, 1650, 150]);
    const fat = mustProp(bp({ tdeeKcal: 1700 }, { fat_g: 40 }));
    expect(fat.fatG).toBeGreaterThanOrEqual(50);
    expect(fat.kcalRest).toBeGreaterThanOrEqual(1650);
    expect(mustProp(bp({}, { mode: "percent", protein_g: null, fat_g: null, carb_g: null,
      protein_pct: 25, fat_pct: 35, carb_pct: 40 })).proteinG).toBeGreaterThanOrEqual(135);
    const blocked = bp({ tdeeKcal: 1700 }, { kcal_train: 1700, kcal_rest: 1700, protein_g: 135,
      fat_g: 95, protein_g_min: 135, carb_g_min: 100, max_weekly_kcal_step: 20 });
    expect(blocked.kind).toBe("blocked");
    if (blocked.kind === "blocked") expect(blocked.reason).toMatch(/floor/i);
  });

  it("moves derived revisions down without holding training carbs and moves symmetrically", () => {
    for (const [days, rest] of [[[1, 2, 4, 5], 1818], [[0, 1, 2, 4, 5], 1706]] as const) {
      const p = mustProp(bp({ tdeeKcal: 1546 }, derived([...days], rest)));
      expect([p.deltaKcalTrain, p.proteinG, p.raisedToFloor]).toEqual([-150, 112, false]);
      expect(p.deltaKcalRest).toBeLessThan(-100);
      expect(p.carbG).toBeLessThan(241);
      expect(p.kcalTrain / p.kcalRest).toBeCloseTo(2042 / rest, 2);
    }
    const up = mustProp(bp({ tdeeKcal: 2346 }, derived([1, 2, 4, 5], 1818)));
    const down = mustProp(bp({ tdeeKcal: 1546 }, derived([1, 2, 4, 5], 1818)));
    expect(up.deltaKcalTrain).toBe(-down.deltaKcalTrain);
  });
});

describe("proposal activity provenance", () => {
  it("carries context into ProposalCard only when corroborated and explains lower/higher bands", () => {
    const summary = toSummary({ id: "p1", week_start: "2026-09-14", created_at: "2026-09-20T12:00:00Z",
      status: "pending", based_on_estimate_id: "e1", activity_context: ctx(),
      proposed: { kcalTrain: 2_200, kcalRest: 2_000, proteinG: 130, fatG: 70, carbG: 250,
        deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false } });
    expect(summary.activityContext).toEqual(ctx());
    const card = (proposal: typeof summary) =>
      renderToStaticMarkup(createElement(ProposalCard, { proposal, offline: false, onDecided: () => {} }));
    expect(card(summary)).toContain("burn estimate moved down faster");
    expect(card({ ...summary, activityContext: ctx({ smoothing: "base" }) }))
      .not.toContain("burn estimate moved down faster");
    const sentence = (dir: string, move: string) =>
      `Your steps were ${dir} than usual and agreed with your logs and weight, so the burn estimate moved ${move} faster. `
      + "Device calories were not added.";
    expect(proposalActivitySentence(ctx())).toBe(sentence("lower", "down"));
    expect(proposalActivitySentence(ctx({ band: "higher", currentStepsAvg: 11_200, deviationPct: 0.4, residualKcal: 122 })))
      .toBe(sentence("higher", "up"));
    for (const v of [ctx({ smoothing: "base" }), ctx({ band: "usual" }), ctx({ band: "insufficient" }), undefined]) {
      expect(proposalActivitySentence(v)).toBeNull();
    }
  });
});
