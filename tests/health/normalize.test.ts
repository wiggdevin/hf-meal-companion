import { describe, expect, it } from "vitest";
import {
  DEFAULT_TZ, MAX_DAILY_WINDOW_DAYS, MAX_INGEST_BYTES, REPLAY_WINDOW_MS, SAMPLE_TYPES,
  healthAutoExportBodySchema, healthIngestBodySchema, healthTimeZone, isIanaTimeZone,
} from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { dedupeKey, epochSeconds } from "@/lib/health/dedupe";
import { normalizeHealthAutoExport as normHae, normalizeHealthAutoExportRows, normalizeShortcut } from "@/lib/health/normalize";
import { HAE_FRESHNESS_WINDOW_DAYS } from "@/lib/server/health-ingest";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";
import { NY_TZ as TZ, hae, haePayload } from "./_daily_harness";

const d = (hhmm: string, extra: Record<string, unknown> = {}, day = "15", off = "-0400") =>
  ({ date: `2026-09-${day} ${hhmm}:00 ${off}`, ...extra });
const nh = (name: string, units: string, data: Record<string, unknown>[], tz = TZ, at?: Date) => normHae(hae(name, units, data), tz, at);
const sample = { type: "step_count", value: 812, unit: "count",
  start_time: "2026-09-15T13:00:00-04:00", end_time: "2026-09-15T14:00:00-04:00" };
const body = { source_kind: "apple_health_shortcut", sent_at: "2026-09-15T14:01:00-04:00", tz: TZ, samples: [sample] };
const ok = (over: Record<string, unknown> = {}) => healthIngestBodySchema.safeParse({ ...body, ...over }).success;
const HAE = haePayload(
  { name: "step_count", units: "count", data: [d("13:00", { qty: 812, source: "Apple Watch" }),
    d("14:00", { qty: 610, source: "My iPhone" })] },
  { name: "active_energy", units: "kcal", data: [d("13:00", { qty: 96.4, source: "Apple Watch" })] },
  { name: "weight_body_mass", units: "lb", data: [d("07:12", { qty: 127.2, source: "Withings" })] },
  { name: "sleep_analysis", units: "hr", data: [d("06:30", { asleep: 7.4, inBed: 8.1,
    sleepStart: "2026-09-14 23:05:00 -0400", sleepEnd: "2026-09-15 07:11:00 -0400", source: "Apple Watch" })] },
);
const SHORTCUT = { source_kind: "apple_health_shortcut", sent_at: "2026-09-15T14:01:00-04:00", tz: TZ, samples: [
  { ...sample, device_label: "Apple Watch" },
  { type: "body_mass", value: 127.2, unit: "lb", start_time: "2026-09-15T11:12:00Z", end_time: "2026-09-15T11:12:00Z" },
] };

