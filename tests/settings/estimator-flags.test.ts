/** Feature flags gating activity prompt, estimator visibility, and targets sheet opening. */
import { afterEach, describe, expect, it } from "vitest";
import { activityPromptUiEnabled } from "@/lib/activity/prompt-client";
import type { ExpenditureResponse, TargetsResponse } from "@/lib/api-types";
import { canOpenTargetsSheet, visibleEstimate } from "@/lib/estimator-client";

describe("estimator and activity prompt feature flags", () => {
  afterEach(() => { delete process.env.NEXT_PUBLIC_ESTIMATOR_UI; delete process.env.NEXT_PUBLIC_ACTIVITY_PROMPT_UI; });
  it("gates activity prompt, estimator visibility, and targets sheet opening", () => {
    const estimate: ExpenditureResponse = { status: "estimating", localDate: "2026-09-12", tdeeKcal: 2250, weightTrendKg: 57.4,
      confidence: 0.8, intakeCompleteness: 1, qualifiedDays: 21, weighInCount: 21, reason: null, engineVersion: "v1" };
    const targets: TargetsResponse = { id: "t1", mode: "grams", raisedToFloor: false,
      resolved: { training: { kcal: 2400, protein: 135, fat: 70, carbs: 250 }, rest: { kcal: 2100, protein: 135, fat: 70, carbs: 190 } } };
    const cached = { asOf: "2026-09-12", value: estimate, stale: false };
    expect(activityPromptUiEnabled()).toBe(false);
    process.env.NEXT_PUBLIC_ACTIVITY_PROMPT_UI = "1"; expect(activityPromptUiEnabled()).toBe(false);
    process.env.NEXT_PUBLIC_ACTIVITY_PROMPT_UI = "true"; expect(activityPromptUiEnabled()).toBe(true);
    expect(visibleEstimate(cached)).toBeNull();
    process.env.NEXT_PUBLIC_ESTIMATOR_UI = "1";
    expect([visibleEstimate(null), visibleEstimate(cached)]).toEqual([null, estimate]);
    expect([canOpenTargetsSheet(null), canOpenTargetsSheet(targets)]).toEqual([false, true]);
  });
});
