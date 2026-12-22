import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { localDateOf, rollUpDay } from "@/lib/health/daily";
import { normalizeHealthKit, normalizeWorkouts } from "@/lib/health/normalize";
import { summarizeWorkouts, workoutCreateSchema, workoutMinutes } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { HttpError } from "@/lib/server/auth";
import { dayProgress } from "@/lib/server/dynamic-nutrition";
import { applyIngest } from "@/lib/server/health-ingest";
import { applySessionOps, createSession, getSession, listSessions } from "@/lib/server/training-sessions";
import { listWorkouts, updateWorkout } from "@/lib/server/workouts";
import { trainingOpSchema, trainingStartSchema } from "@/lib/training/schema";
import {
  HEALTHKIT_V2_STRENGTH_SESSION, USER_ID, callMcpTool, fakeClient, liquidInput, migrationText, workoutRow,
} from "@/tests/fixtures/jados-health";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";
import { NY_TZ as NY } from "./_daily_harness";

const ROOT = path.resolve(__dirname, "../.."), LA = "America/Los_Angeles";
const iso = (ms: number) => new Date(ms).toISOString();
const wkClient = (row: ReturnType<typeof workoutRow>) => fakeClient(() => ({ data: [row], error: null })).client;
const ae = (value: number, start_time: string, end_time: string, vendor_sample_id: string) =>
  ({ type: "active_energy", value, unit: "kcal", start_time, end_time, vendor_sample_id, device_label: "Watch" });
function offsetMinutes(zone: string, ms: number): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
    .formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")!.value;
  const m = /GMT([+-]\d+)?(?::(\d+))?/.exec(name)!, h = Number(m[1] ?? 0);
  return h * 60 + Math.sign(h) * Number(m[2] ?? 0);
}
function transitions(zone: string, year: number) {
  const out: { at: number; before: number; after: number }[] = [];
  for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 3_600_000) {
    const a = offsetMinutes(zone, t), b = offsetMinutes(zone, t + 3_600_000);
    if (a === b) continue;
    let lo = t, hi = t + 3_600_000;
    while (hi - lo > 60_000) { const mid = (lo + hi) / 2; if (offsetMinutes(zone, mid) === a) lo = mid; else hi = mid; }
    out.push({ at: hi, before: a, after: b });
  }
  return out;
}
const [spring, fall] = transitions(NY, 2027);
const listed = async (id: string, start_time: string, end_time: string, tz: string, day: string) =>
  (await listWorkouts(wkClient(workoutRow({ id, start_time, end_time, tz })), USER_ID, day, day)).map((w) => w.id);
const httpError = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { if (e instanceof HttpError) return e; throw e; }
  throw new Error("expected an HttpError");
};
const shared = () => {
  const db = new TrainingDb(), client = db.client(USER_ID);
  const at = (m: number) => new Date(Date.parse("2027-03-10T18:00:00.000Z") + m * 60_000);
  const start = (kind: "lift" | "run", origin: "web" | "ios", m = 0) =>
    trainingStartSchema.parse({ id: randomUUID(), kind, origin, tz: NY, startedAt: at(m).toISOString() });
  const op = (m: number, body: Record<string, unknown>) =>
    trainingOpSchema.parse({ opId: randomUUID(), at: at(m).toISOString(), ...body });
  return { db, client, at, start, op };
};

