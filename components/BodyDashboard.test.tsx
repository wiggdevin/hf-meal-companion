import { expect, it } from "vitest";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import type { DailyHealthRow } from "@/lib/health/contract";
import { bodyMetricSeries, movementPattern } from "./BodyDashboard";

const day = (over: Partial<DailyHealthRow>): DailyHealthRow => ({
  local_date: "2026-09-10", steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null,
  sources: [], resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, provenance: {}, ...over,
});

it("formats Sleep as h:mm and names active calories as a device estimate", () => {
  expect(bodyMetricSeries([day({ sleep_minutes: 444 })]).find((c) => c.eyebrow === "Sleep")?.value).toBe("7:24");
  expect(bodyMetricSeries([day({ active_kcal: 410 })]).some((c) => c.eyebrow === "Device active energy estimate")).toBe(true);
});

it.each([["lower", "Lower than usual"], ["usual", "Near usual"], ["higher", "Higher than usual"]] as const)(
  "movementPattern maps %s to %s with coverage counts", (band, label) => {
    const ctx: ActivityContextV1 = {
      version: "activity-1.0.0", asOf: "2026-09-20", timeZone: "America/Denver",
      currentStepsAvg: 6_200, currentDays: 5, baselineStepsAvg: 8_000, baselineDays: 14,
      deviationPct: -0.225, band, activeKcal7dAvg: 410, activeKcalDays: 7,
      residualKcal: null, smoothing: "base", targetAdjustmentKcal: 0,
    };
    expect(movementPattern(ctx)).toEqual({
      label, currentCoverage: "5 of 7 recent days", baselineCoverage: "14 of 28 usual-range days",
    });
  });