describe("Phase 5 contract, time zones & user_settings mapping", () => {
  it("pins types/limits, accepts valid/old envelopes, Shortcut summary, and HAE body", () => {
    expect(SAMPLE_TYPES).toEqual(["body_mass", "step_count", "active_energy", "basal_energy",
      "sleep_asleep", "sleep_in_bed", "resting_heart_rate", "hrv_sdnn", "readiness_score",
      "sleep_deep", "sleep_rem", "sleep_light", "sleep_awake", "sleep_efficiency", "sleep_score", "activity_score",
      "temperature_deviation", "spo2_average", "breathing_rate", "stress_high", "recovery_high", "stress_summary",
      "resilience_level", "workout_duration", "workout_count", "workout_calories"]);
    expect([REPLAY_WINDOW_MS, MAX_INGEST_BYTES, MAX_DAILY_WINDOW_DAYS, DEFAULT_TZ])
      .toEqual([600_000, 2 * 1024 * 1024, 90, "UTC"]);
    expect([ok(), ok({ sent_at: "2020-01-01T00:00:00-05:00" })]).toEqual([true, true]);
    expect(healthAutoExportBodySchema.safeParse(hae("step_count", "count", [d("13:00", { qty: 812, source: "Apple Watch" })])).success)
      .toBe(true);
    const r = (type: string, value: number, unit: string, start_time: string, end_time: string, device_label: string) =>
      ({ type, value, unit, start_time, end_time, device_label,
        vendor_sample_id: `shortcut:${type}:2026-09-19`, vendor_updated_at: "2026-09-20T08:15:00-06:00" });
    const sc = { source_kind: "apple_health_shortcut", sent_at: "2026-09-20T08:15:00-06:00", tz: "America/Denver", samples: [
      r("step_count", 6241, "count", "2026-09-19T00:00:00-06:00", "2026-09-20T00:00:00-06:00", "Apple Watch"),
      r("active_energy", 386, "kcal", "2026-09-19T00:00:00-06:00", "2026-09-20T00:00:00-06:00", "Apple Watch"),
      r("body_mass", 57.7, "kg", "2026-09-19T07:12:00-06:00", "2026-09-19T07:12:00-06:00", "Apple Health"),
    ] };
    expect(healthIngestBodySchema.parse(sc)).toEqual(sc);
  });

  it.each([
    ["non-IANA tz", { tz: "Denver-ish" }], ["readiness_score", { samples: [{ ...sample, type: "readiness_score" }] }],
    ["basal_energy", { samples: [{ ...sample, type: "basal_energy" }] }], ["bad sent_at", { sent_at: "yesterday" }],
    ["unknown unit", { samples: [{ ...sample, unit: "furlong" }] }],
  ])("rejects %s on ingest", (_, over) => expect(ok(over)).toBe(false));

  it.each([
    ["America/Denver", "America/Chicago", "America/Los_Angeles", "America/Denver"],
    ["Denver-ish", "America/Chicago", "America/Los_Angeles", "America/Chicago"],
    [null, "America/Chicago", "America/Los_Angeles", "America/Chicago"],
    [null, undefined, "America/Los_Angeles", "America/Los_Angeles"],
    [null, null, "America/Los_Angeles", "America/Los_Angeles"],
    ["Not/A_Time_Zone", "America/Chicago", "Also/Bad", "America/Chicago"],
    ["", null, "not-a-time-zone", "UTC"], [null, null, null, "UTC"],
  ])("healthTimeZone(%s, %s, %s) -> %s", (s, u, e, exp) => expect(healthTimeZone(s, u, e)).toBe(exp));

  it("validates IANA zones, preserves Shortcut travel zones, and maps user_settings time_zone", () => {
    expect([isIanaTimeZone("America/Denver"), isIanaTimeZone("Not/A_Time_Zone")]).toEqual([true, false]);
    const norm = (tz: string, start: string) => normalizeShortcut({ samples: [{ type: "step_count", value: 1000,
      unit: "count", start_time: start, end_time: start, vendor_sample_id: `shortcut:step_count:${start.slice(0, 10)}`,
      vendor_updated_at: "2026-09-20T12:00:00Z" }] }, tz).samples[0];
    const [dn, ln] = [norm("America/Denver", "2026-09-17T05:30:00Z"), norm("Europe/London", "2026-09-18T00:30:00Z")];
    expect([localDateOf(dn.start_time, dn.tz), localDateOf(ln.start_time, ln.tz)]).toEqual(["2026-09-16", "2026-09-18"]);
    expect(settingsProfileFromRow({})).not.toHaveProperty("timeZone");
    expect(settingsProfileFromRow({ time_zone: null })).toHaveProperty("timeZone", null);
    expect(settingsProfileToRow({})).not.toHaveProperty("time_zone");
    expect(settingsProfileToRow({ timeZone: null })).toHaveProperty("time_zone", null);
    expect(settingsProfileFromRow(settingsProfileToRow({ timeZone: "America/Denver" })))
      .toHaveProperty("timeZone", "America/Denver");
  });
});