describe("2027 US DST transitions, dayProgress (JE-007), and midnight", () => {
  it("handles DST transitions, 60m sessions, spring HK energy, and local-midnight split", async () => {
    expect([spring, fall].map((t) => localDateOf(iso(t.at), NY))).toEqual(["2027-03-14", "2027-11-07"]);
    expect([spring, fall]).toMatchObject([{ before: -300, after: -240 }, { before: -240, after: -300 }]);
    for (const [id, tr, day, prev] of [["w-spring", spring, "2027-03-14", "2027-03-13"], ["w-fall", fall, "2027-11-07"]] as const) {
      const start = iso(tr.at - 30 * 60_000), end = iso(tr.at + 30 * 60_000);
      expect([workoutMinutes({ start, end }), await listed(id, start, end, NY, day)]).toEqual([60, [id]]);
      if (prev) expect(await listed(id, start, end, NY, prev)).toEqual([]);
    }
    expect(rollUpDay(normalizeHealthKit({ samples: [
      ae(40, iso(spring.at - 30 * 60_000), iso(spring.at), "FIXTURE-AE-DST-1"),
      ae(45, iso(spring.at), iso(spring.at + 30 * 60_000), "FIXTURE-AE-DST-2"),
    ] }, NY).samples, NY)).toMatchObject({ local_date: "2027-03-14", active_kcal: 85 });
    const start = "2027-03-13T04:30:00.000Z", mid = "2027-03-13T05:00:00.000Z", end = "2027-03-13T05:30:00.000Z";
    expect([await listed("w-midnight", start, end, NY, "2027-03-12"), await listed("w-midnight", start, end, NY, "2027-03-13")])
      .toEqual([["w-midnight"], []]);
    const byDay = Object.groupBy(normalizeHealthKit({ samples: [
      ae(160, start, mid, "FIXTURE-AE-MID-1"), ae(150, mid, end, "FIXTURE-AE-MID-2"),
    ] }, NY).samples, (s) => localDateOf(s.start_time, s.tz));
    expect([rollUpDay(byDay["2027-03-12"]!, NY).active_kcal, rollUpDay(byDay["2027-03-13"]!, NY).active_kcal]).toEqual([160, 150]);
    expect(computeLiquidDynamicNutrition(liquidInput({ date: "2027-03-12", asOf: end,
      todayWorkouts: [{ modality: "strength", start, end, activeKcal: 310, rpe: null, source: "apple_healthkit" }],
      todayActiveEnergy: { kcal: 160, coverage: "intervals", windows: [{ start, end: mid }] } })).exercise.addedKcal).toBe(0);
    expect(computeLiquidDynamicNutrition(liquidInput({ date: "2027-03-12", asOf: end,
      todayWorkouts: [{ modality: "strength", start, end, activeKcal: 310, rpe: null, source: "apple_healthkit" }],
      todayActiveEnergy: { kcal: 160, coverage: "intervals", windows: [
        { start: "2027-03-13T04:00:00.000Z", end: mid, kcal: 160 }, { start: mid, end: "2027-03-13T06:00:00.000Z", kcal: 150 }] },
    })).exercise.addedKcal).toBe(0);
  });

  it.each([
    ["a synced session the hours hold in full", "apple_healthkit", 320, 0],
    ["a synced session in an hour with 30 kcal of walking", "apple_healthkit", 30, 270],
    ["a logged session in an hour with 30 kcal of walking", "manual", 30, 270],
  ])("hourly totals: %s", (_name, source, kcal, added) => {
    const [start, end] = ["2027-03-12T18:00:00.000Z", "2027-03-12T19:00:00.000Z"];
    expect(computeLiquidDynamicNutrition(liquidInput({ date: "2027-03-12", asOf: "2027-03-12T20:00:00.000Z",
      todayWorkouts: [{ modality: "strength", start, end, activeKcal: 300, rpe: null, source }],
      todayActiveEnergy: { kcal, coverage: "intervals", windows: [{ start, end, kcal }] } })).exercise.addedKcal).toBe(added);
  });
  it("hourly totals: one minute inside a quiet hour does not hold a whole session", () => {
    expect(computeLiquidDynamicNutrition(liquidInput({ date: "2027-03-12", asOf: "2027-03-12T21:00:00.000Z",
      todayWorkouts: [{ modality: "strength", start: "2027-03-12T18:59:00.000Z", end: "2027-03-12T19:59:00.000Z",
        activeKcal: 300, rpe: null, source: "apple_healthkit" }],
      todayActiveEnergy: { kcal: 5, coverage: "intervals", windows: [
        { start: "2027-03-12T18:00:00.000Z", end: "2027-03-12T19:00:00.000Z", kcal: 5 }] } })).exercise.addedKcal).toBeGreaterThan(290);
  });
  it("hourly totals: a session's energy counts once, and two sessions cannot share the same energy", () => {
    const at = (t: string) => `2027-03-12T${t}:00.000Z`;
    const added = (sessions: [string, string, number][], kcal: number) => computeLiquidDynamicNutrition(liquidInput({
      date: "2027-03-12", asOf: at("21:00"), todayWorkouts: sessions.map(([start, end, activeKcal]) =>
        ({ modality: "strength", start: at(start), end: at(end), activeKcal, rpe: null, source: "apple_healthkit" })),
      todayActiveEnergy: { kcal, coverage: "intervals", windows: [{ start: at("18:00"), end: at("19:00"), kcal }] } })).exercise.addedKcal;
    expect(added([["18:30", "19:30", 300]], 300)).toBe(0); // all recorded before 19:00
    expect(added([["18:00", "18:20", 100], ["18:30", "18:50", 100]], 100)).toBe(100);
    expect(added([["18:00", "18:20", 100], ["18:30", "18:50", 100]], 200)).toBe(0);
    expect(added([["18:00", "18:20", 100], ["18:00", "18:20", 100]], 100)).toBe(0); // the same session twice
    expect(added([["18:00", "18:20", 100], ["18:00", "18:20", 100], ["18:30", "18:50", 100]], 200)).toBe(0);
  });

  it.each([
    ["2027-03-14", new Date(spring.at), 120 / 1380], ["2027-11-07", new Date(fall.at + 30 * 60_000), 150 / 1500],
    ["2027-03-10", new Date("2027-03-10T17:00:00.000Z"), 720 / 1440],
    ["2027-03-09", new Date("2027-03-10T17:00:00.000Z"), 1], ["2027-03-11", new Date("2027-03-10T17:00:00.000Z"), 0],
  ])("JE-007 dayProgress(%s) = %f", (date, now, exp) => expect(dayProgress(date, NY, now)).toBeCloseTo(exp, 6));
});

