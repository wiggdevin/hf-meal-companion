import { describe, expect, it } from "vitest";
import { bodyMetricSeries, daysWithData, formatMetric, kgToLb, lastSeen } from "@/components/BodyDashboard";
import { dailyRow } from "./_body_fixtures";

describe("the body view helpers", () => {
  it("renders an em dash for an absent observation, never a zero", () => {
    expect([formatMetric(null, "steps"), formatMetric(0, "steps"), formatMetric(1300, "steps")])
      .toEqual(["—", "0 steps", "1,300 steps"]);
  });
  it("shows weight in pounds while storage stays kilograms", () => {
    expect(kgToLb(57.6)).toBeCloseTo(127.0, 1);
    expect(formatMetric(Math.round(kgToLb(57.6) * 10) / 10, "lb")).toBe("127 lb");
  });
  it("counts the days that actually carry data", () => {
    expect([daysWithData([1, null, 3, null, null, 6, 7]), daysWithData([null, null])]).toEqual([4, 0]);
  });
  it("says how long ago a source last delivered, or never", () => {
    const now = new Date("2026-09-15T14:00:00Z");
    const seen = [
      lastSeen(null, now), lastSeen("2026-09-15T10:00:00Z", now),
      lastSeen("2026-09-15T13:45:00Z", now), lastSeen("2026-09-12T14:00:00Z", now),
    ];
    expect(seen).toEqual(["never", "4 h ago", "15 min ago", "3 d ago"]);
  });
  it("draws readiness as its own series, with the days that have none as gaps", () => {
    const series = bodyMetricSeries([
      dailyRow("2026-09-15", { readiness_score: 78 }),
      dailyRow("2026-09-16", { readiness_score: 70 }),
      dailyRow("2026-09-17"),
    ]);
    expect(series.map((c) => c.eyebrow)).toEqual([
      "Weight", "Sleep", "Steps", "Device active energy estimate", "Resting heart rate", "HRV", "Readiness",
    ]);
    expect(series.at(-1)).toMatchObject({ points: [78, 70, null], value: "70 score", footnote: "2 of 3 days with data" });
  });
});