describe("normalizeHealthAutoExport", () => {
  it.each([
    ["step_count", "count", [d("13:00", { qty: 812, source: "Apple Watch" }), d("14:00", { qty: 610, source: "Apple Watch" })],
      { type: "step_count", value: 1422, unit: "count", vendor_sample_id: "hae:step_count:2026-09-15" }],
    ["active_energy", "kcal", [d("13:00", { qty: 96.4 }), d("14:00", { qty: 42.1 })],
      { type: "active_energy", value: 138.5, vendor_sample_id: "hae:active_energy:2026-09-15" }],
    ["weight_body_mass", "kg", [d("07:00", { qty: 57.7 }), d("07:15", { qty: 57.5 })],
      { type: "body_mass", value: 57.5, start_time: "2026-09-15T11:15:00.000Z", vendor_sample_id: "hae:body_mass:2026-09-15" }],
    ["sleep_analysis", "hr", [
      d("06:30", { asleep: 7.4, sleepStart: "2026-09-14 23:05:00 -0400", sleepEnd: "2026-09-15 07:11:00 -0400" }),
      d("07:00", { asleep: 7.2, sleepStart: "2026-09-14 23:30:00 -0400", sleepEnd: "2026-09-15 07:00:00 -0400" }),
    ], { vendor_sample_id: "hae:sleep_asleep:2026-09-14" }],
  ])("folds same-day %s rows into one daily sample", (name, units, data, expected) => {
    const res = nh(name, units, data);
    expect([res.rejected, res.samples.length]).toEqual([[], 1]);
    expect(res.samples[0]).toMatchObject(expected);
  });

  it("maps full HAE payload, converts lb->kg, keeps kg, and handles correction keys/freshness", () => {
    const { samples, rejected } = normHae(HAE, TZ);
    expect([rejected, samples.length]).toEqual([[], 4]);
    expect(samples.find((s) => s.type === "step_count")).toMatchObject({ value: 1422, unit: "count",
      device_label: "Apple Watch", start_time: "2026-09-15T17:00:00.000Z", end_time: "2026-09-15T19:00:00.000Z", tz: TZ });
    expect(samples.find((s) => s.type === "body_mass")?.value).toBeCloseTo(57.697, 3);
    expect(samples.find((s) => s.type === "sleep_asleep")).toMatchObject({ value: 444, unit: "min",
      start_time: "2026-09-15T03:05:00.000Z", end_time: "2026-09-15T11:11:00.000Z" });
    const lb = nh("weight_body_mass", "lb", [d("07:12", { qty: 127.2, source: "Withings" })]);
    const kg = nh("weight_body_mass", "kg", [d("07:12", { qty: 57.697, source: "Withings" })]);
    expect([lb.rejected, kg.rejected, lb.samples[0].unit, kg.samples[0].value]).toEqual([[], [], "kg", 57.697]);
    expect(lb.samples[0].type).toBe("body_mass");
    expect(lb.samples[0].value).toBeCloseTo(57.697, 3);
    expect(kg.samples[0]).toMatchObject({ type: "body_mass", unit: "kg" });
    const t1 = new Date("2026-09-20T14:00:00Z"), t2 = new Date("2026-09-20T15:00:00Z");
    const w = (name: string, qty: number, at: Date) =>
      nh(name, "kg", [d("00:00", { qty, source: "Apple Health" }, "19", "-0600")], "America/Denver", at);
    for (const name of ["weight_&_body_mass", "weight_body_mass"]) {
      const r = w(name, 57.7, t1);
      expect([r.rejected, r.samples[0]]).toEqual([[], expect.objectContaining({ type: "body_mass", value: 57.7, unit: "kg" })]);
    }
    const [first] = w("weight_&_body_mass", 57.7, t1).samples, [corr] = w("weight_&_body_mass", 57.5, t2).samples;
    expect([first.vendor_sample_id, corr.vendor_sample_id, corr.value])
      .toEqual(["hae:body_mass:2026-09-19", "hae:body_mass:2026-09-19", 57.5]);
    expect(Date.parse(corr.vendor_updated_at!)).toBeGreaterThan(Date.parse(first.vendor_updated_at!));
    expect(HAE_FRESHNESS_WINDOW_DAYS).toBe(8);
  });

  it("rejects bad entries, invalid envelopes, unknown metrics, and empty sleep rows", () => {
    const broken = nh("step_count", "count", [d("13:00", { qty: 812, source: "Apple Watch" }),
      { date: "whenever", qty: 10, source: "x" }, d("15:00", { qty: "many", source: "x" })]);
    expect([broken.samples.length, broken.rejected])
      .toEqual([1, [{ index: 1, reason: "bad timestamp" }, { index: 2, reason: "value is not a number" }]]);
    expect(normHae({ nope: true }, TZ)).toEqual({ samples: [], rejected: [{ index: -1, reason: "not a Health Auto Export payload" }] });
    for (const name of ["basal_energy_burned", "blood_alcohol"]) {
      expect(nh(name, "kcal", [d("13:00", { qty: 1500 })]))
        .toEqual({ samples: [], rejected: [{ index: 0, reason: `unknown metric ${name}` }] });
    }
    const blank = nh("sleep_analysis", "hr", [d("06:30", { sleepStart: "2026-09-14 23:05:00 -0400" }),
      d("06:30", { inBed: 8, sleepStart: "2026-09-14 23:05:00 -0400", sleepEnd: "2026-09-15 07:05:00 -0400" })]);
    expect([blank.samples.map((s) => s.type), blank.rejected])
      .toEqual([["sleep_in_bed"], [{ index: 0, reason: "no sleep value" }]]);
  });

  it("tracks row indices on normalizeHealthAutoExportRows and folds 30k rows in linear time", () => {
    const res = normalizeHealthAutoExportRows(haePayload(
      { name: "blood_alcohol", units: "%", data: [d("13:00", { qty: 1 })] },
      { name: "step_count", units: "count", data: [d("13:00", { qty: 812 }), d("13:00", { qty: 100 }, "16"), d("14:00", { qty: 610 })] },
      { name: "weight_body_mass", units: "kg", data: [d("07:00", { qty: 57.7 }), d("07:15", { qty: 57.5 })] },
    ), TZ);
    expect([res.samples.map((s) => s.vendor_sample_id), res.rows, res.rejected]).toEqual([
      ["hae:step_count:2026-09-15", "hae:step_count:2026-09-16", "hae:body_mass:2026-09-15"],
      [[1, 3], [2], [4, 5]], [{ index: 0, reason: "unknown metric blood_alcohol" }]]);
    expect(nh("step_count", "count", [d("13:00", { qty: 812 })])).not.toHaveProperty("rows");
    const N = 30_000, p2 = (n: number) => String(n).padStart(2, "0");
    const data = Array.from({ length: N }, (_, i) => ({
      date: `2026-09-15 ${p2(8 + Math.floor(i / 3_600))}:${p2(Math.floor(i / 60) % 60)}:${p2(i % 60)} -0400`,
      qty: 1, source: "Apple Watch" }));
    const t0 = performance.now();
    const big = normalizeHealthAutoExportRows(hae("step_count", "count", data), TZ);
    expect(performance.now() - t0).toBeLessThan(5_000);
    expect([big.rejected, big.samples.length, big.rows[0].length, big.rows[0][N - 1]]).toEqual([[], 1, N, N - 1]);
    expect(big.samples[0]).toMatchObject({ value: N, vendor_sample_id: "hae:step_count:2026-09-15",
      start_time: "2026-09-15T12:00:00.000Z" });
  });
});

