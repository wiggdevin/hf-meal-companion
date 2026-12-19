import { expect } from "vitest";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import type { ExpenditureResponse } from "@/lib/api-types";
import type { DailyHealthRow } from "@/lib/health/contract";

export const TEST_UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function expectText(text: string, present: readonly string[], absent: readonly (string | RegExp)[] = []) {
  for (const s of present) expect(text).toContain(s);
  for (const s of absent) {
    if (s instanceof RegExp) expect(text).not.toMatch(s);
    else expect(text).not.toContain(s);
  }
}

export const healthRow = (local_date: string, over: Partial<DailyHealthRow> = {}): DailyHealthRow => ({
  local_date, steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {}, ...over,
});

export const makeActivity = (over: Partial<ActivityContextV1> = {}): ActivityContextV1 => ({
  version: "activity-1.0.0", asOf: "2026-09-20", timeZone: "America/Denver", currentStepsAvg: 6_200,
  currentDays: 7, baselineStepsAvg: 8_000, baselineDays: 28, deviationPct: -0.225, band: "usual",
  activeKcal7dAvg: 410, activeKcalDays: 7, residualKcal: null, smoothing: "base", targetAdjustmentKcal: 0, ...over,
});

export const makeEstimate = (status: ExpenditureResponse["status"], over: Partial<ExpenditureResponse> = {}): ExpenditureResponse => ({
  status, localDate: "2026-09-20", tdeeKcal: status === "burn_in" ? null : 2_180,
  weightTrendKg: status === "burn_in" ? null : 57.4, confidence: 0.8, intakeCompleteness: 1,
  qualifiedDays: 18, weighInCount: 12, reason: null, engineVersion: "exp-2.0.0",
  profileTdeeKcal: 2_130, learningDaysRemaining: 3, activityContext: makeActivity(), ...over,
});
