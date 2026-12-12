import { describe, expect, it } from "vitest";
import type { NormalizedSample } from "@/lib/health/contract";
import { healthKitSleepDates, rollUpDay } from "@/lib/health/daily";

const TZ = "America/New_York";

/** A HealthKit stage: value = the stage's own minutes, as the iOS app sends it. */
function stage(start: string, end: string, extra: Partial<NormalizedSample> = {}): NormalizedSample {
  const minutes = (Date.parse(end) - Date.parse(start)) / 60_000;
  return { type: "sleep_asleep", value: minutes, unit: "min", start_time: start, end_time: end,
    tz: TZ, device_label: "Apple Watch", source_kind: "apple_healthkit", ...extra };
}

function legacy(value: number, extra: Partial<NormalizedSample> = {}): NormalizedSample {
  return { type: "sleep_asleep", value, unit: "min", start_time: "2026-09-14T03:00:00.000Z",
    end_time: "2026-09-14T10:00:00.000Z", tz: TZ, device_label: "My iPhone",
    source_kind: "health_auto_export", ...extra };
}

describe("HealthKit sleep stages", () => {
  it("adds adjacent stages instead of taking the largest one", () => {
    const day = rollUpDay([
      stage("2026-09-14T03:00:00.000Z", "2026-09-14T05:00:00.000Z"), // core 120
      stage("2026-09-14T05:00:00.000Z", "2026-09-14T06:00:00.000Z"), // deep 60
      stage("2026-09-14T06:00:00.000Z", "2026-09-14T07:30:00.000Z"), // REM 90
    ], TZ);
    expect(day.sleep_minutes).toBe(270);
    expect(day.provenance.sleep_asleep?.kind).toBe("apple_healthkit");
  });

  it("counts overlapping stages (two writers, a re-sent stage) once", () => {
    const day = rollUpDay([
      stage("2026-09-14T03:00:00.000Z", "2026-09-14T05:00:00.000Z"),
      stage("2026-09-14T04:00:00.000Z", "2026-09-14T06:00:00.000Z", { device_label: "iPhone" }),
      stage("2026-09-14T03:00:00.000Z", "2026-09-14T05:00:00.000Z"),
    ], TZ);
    expect(day.sleep_minutes).toBe(180);
  });

  it("keeps Oura precedence over HealthKit stages", () => {
    const day = rollUpDay([
      stage("2026-09-14T03:00:00.000Z", "2026-09-14T09:00:00.000Z"),
      legacy(410, { device_label: "Oura", source_kind: "oura" }),
    ], TZ);
    expect(day.sleep_minutes).toBe(410);
    expect(day.provenance.sleep_asleep?.kind).toBe("oura");
  });

  it("leaves a legacy-only day on the max-value rule", () => {
    const day = rollUpDay([legacy(400), legacy(500, { device_label: "Old export" })], TZ);
    expect(day.sleep_minutes).toBe(500);
    expect(day.provenance.sleep_asleep?.kind).toBe("health_auto_export");
  });

  it("takes the more complete total when HealthKit and a legacy export both report a night", () => {
    const stages = [
      stage("2026-09-14T03:00:00.000Z", "2026-09-14T05:00:00.000Z"),
      stage("2026-09-14T05:00:00.000Z", "2026-09-14T09:00:00.000Z"),
    ];
    expect(rollUpDay([...stages, legacy(300)], TZ).sleep_minutes).toBe(360);
    expect(rollUpDay([...stages, legacy(420)], TZ).sleep_minutes).toBe(420);
  });

  it("dates every stage of a night by the day it began, across midnight", () => {
    const before = stage("2026-09-14T03:00:00.000Z", "2026-09-14T03:50:00.000Z"); // 23:00 local
    const after = stage("2026-09-14T04:10:00.000Z", "2026-09-14T10:00:00.000Z"); // 00:10 local
    const nap = stage("2026-09-14T19:00:00.000Z", "2026-09-14T19:40:00.000Z"); // 15:00 local
    const dates = healthKitSleepDates([after, nap, before, legacy(400)]);
    expect(dates.get(before)).toBe("2026-09-13");
    expect(dates.get(after)).toBe("2026-09-13");
    expect(dates.get(nap)).toBe("2026-09-14");
    expect(dates.size).toBe(3);
  });
});
