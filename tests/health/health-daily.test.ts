import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eachLocalDate, mergedDays, weighInsKg } from "@/lib/server/health-daily";
import { emptyDayRow, rawSample, stubSelect } from "./_daily_harness";

const rs = (a: string, b: string, over: Record<string, unknown> = {}, day = "15") =>
  rawSample({ start_time: `2026-09-${day}T${a}:00Z`, end_time: `2026-09-${day}T${b}:00Z`, ...over });
const md = (rows: unknown[], from = "2026-09-15", to = from) => mergedDays(stubSelect(rows), "user-1", from, to);
const wi = (rows: unknown[], from = "2026-09-15", to = from) => weighInsKg(stubSelect(rows), "user-1", from, to);
const dense = (n: number, start_time = new Date(Date.parse("2026-09-15T04:00:00Z") + n * 60_000).toISOString()) =>
  rawSample({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, value: 1,
    start_time, end_time: new Date(Date.parse(start_time) + 60_000).toISOString() });
const SAMPLES = [
  rawSample(),
  rs("17:30", "18:30", { value: 600, device_label: "iPhone", health_sources: { kind: "apple_health_shortcut" } }),
  rs("11:12", "11:12", { type: "body_mass", value: 57.6, unit: "kg", device_label: "Withings",
    health_sources: { kind: "manual" } }, "17"),
  rs("06:00", "06:05", { type: "resting_heart_rate", value: 47, unit: "bpm", device_label: "Oura",
    health_sources: { kind: "oura" } }),
];

describe("eachLocalDate & mergedDays", () => {
  it("merges windows with gaps, handles empty input, and keeps per-sample provenance", async () => {
    expect(eachLocalDate("2026-09-29", "2026-10-01")).toEqual(["2026-09-29", "2026-09-30", "2026-10-01"]);
    const days = await md(SAMPLES, "2026-09-15", "2026-09-17");
    expect(days.map((d) => d.local_date)).toEqual(["2026-09-15", "2026-09-16", "2026-09-17"]);
    expect([days[0].steps, days[0].resting_heart_rate, days[2].body_mass_kg]).toEqual([1300, 47, 57.6]);
    expect(days[1]).toEqual(emptyDayRow("2026-09-16"));
    expect([days[0].provenance.step_count, days[0].provenance.active_energy, days[2].provenance.body_mass,
      days[0].provenance.resting_heart_rate, days[0].provenance.hrv_sdnn]).toEqual([
      { kind: "apple_health_shortcut", end: "2026-09-15T18:30:00Z" }, undefined,
      { kind: "manual", end: "2026-09-17T11:12:00Z" }, { kind: "oura", end: "2026-09-15T06:05:00Z" }, undefined,
    ]);
    const empty = await md([], "2026-09-15", "2026-09-16");
    expect([empty.length, empty.every((d) => d.steps === null && d.sources.length === 0)]).toEqual([2, true]);
  });

  it("counts a day once when it has both hourly totals and older raw HealthKit readings", async () => {
    const hk = { health_sources: { kind: "apple_healthkit" } };
    const hourly = (a: string, b: string, value: number) =>
      rs(a, b, { ...hk, value, device_label: "Apple Health", vendor_sample_id: `hourly:step_count:${a}` });
    const raw = rs("12:10", "12:20", { ...hk, value: 9000, device_label: "Watch", vendor_sample_id: "uuid-1" });
    const shortcut = rs("12:00", "13:00", { value: 100, device_label: "iPhone", health_sources: { kind: "apple_health_shortcut" } });
    expect((await md([raw, hourly("12:00", "13:00", 400), hourly("13:00", "14:00", 250), shortcut]))[0].steps).toBe(650);
    expect((await md([raw]))[0].steps).toBe(9000);
    const morning = rs("08:00", "09:00", { ...hk, value: 8000, device_label: "iPhone", vendor_sample_id: "uuid-2" });
    expect((await md([morning, raw, hourly("12:00", "13:00", 500)]))[0].steps).toBe(8500);
    // An hour emptied in Apple Health hides the old raw reading, and a day of zeros is a day without data.
    expect((await md([morning, raw, hourly("12:00", "13:00", 0)]))[0].steps).toBe(8000);
    expect((await md([raw, hourly("12:00", "13:00", 0)]))[0].steps).toBe(null);
    // The same hour from two sources (a reconnect, a second phone) counts once, in either order; a zero from one leaves the other.
    for (const [a, b, steps] of [[400, 450, 450], [450, 400, 450], [0, 400, 400], [400, 0, 400], [400, 400, 400]]) {
      expect((await md([hourly("12:00", "13:00", a), hourly("12:00", "13:00", b)]))[0].steps).toBe(steps);
    }
    // Two providers reporting the same hours: one of them is picked whole, whichever row comes first.
    const v1 = (a: string, b: string, value: number) => ({ ...hourly(a, b, value), health_sources: { kind: "apple_health_shortcut" } });
    const [h18, h19] = [["18:00", "19:00", 400], ["19:00", "20:00", 300]] as const;
    expect((await md([hourly(...h18), v1(...h18), v1(...h19), hourly(...h19)]))[0].steps).toBe(700);
    // Kolkata: 00:10 on the 15th is 18:40Z on the 14th, inside the total that began at 23:30 the day before.
    const ist = { ...hk, tz: "Asia/Kolkata", value: 100 };
    const days = await md([rs("18:40", "18:45", { ...ist, vendor_sample_id: "uuid-3" }, "14"),
      rs("18:00", "19:00", { ...ist, vendor_sample_id: "hourly:step_count:1" }, "14")], "2026-09-14", "2026-09-15");
    expect(days.map((d) => d.steps)).toEqual([100, null]);
  });

  it("pages past 1,000 rows, keeps exact 1,000-row cap, and resists mid-walk inserts", async () => {
    const over = stubSelect(Array.from({ length: 1250 }, (_, n) => dense(n)));
    expect((await mergedDays(over, "user-1", "2026-09-15", "2026-09-15"))[0].steps).toBe(1250);
    expect(over.from.mock.calls.length).toBeGreaterThan(1);
    expect((await md(Array.from({ length: 1000 }, (_, n) => dense(n))))[0].steps).toBe(1000);

    const rows = Array.from({ length: 1250 }, (_, n) => dense(n));
    const inserted = { ...dense(0, "2026-09-15T03:00:00Z"), id: "11111111-1111-4111-8111-111111111111" };
    const race = stubSelect(rows, 1000, (call) => { if (call === 1) rows.push(inserted); });
    const days = await mergedDays(race, "user-1", "2026-09-15", "2026-09-15");
    const read = race.served.flat();
    expect(race.from.mock.calls.length).toBeGreaterThan(1);
    expect([read.length, new Set(read).size, days[0].steps]).toEqual([new Set(read).size, 1250, 1250]);
  });

  it("carries unrounded RHR/HRV, readiness provenance, and shared-label source kinds", async () => {
    const oura = (type: string, value: number, unit: string, a: string, b: string) =>
      rs(a, b, { type, value, unit, device_label: "Oura", health_sources: { kind: "oura" } });
    const days = await md([...SAMPLES, oura("resting_heart_rate", 46.4, "bpm", "19:00", "19:05"),
      oura("hrv_sdnn", 40.5, "ms", "06:00", "06:05"), oura("hrv_sdnn", 50.25, "ms", "19:00", "19:05"),
      oura("readiness_score", 78, "score", "12:00", "12:00")], "2026-09-15", "2026-09-17");
    expect([days[0].resting_heart_rate, days[0].hrv_sdnn, days[0].readiness_score]).toEqual([46.4, 45.375, 78]);
    expect([days[0].provenance.readiness_score, days[1].readiness_score, days[1].provenance.readiness_score])
      .toEqual([{ kind: "oura", end: "2026-09-15T12:00:00Z" }, null, undefined]);

    const across = await md([rawSample({ device_label: "Watch" }),
      rs("17:00", "18:00", { value: 800, device_label: "Watch", health_sources: { kind: "apple_health_shortcut" } }, "16")],
    "2026-09-15", "2026-09-16");
    expect(across.map((d) => d.provenance.step_count.kind)).toEqual(["health_auto_export", "apple_health_shortcut"]);
    const same = await md([rawSample({ device_label: "Apple Watch" }),
      rs("17:30", "18:30", { value: 600, device_label: "Apple Watch", health_sources: { kind: "apple_health_shortcut" } })]);
    expect(same[0].provenance.step_count).toEqual({ kind: "apple_health_shortcut", end: "2026-09-15T18:30:00Z" });
  });
});