describe("normalizeShortcut & dedupeKey", () => {
  it("canonicalises Shortcut units/ids without inventing zeros and rejects bad bounds/units", () => {
    const { samples, rejected } = normalizeShortcut(SHORTCUT, TZ);
    expect(rejected).toEqual([]);
    expect(samples[0]).toMatchObject({ type: "step_count", value: 812, tz: TZ,
      vendor_sample_id: "shortcut:step_count:2026-09-15", vendor_updated_at: SHORTCUT.sent_at });
    expect(samples[1]).toMatchObject({ unit: "kg", vendor_sample_id: "shortcut:body_mass:2026-09-15",
      vendor_updated_at: SHORTCUT.sent_at });
    expect(samples[1].value).toBeCloseTo(57.697, 3);
    const omitted = normalizeShortcut({ samples: [{ type: "step_count", value: 6241, unit: "count",
      start_time: "2026-09-19T00:00:00-06:00", end_time: "2026-09-20T00:00:00-06:00",
      vendor_sample_id: "shortcut:step_count:2026-09-19", vendor_updated_at: "2026-09-20T08:15:00-06:00" }] }, "America/Denver");
    expect([omitted.samples.map((s) => s.type), omitted.samples.some((s) => s.value === 0)]).toEqual([["step_count"], false]);
    expect(normalizeShortcut({ samples: [
      { type: "step_count", value: 1, unit: "count", start_time: "2026-09-15T14:00:00Z", end_time: "2026-09-15T13:00:00Z" },
      { type: "body_mass", value: 9, unit: "stone", start_time: "2026-09-15T11:00:00Z", end_time: "2026-09-15T11:00:00Z" },
    ] }, TZ)).toEqual({ samples: [], rejected: [
      { index: 0, reason: "end_time before start_time" }, { index: 1, reason: "schema: unit" }] });
  });

  it("builds dedupeKey from type, vendor id or rounded epoch bounds + device_label", () => {
    const base = { type: "step_count" as const, start_time: sample.start_time, end_time: sample.end_time };
    expect(dedupeKey(base)).toBe("step_count:1789491600|1789495200|");
    expect(dedupeKey({ vendor_sample_id: "oura-sleep-2026-09-15", type: "sleep_asleep",
      start_time: "2026-09-15T03:00:00Z", end_time: "2026-09-15T10:00:00Z" })).toBe("sleep_asleep:oura-sleep-2026-09-15");
    expect(dedupeKey({ vendor_sample_id: "", type: "body_mass",
      start_time: "2026-09-15T11:00:00Z", end_time: "2026-09-15T11:00:00Z" })).toBe("body_mass:1789470000|1789470000|");
    expect(dedupeKey({ ...base, device_label: "Apple Watch" })).not.toBe(dedupeKey({ ...base, device_label: "My iPhone" }));
    const slp = { vendor_sample_id: "sleep-evt-42", start_time: "2026-09-15T03:00:00Z", end_time: "2026-09-15T10:00:00Z" };
    expect(dedupeKey({ ...slp, type: "sleep_asleep" })).not.toBe(dedupeKey({ ...slp, type: "sleep_in_bed" }));
    expect([epochSeconds("2026-09-15T11:00:00.500Z"), epochSeconds("2026-09-15T11:00:00.400Z")]).toEqual([1789470001, 1789470000]);
    expect(() => epochSeconds("not a time")).toThrow(/not an ISO 8601 timestamp/);
  });
});
