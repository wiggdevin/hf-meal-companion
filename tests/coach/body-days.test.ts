// The coach looks up sleep, steps, weight and water by day, for the signed-in person only.
import { describe, expect, it } from "vitest";
import { lookupTool } from "@/lib/coach/registry";
import { makeExecutors } from "@/lib/coach/executors";
import type { NormalizedSample } from "@/lib/health/contract";
import { ouraReadinessToSamples, ouraSleepToSamples } from "@/lib/oura/map";
import { bodyDays, MAX_BODY_DAYS } from "@/lib/server/coach-body";
import { addIsoDays } from "@/lib/server/account-day";
import { defaultPorts } from "@/lib/server/coach-ports";
import { makeFakeDb, type Row } from "./_w4c1_db";

const NOW = "2026-09-18T15:00:00.000Z", TODAY = "2026-09-18";
const sample = (user_id: string, type: string, value: number, unit: string, start_time: string, end_time = start_time): Row => ({
  id: `${user_id}:${type}:${start_time}`, user_id, type, value, unit, start_time, end_time, tz: "UTC", device_label: "ring", vendor_sample_id: null, health_sources: { kind: "oura" } });
const typed = { id: "m1", user_id: "a", deleted_at: null, local_date: "2026-09-15", start_time: "2026-09-15T23:00:00.000Z", end_time: "2026-09-16T05:30:00.000Z",
  duration_minutes: 390, quality: null, notes: "slept in the guest room", rev: 1, created_at: "2026-09-16T06:00:00.000Z" };
const tables = (over: Record<string, Row[]> = {}): Record<string, Row[]> => ({
  health_samples: [
    sample("a", "sleep_asleep", 430, "min", "2026-09-16T22:30:00.000Z", "2026-09-17T06:00:00.000Z"), sample("a", "sleep_asleep", 380, "min", "2026-09-17T23:10:00.000Z", "2026-09-18T06:00:00.000Z"),
    sample("a", "hrv_sdnn", 58, "ms", "2026-09-17T23:30:00.000Z"), sample("a", "step_count", 9000, "count", "2026-09-16T12:00:00.000Z", "2026-09-16T13:00:00.000Z"),
    sample("a", "step_count", 11000, "count", "2026-09-17T12:00:00.000Z", "2026-09-17T13:00:00.000Z"), sample("a", "step_count", 2500, "count", "2026-09-18T12:00:00.000Z", "2026-09-18T13:00:00.000Z"),
    sample("a", "body_mass", 80, "kg", "2026-09-17T07:00:00.000Z"), sample("b", "body_mass", 131.3, "kg", "2026-09-17T07:00:00.000Z"),
    sample("b", "step_count", 31337, "count", "2026-09-17T12:00:00.000Z", "2026-09-17T13:00:00.000Z"),
  ],
  manual_sleep_logs: [typed],
  water_log: [{ user_id: "a", local_date: "2026-09-17", cups: 7 }, { user_id: "b", local_date: "2026-09-17", cups: 13 }],
  user_settings: [{ user_id: "a", weight_unit: "lb" }, { user_id: "b", weight_unit: "kg" }], ...over,
});
const read = (range: { from: string; to: string }, user = "a", over?: Record<string, Row[]>) =>
  bodyDays(makeFakeDb({ tables: tables(over) }).client, user, range, { tz: "UTC", today: TODAY });