describe("weighInsKg", () => {
  it("converts lb->kg, prefers device readings over manual (A050), and selects source_kind", async () => {
    const units = await wi([{ local_date: "2026-09-15", value: 127.2, unit: "lb" },
      { local_date: "2026-09-16", value: 57.5, unit: "kg" }], "2026-09-15", "2026-09-16");
    expect(units[0].kg).toBeCloseTo(57.697, 3);
    expect(units[1]).toEqual({ date: "2026-09-16", kg: 57.5 });
    expect(await wi([
      { local_date: "2026-09-15", value: 80.0, unit: "kg", source_kind: "health_auto_export" },
      { local_date: "2026-09-15", value: 80.4, unit: "kg", source_kind: "manual" },
      { local_date: "2026-09-16", value: 80.2, unit: "kg", source_kind: "manual" },
      { local_date: "2026-09-17", value: 79.8, unit: "kg", source_kind: "oura" },
      { local_date: "2026-09-17", value: 79.9, unit: "kg", source_kind: "health_auto_export" },
    ], "2026-09-15", "2026-09-17")).toEqual([{ date: "2026-09-15", kg: 80.0 },
      { date: "2026-09-16", kg: 80.2 }, { date: "2026-09-17", kg: 79.8 }, { date: "2026-09-17", kg: 79.9 }]);
    const selects: string[] = [];
    const q: Record<string, unknown> = { select: (c: string) => { selects.push(c); return q; }, eq: () => q,
      gte: () => q, lt: () => q, then: <T>(res: (v: { data: unknown[]; error: null }) => T) =>
        Promise.resolve({ data: [], error: null }).then(res) };
    await weighInsKg({ from: () => q } as unknown as SupabaseClient, "user-1", "2026-09-15", "2026-09-15");
    expect(selects).toEqual(["local_date, value, unit, source_kind"]);
  });
});
