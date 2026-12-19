import { describe, expect, it } from "vitest";
import type { NormalizedSample } from "@/lib/health/contract";
import { emptyDay, healthKitSleepDates, localDateOf, rollUpDay } from "@/lib/health/daily";
import { NY_TZ as TZ, emptyDayRow, normSample as s } from "./_daily_harness";

const t15 = (hhmm: string) => `2026-09-15T${hhmm}:00Z`;
const t14 = (hhmm: string) => `2026-09-14T${hhmm}:00.000Z`;
const span = (a: string, b: string) => ({ start_time: t15(a), end_time: t15(b) });
const stage = (a: string, b: string, extra: Partial<NormalizedSample> = {}): NormalizedSample => ({
  type: "sleep_asleep", value: (Date.parse(t14(b)) - Date.parse(t14(a))) / 60_000, unit: "min",
  start_time: t14(a), end_time: t14(b), tz: TZ, device_label: "Apple Watch", source_kind: "apple_healthkit", ...extra,
});
const legacy = (value: number, extra: Partial<NormalizedSample> = {}): NormalizedSample => ({
  type: "sleep_asleep", value, unit: "min", start_time: t14("03:00"), end_time: t14("10:00"),
  tz: TZ, device_label: "My iPhone", source_kind: "health_auto_export", ...extra,
});

describe("localDateOf & rollUpDay", () => {
  it.each([
    ["2026-09-16T03:30:00Z", "2026-09-15"],
    ["2026-11-01T05:30:00Z", "2026-11-01"],
    ["2026-11-01T06:30:00Z", "2026-11-01"],
  ])("localDateOf(%s) -> %s", (instant, date) => expect(localDateOf(instant, TZ)).toBe(date));

  it("merges Watch/phone overlaps, excludes covered sources, and picks Oura/max sleep winner", () => {
    const day = rollUpDay([s({ type: "step_count", value: 1000, device_label: "Apple Watch" }),
      s({ type: "step_count", value: 600, device_label: "My iPhone", ...span("17:30", "18:30") })], TZ);
    expect([day.local_date, day.steps, day.sources]).toEqual(["2026-09-15", 1300, ["Apple Watch", "My iPhone"]]);
    const cov = rollUpDay([s({ type: "step_count", value: 1000, device_label: "Old export", source_kind: "health_auto_export" }),
      s({ type: "step_count", value: 600, device_label: "My iPhone", source_kind: "apple_health_shortcut", ...span("17:10", "17:50") })],
    TZ);
    expect([cov.steps, cov.provenance.step_count]).toEqual([1000, { kind: "health_auto_export", end: t15("18:00") }]);
    expect(rollUpDay([s({ type: "sleep_asleep", value: 402, unit: "min", device_label: "Apple Watch" }),
      s({ type: "sleep_asleep", value: 444, unit: "min", device_label: "Oura" })], TZ).sleep_minutes).toBe(444);
    const sl = (value: number, device_label: string, source_kind: string, a: string, b: string) =>
      s({ type: "sleep_asleep", value, unit: "min", device_label, source_kind, ...span(a, b) });
    const max = rollUpDay([sl(500, "Old export", "health_auto_export", "11:00", "12:00"),
      sl(400, "My iPhone", "apple_health_shortcut", "13:00", "14:00")], TZ);
    expect([max.sleep_minutes, max.provenance.sleep_asleep]).toEqual([500, { kind: "health_auto_export", end: t15("12:00") }]);
  });

  it("handles latest weigh-in, absent nulls, emptyDay, and empty-array throw", () => {
    const day = rollUpDay([s({ type: "body_mass", value: 57.7, unit: "kg", ...span("11:12", "11:12") }),
      s({ type: "body_mass", value: 57.5, unit: "kg", ...span("22:00", "22:00") })], TZ);
    expect([day.body_mass_kg, day.steps, day.active_kcal, day.sleep_minutes]).toEqual([57.5, null, null, null]);
    const only = rollUpDay([s({ type: "step_count", value: 10 })], TZ);
    expect([only.body_mass_kg, only.resting_heart_rate, only.hrv_sdnn, only.readiness_score])
      .toEqual([null, null, null, null]);
    expect([only.provenance.resting_heart_rate, only.provenance.hrv_sdnn, only.provenance.readiness_score])
      .toEqual([undefined, undefined, undefined]);
    expect(() => rollUpDay([], TZ)).toThrow(/at least one sample/);
    expect(emptyDay("2026-09-16")).toEqual(emptyDayRow("2026-09-16"));
  });

  it("computes RHR min, HRV mean (unrounded), and latest readiness with provenance", () => {
    const later = span("19:00", "19:05");
    const day = rollUpDay([
      s({ type: "resting_heart_rate", value: 52, unit: "bpm", source_kind: "oura" }),
      s({ type: "resting_heart_rate", value: 47, unit: "bpm", source_kind: "oura", ...later }),
      s({ type: "hrv_sdnn", value: 40, unit: "ms", source_kind: "oura" }),
      s({ type: "hrv_sdnn", value: 50, unit: "ms", source_kind: "apple_health_shortcut", ...later }),
      s({ type: "readiness_score", value: 82, unit: "score", source_kind: "oura" }),
      s({ type: "readiness_score", value: 70, unit: "score", source_kind: "oura", ...later }),
    ], TZ);
    expect([day.resting_heart_rate, day.hrv_sdnn, day.readiness_score]).toEqual([47, 45, 70]);
    expect([day.provenance.resting_heart_rate, day.provenance.hrv_sdnn, day.provenance.readiness_score]).toEqual([
      { kind: "oura", end: later.end_time }, { kind: "apple_health_shortcut", end: later.end_time },
      { kind: "oura", end: later.end_time },
    ]);
    const frac = rollUpDay([
      s({ type: "resting_heart_rate", value: 52.5, unit: "bpm", source_kind: "oura" }),
      s({ type: "resting_heart_rate", value: 47.4, unit: "bpm", source_kind: "oura", ...later }),
      s({ type: "hrv_sdnn", value: 40.5, unit: "ms", source_kind: "oura" }),
      s({ type: "hrv_sdnn", value: 50.25, unit: "ms", source_kind: "oura", ...later }),
    ], TZ);
    expect([frac.resting_heart_rate, frac.hrv_sdnn]).toEqual([47.4, 45.375]);
  });
});