describe("get_body_days", () => {
  it("puts a night on the morning it ended, leaves out what was not recorded, and averages the days that are over", async () => {
    expect(await read({ from: "2026-09-14", to: TODAY })).toEqual({
      days: [
        { date: "2026-09-16", sleep: "6 h 30 min", steps: 9000 },
        { date: "2026-09-17", sleep: "7 h 10 min", steps: 11000, weight: 176.4, water_cups: 7 },
        { date: "2026-09-18", so_far: true, sleep: "6 h 20 min", hrv_ms: 58, steps: 2500 },
      ],
      averages: { sleep: { average: "6 h 40 min", days: 3 }, hrv_ms: { average: 58, days: 1 }, steps: { average: 10000, days: 2 },
        weight: { average: 176.4, days: 1 }, water_cups: { average: 7, days: 1 } },
      weight_unit: "lb",
    });
  });
  const NY = { tz: "America/New_York", today: TODAY };
  const days = async (health_samples: Row[], clock = NY, over: Record<string, Row[]> = {}) => (await bodyDays(makeFakeDb({ tables: tables({ health_samples, manual_sleep_logs: [], water_log: [], ...over }) }).client,
    "a", { from: "2026-09-16", to: TODAY }, clock)).days;
  const stored = (all: NormalizedSample[], kind: string) => all.map((s, i): Row => ({ ...s, id: `${kind}${i}`, user_id: "a", health_sources: { kind } }));
  it("gives a ring's readiness, heart rate and variability to the morning they belong to", async () => {
    const night = (n: number, score: number) => [
      ...ouraSleepToSamples({ id: `s${n}`, bedtime_start: `2026-09-${n - 1}T23:00:00-04:00`, bedtime_end: `2026-09-${n}T07:00:00-04:00`, total_sleep_duration: 7 * 3600, lowest_heart_rate: score - 10, average_hrv: score }, NY.tz),
      ...ouraReadinessToSamples({ id: `r${n}`, day: `2026-09-${n}`, score }, NY.tz)];
    expect(await days(stored([...night(16, 60), ...night(17, 70), ...night(18, 95), ...night(19, 99)], "oura"))).toMatchObject([
      { date: "2026-09-16", readiness: 60, hrv_ms: 60, resting_heart_rate: 50 }, { date: "2026-09-17", readiness: 70, hrv_ms: 70, resting_heart_rate: 60 },
      { date: "2026-09-18", readiness: 95, hrv_ms: 95, resting_heart_rate: 85 }]);
    const late = ouraSleepToSamples({ id: "late", bedtime_start: "2026-09-18T00:40:00-04:00", bedtime_end: "2026-09-18T07:00:00-04:00", total_sleep_duration: 6 * 3600, average_hrv: 44 }, NY.tz);
    expect(await days(stored(late, "oura"))).toEqual([{ date: "2026-09-18", so_far: true, sleep: "6 h 0 min", hrv_ms: 44 }]);
  });
  it("keeps the dates a watch gives its own figures", async () => {
    const watch = [16, 17, 18].flatMap((n) => [
      sample("a", "sleep_asleep", 420, "min", `2026-09-${n}T03:30:00.000Z`, `2026-09-${n}T10:30:00.000Z`), // 23:30 to 06:30 in New York
      sample("a", "hrv_sdnn", n, "ms", `2026-09-${n}T06:00:00.000Z`), sample("a", "resting_heart_rate", n + 40, "bpm", `2026-09-${n}T14:00:00.000Z`)])
      .map((r) => ({ ...r, tz: NY.tz, device_label: "Watch", health_sources: { kind: "apple_healthkit" } }));
    expect(await days(watch)).toMatchObject([16, 17, 18].map((n) => ({ date: `2026-09-${n}`, sleep: "7 h 0 min", hrv_ms: n, resting_heart_rate: n + 40 })));
  });
  it("calls a nap a nap when no night was recorded, never the night, and leaves it out of the average", async () => {
    const nap = [sample("a", "sleep_asleep", 40, "min", "2026-09-17T18:00:00.000Z", "2026-09-17T18:40:00.000Z"), sample("a", "sleep_asleep", 420, "min", "2026-09-18T03:00:00.000Z", "2026-09-18T10:00:00.000Z")];
    const read = await bodyDays(makeFakeDb({ tables: tables({ health_samples: nap, manual_sleep_logs: [], water_log: [] }) }).client, "a", { from: "2026-09-16", to: TODAY }, NY);
    expect(read.days).toEqual([{ date: "2026-09-17", nap: "0 h 40 min" }, { date: "2026-09-18", so_far: true, sleep: "7 h 0 min" }]);
    expect(read.averages).toMatchObject({ sleep: { average: "7 h 0 min", days: 1 } });
  });
  it("takes the last weigh-in of a day, and pounds when no unit is set, as the rest of the app does", async () => {
    const twice = [sample("a", "body_mass", 82, "kg", "2026-09-17T21:00:00.000Z"), sample("a", "body_mass", 80, "kg", "2026-09-17T11:00:00.000Z")];
    expect(await days(twice, NY, { user_settings: [{ user_id: "a", weight_unit: null }] })).toEqual([{ date: "2026-09-17", weight: 180.8 }]);
  });
  it("answers one day alone, and reads only the person who asked", async () => {
    expect((await read({ from: TODAY, to: TODAY })).days).toMatchObject([{ date: TODAY, sleep: "6 h 20 min" }]);
    expect(await read({ from: "2026-09-14", to: TODAY }, "b")).toMatchObject({ weight_unit: "kg", days: [{ date: "2026-09-17", steps: 31337, weight: 131.3, water_cups: 13 }] });
    expect(JSON.stringify(await read({ from: "2026-09-14", to: TODAY }))).not.toMatch(/31337|131\.3|guest room/);
  });
  it("refuses a range that is too long, backwards or not a date, and fails when a read fails", async () => {
    for (const [from, to] of [["2026-08-01", TODAY], [TODAY, "2026-09-17"], ["2026-02-30", "2026-03-01"]]) await expect(read({ from, to })).rejects.toMatchObject({ code: "bad_range" });
    await expect(read({ from: addIsoDays(TODAY, -MAX_BODY_DAYS), to: TODAY })).rejects.toMatchObject({ code: "bad_range" });
    expect((await read({ from: addIsoDays(TODAY, 1 - MAX_BODY_DAYS), to: TODAY })).days).toHaveLength(3); expect(MAX_BODY_DAYS).toBe(31);
    for (const table of ["health_samples", "manual_sleep_logs", "water_log", "user_settings"]) {
      const { client } = makeFakeDb({ tables: tables(), readErrors: { [table]: { message: "down" } } });
      await expect(bodyDays(client, "a", { from: TODAY, to: TODAY }, { tz: "UTC", today: TODAY }), table).rejects.toBeTruthy();
    }
  });
  it("is a read tool that takes two dates, and counts today by the person's clock on any page", async () => {
    const tool = lookupTool("get_body_days")!;
    expect([tool.effect, tool.input.safeParse({ from: TODAY, to: TODAY }).success, tool.input.safeParse({ from: "yesterday", to: TODAY }).success]).toEqual(["read", true, false]);
    const { client } = makeFakeDb({ tables: tables() });
    const executors = makeExecutors(defaultPorts(client, client, () => "id", { tz: "UTC", date: "2026-09-20", now: NOW }));
    expect(await executors.get_body_days("a", { from: "2026-09-17", to: "2026-09-20" })).toMatchObject({ averages: { steps: { average: 11000, days: 1 } } });
  });
});