describe("travel/delayed import (JE-005) & MCP zones (JE-006, JE-012)", () => {
  const rec = { vendor_workout_id: "FIXTURE-WK-TRAVEL", modality: "endurance" as const,
    start_time: "2027-03-11T05:30:00.000Z", end_time: "2027-03-11T06:15:00.000Z", active_kcal: 280 };
  const body = { ...HEALTHKIT_V2_STRENGTH_SESSION, tz: LA, sent_at: "2027-03-11T23:00:00.000Z",
    samples: [ae(280, rec.start_time, rec.end_time, "FIXTURE-AE-TRAVEL")], workouts: [rec] };
  type Row = { start_time: string; end_time: string; tz: string; vendor_updated_at?: string };
  async function ingest() {
    const { client, calls } = fakeClient((t) => t === "rpc:health_ingest_record_v2"
      ? { data: [{ event_id: "e1", is_new: true, accepted: 1, updated: 0, skipped: 0,
        workouts_written: 1, workouts_skipped: 0, deleted: 0 }], error: null } : { data: null, error: null });
    expect((await applyIngest(client, { id: "src-hk", userId: USER_ID, kind: "apple_healthkit" },
      body, new Date(body.sent_at))).status).toBe("applied");
    const p = calls.find((c) => c.table === "rpc:health_ingest_record_v2")?.args[0] as { p_workouts: Row[]; p_samples: Row[] };
    return { w: p.p_workouts[0], s: p.p_samples[0] };
  }

  it("JE-005 pins sync-time zone/sent_at/2027-03-10 filing and static upsert rules", async () => {
    const { w, s } = await ingest();
    expect([w.tz, s.tz, w.vendor_updated_at, s.vendor_updated_at]).toEqual([LA, LA, body.sent_at, body.sent_at]);
    expect(await listed("w-travel", w.start_time, w.end_time, w.tz, "2027-03-10")).toEqual(["w-travel"]);
    expect(migrationText("20270113090100_health_ingest_v2.sql")).toMatch(/do update\s+set[^;]*\btz = excluded\.tz/);
    expect(normalizeWorkouts([{ ...rec }], LA, "2027-03-12T00:00:00.000Z")[0].vendor_updated_at).toBe("2027-03-12T00:00:00.000Z");
    const set = /on conflict \(user_id, source_id, dedupe_key\) do update\s+set([\s\S]*?)where/i
      .exec(migrationText("20261230091000_health_ingest_record.sql"))?.[1] ?? "";
    expect([/value = excluded\.value/, /start_time = excluded\.start_time/, /\btz = excluded\.tz/].every((re) => re.test(set))).toBe(true);
  });

  it.fails("JE-005 a workout imported after travel stays on the local day it was recorded (2027-03-11)", async () => {
    const { w } = await ingest();
    expect(await listed("w-travel", w.start_time, w.end_time, w.tz, "2027-03-11")).toEqual(["w-travel"]);
  });

  it.fails("JE-005 energy imported after travel stays on the local day it was recorded (2027-03-11)", async () => {
    const { s } = await ingest();
    expect(localDateOf(s.start_time, s.tz)).toBe("2027-03-11");
  });

  it("JE-006 & JE-012 apply account zone, fail closed on read error, and warn on UTC fallback", async () => {
    const wArgs = { requestId: "workout-1", modality: "strength",
      start: "2027-03-11T01:00:00.000Z", end: "2027-03-11T01:45:00.000Z" };
    const sArgs = { requestId: "sleep-1", start: "2027-03-11T04:00:00.000Z", end: "2027-03-11T12:00:00.000Z" };
    const dbFor = (settings: { data: unknown; error: unknown }, row: (ins?: Record<string, string>) => unknown) =>
      fakeClient((t, mine) => t === "user_settings" ? settings
        : { data: row(mine.find((c) => c.op === "insert")?.args[0] as Record<string, string> | undefined), error: null });
    const wRow = (ins?: Record<string, string>) =>
      ins ? workoutRow({ id: "w-mcp", start_time: ins.start_time, end_time: ins.end_time, tz: ins.tz }) : null;
    const ny = dbFor({ data: { time_zone: NY }, error: null }, wRow);
    await callMcpTool(ny.client, "log_workout", wArgs);
    const ins = ny.calls.find((c) => c.op === "insert")!.args[0] as { tz: string; start_time: string };
    expect([ins.tz, localDateOf(ins.start_time, ins.tz)]).toEqual([NY, "2027-03-10"]);
    const fail = dbFor({ data: null, error: { message: "timeout" } }, () => null);
    expect([(await callMcpTool(fail.client, "log_workout", wArgs)).isError, fail.calls.some((c) => c.op === "insert")])
      .toEqual([true, false]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const none = dbFor({ data: { time_zone: null }, error: null }, wRow);
      await callMcpTool(none.client, "log_workout", wArgs);
      expect((none.calls.find((c) => c.op === "insert")!.args[0] as { tz: string }).tz).toBe("UTC");
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/mcp log_workout.*UTC/));
    } finally { warn.mockRestore(); }
    const log = async (settings: { data: unknown; error: unknown }, extra = {}) => {
      const db = dbFor(settings, () => ({ id: "s-1", start_time: sArgs.start, end_time: sArgs.end, created_at: sArgs.end }));
      const out = await callMcpTool(db.client, "log_sleep", { ...sArgs, ...extra });
      return { failed: out.isError === true,
        savedOn: (db.calls.find((c) => c.op === "insert")?.args[0] as { local_date: string } | undefined)?.local_date };
    };
    const acct = { data: { time_zone: NY }, error: null };
    expect([await log(acct), await log(acct, { tz: "Asia/Tokyo" }), await log({ data: null, error: { message: "timeout" } })])
      .toEqual([{ failed: false, savedOn: "2027-03-10" }, { failed: false, savedOn: "2027-03-11" },
        { failed: true, savedOn: undefined }]);
  });
});