describe("HealthKit sleep stages", () => {
  it("sums adjacent stages, dedupes overlaps, keeps Oura/legacy precedence, and dates by night start", () => {
    const adj = rollUpDay([stage("03:00", "05:00"), stage("05:00", "06:00"), stage("06:00", "07:30")], TZ);
    expect([adj.sleep_minutes, adj.provenance.sleep_asleep?.kind]).toEqual([270, "apple_healthkit"]);
    expect(rollUpDay([stage("03:00", "05:00"), stage("04:00", "06:00", { device_label: "iPhone" }),
      stage("03:00", "05:00")], TZ).sleep_minutes).toBe(180);
    const oura = rollUpDay([stage("03:00", "09:00"), legacy(410, { device_label: "Oura", source_kind: "oura" })], TZ);
    expect([oura.sleep_minutes, oura.provenance.sleep_asleep?.kind]).toEqual([410, "oura"]);
    const leg = rollUpDay([legacy(400), legacy(500, { device_label: "Old export" })], TZ);
    expect([leg.sleep_minutes, leg.provenance.sleep_asleep?.kind]).toEqual([500, "health_auto_export"]);
    const two = [stage("03:00", "05:00"), stage("05:00", "09:00")];
    expect([rollUpDay([...two, legacy(300)], TZ).sleep_minutes, rollUpDay([...two, legacy(420)], TZ).sleep_minutes]).toEqual([360, 420]);
    const before = stage("03:00", "03:50"), after = stage("04:10", "10:00"), nap = stage("19:00", "19:40");
    const dates = healthKitSleepDates([after, nap, before, legacy(400)]);
    expect([dates.get(before), dates.get(after), dates.get(nap), dates.size]).toEqual(["2026-09-13", "2026-09-13", "2026-09-14", 3]);
  });
});