describe("GAP-01/02/03 & concurrent session edits", () => {
  it("GAP-01 resumes across devices, blocks concurrent start (409), and validates one-tap end", async () => {
    const { db, client, at, start, op } = shared();
    const phone = start("lift", "ios");
    await createSession(client, USER_ID, phone, [op(10, { type: "pause" })], at(10));
    expect((await listSessions(client, USER_ID)).active)
      .toMatchObject({ id: phone.id, origin: "ios", tz: NY, status: "paused", endedAt: null });
    await applySessionOps(client, USER_ID, phone.id, [op(40, { type: "resume" }), op(60, { type: "finish" })], at(60));
    expect([db.sessions(USER_ID).length, db.workouts(USER_ID).length]).toEqual([1, 1]);
    expect(summarizeWorkouts(await listWorkouts(client, USER_ID, "2027-03-10", "2027-03-10")))
      .toMatchObject({ sessions: 1, minutes: 30 });
    const c = shared();
    await createSession(c.client, USER_ID, c.start("lift", "ios"), [], c.at(0));
    const e = await httpError(createSession(c.client, USER_ID, c.start("lift", "web", 1), [], c.at(1)));
    expect([e.status, e.code, c.db.sessions(USER_ID).length]).toEqual([409, "active_session", 1]);
    const base = { modality: "strength", start: "2027-03-10T18:00:00.000Z", tz: NY };
    expect([workoutCreateSchema.safeParse(base).success,
      workoutCreateSchema.safeParse({ ...base, end: base.start }).success,
      workoutCreateSchema.safeParse({ ...base, end: "2027-03-10T19:00:00.000Z" }).success]).toEqual([false, false, true]);
  });

  it("GAP-02/03 stores lift details & manual runs, and keeps recording APIs out of MealCompanion", async () => {
    const { client, at, start, op } = shared();
    const s = start("lift", "web"), setId = randomUUID(), suggestion = { load: 62.5, unit: "kg", reps: 8 };
    await createSession(client, USER_ID, s, [
      op(1, { type: "set_add", setId, exercise: "Squat", fields: { suggestion } }),
      op(3, { type: "set_complete", setId, baseRev: 1, actual: { load: 60, unit: "kg", reps: 5, rpe: 8 }, restSeconds: 120 }),
    ], at(3));
    const stored = await getSession(client, USER_ID, s.id);
    expect(stored.sets[0]).toMatchObject({ done: true, load: 60, unit: "kg", reps: 5, rpe: 8, suggestion });
    expect(stored.rest).toMatchObject({ endsAt: at(5).toISOString() });
    for (const [m, details] of [[0, { distanceM: 5000 }], [60, undefined]] as const) {
      await createSession(client, USER_ID, start("run", "web", m),
        [op(m + 28, { type: "finish", baseRev: 1, details })], at(m + 28));
    }
    expect((await listWorkouts(client, USER_ID, "2027-03-10", "2027-03-10")).map((w) =>
      [w.modality, w.distanceM, w.activeKcal, w.source])).toEqual([["endurance", null, null, "manual"],
      ["endurance", 5000, null, "manual"]]);
    const swift = readdirSync(path.join(ROOT, "apple/MealCompanion"), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".swift")).map((f) => path.join(ROOT, "apple/MealCompanion", f))
      .filter((f) => /HKWorkoutSession|HKLiveWorkoutBuilder|HKWorkoutRouteBuilder|CLLocationManager|BGTaskScheduler/
        .test(readFileSync(f, "utf8")));
    expect(swift).toEqual([]);
    expect(readFileSync(path.join(ROOT, "apple/MealCompanion/Apps/iOS/Info.plist"), "utf8"))
      .not.toMatch(/UIBackgroundModes|NSLocation/);
  });

  it.each([
    ["stale rev", { id: "w-1", rev: 2 }, { rev: 1, rpe: 7 }, [409, "stale"]],
    ["same-rev race loser", { id: "w-1", rev: 1 }, { rev: 1, rpe: 8 }, [409, "stale"]],
    ["vendor-owned HK field", { id: "w-hk", source_id: "src-hk", active_kcal: 350,
      health_sources: { kind: "apple_healthkit" } }, { rev: 1, activeKcal: 500 }, [422, "vendor_owned"]],
  ])("rejects concurrent edit: %s", async (_, rowOver, patch, expected) => {
    const stored = workoutRow({ start_time: "2027-03-10T18:00:00.000Z", end_time: "2027-03-10T19:00:00.000Z", ...rowOver });
    const client = fakeClient((_t, mine) =>
      mine.some((c) => c.op === "update") ? { data: null, error: null } : { data: stored, error: null }).client;
    const e = await httpError(updateWorkout(client, USER_ID, stored.id, patch));
    expect([e.status, e.code]).toEqual(expected);
  });
});
