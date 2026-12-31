// @vitest-environment jsdom
/**
 * Lane 4: HealthKit workouts — v2 ingest contract, normalization, helpers, and account-scoped client caches.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { HttpStatusError } from "@/lib/health/cached-read";
import { healthIngestBodySchema, healthIngestEnvelopeSchema } from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { normalizeWorkouts } from "@/lib/health/normalize";
import {
  lastNightWake, presetWorkout, quickSleepBody, sleepCreateSchema, sleepFromHours, summarizeWorkouts,
  workoutCreateSchema, workoutPatchSchema,
} from "@/lib/health/workouts";
import { deleteWorkout, editWorkout, fetchWorkouts, WORKOUTS_CACHE_NAME } from "@/lib/health/workouts-client";
import { DYNAMIC_CACHE_NAME, dynamicUrl, fetchDynamic } from "@/lib/nutrition/dynamic-client";
import { ACCT_A as A, ACCT_B as B, fetchStub, jsonRes, makeWorkoutRow, TZ_NY as TZ } from "./_training_fixtures";

const WORKOUT = { vendor_workout_id: "HK-1", modality: "strength" as const,
  start_time: "2026-09-15T17:00:00-04:00", end_time: "2026-09-15T17:45:00-04:00", active_kcal: 310 };
const env = (extra: Record<string, unknown>) =>
  ({ source_kind: "apple_healthkit", sent_at: "2026-09-15T18:00:00-04:00", tz: TZ, samples: [], ...extra });
const off = fetchStub(async () => { throw new TypeError("offline"); });
const jFetch = (body: unknown, status = 200) => ({ fetchImpl: fetchStub(async () => jsonRes(body, status)) });
beforeEach(() => { localStorage.clear(); unbindAccount(); });

describe("workouts contract, helpers, and caches", () => {
  it("validates v2 ingest payloads and normalizes workouts to UTC with vendor_updated_at precedence", () => {
    const v2 = env({ version: 2, workouts: [WORKOUT], deleted: [{ kind: "workout", vendor_id: "HK-0" }] });
    expect([
      healthIngestBodySchema.safeParse(v2).success,
      healthIngestEnvelopeSchema.safeParse(env({ version: 2, workouts: [WORKOUT] })).success,
      healthIngestBodySchema.safeParse(env({ workouts: [{ ...WORKOUT, end_time: "2026-09-15T16:00:00-04:00" }] })).success,
      healthIngestBodySchema.safeParse(env({ workouts: [{ ...WORKOUT, active_kcal: 20_000 }] })).success,
    ]).toEqual([true, true, false, false]);
    expect(normalizeWorkouts([WORKOUT], TZ, "2026-09-15T22:00:00.000Z")[0]).toEqual({
      vendor_workout_id: "HK-1", modality: "strength", title: null, start_time: "2026-09-15T21:00:00.000Z",
      end_time: "2026-09-15T21:45:00.000Z", tz: TZ, active_kcal: 310, distance_m: null, avg_hr_bpm: null,
      vendor_updated_at: "2026-09-15T22:00:00.000Z",
    });
    const vendored = normalizeWorkouts([{ ...WORKOUT, vendor_updated_at: "2026-09-15T21:50:00Z" }], TZ, "2026-09-15T22:00:00Z");
    expect(vendored[0].vendor_updated_at).toBe("2026-09-15T21:50:00Z");
  });
  it.each(["version", "workouts", "deleted"])("rejects %s from non-healthkit source", (key) => {
    const val = key === "version" ? 2 : key === "workouts" ? [WORKOUT] : [{ kind: "sample", vendor_id: "x" }];
    const body = { ...env({ [key]: val }), source_kind: "apple_health_shortcut" };
    expect([healthIngestBodySchema.safeParse(body).success, healthIngestEnvelopeSchema.safeParse(body).success]).toEqual([false, false]);
  });
  it("summarizes weeks, validates workout/sleep schemas, and anchors lastNightWake accurately", () => {
    const week = summarizeWorkouts([makeWorkoutRow(), makeWorkoutRow({ id: "w2", modality: "endurance", activeKcal: null,
      start: "2026-09-16T10:00:00.000Z", end: "2026-09-16T11:00:00.000Z" })]);
    const now = new Date("2026-09-15T22:00:00.000Z");
    const [w, base] = [presetWorkout("hiit", 20, now, TZ, { rpe: 7 }), presetWorkout("strength", 30, now, TZ)];
    const s = sleepFromHours(7.5, new Date("2026-09-16T11:00:00.000Z"), TZ, 4, "req-1");
    expect([week, w.start, s.start, workoutCreateSchema.safeParse(w).success, sleepCreateSchema.safeParse(s).success,
      sleepCreateSchema.safeParse({ ...s, quality: 6 }).success,
      workoutCreateSchema.safeParse(presetWorkout("strength", 30, now, "NotAZone")).success,
      sleepCreateSchema.safeParse(sleepFromHours(7.5, new Date("2026-09-16T11:00:00.000Z"), "NotAZone", 4, "req-tz")).success,
      workoutPatchSchema.safeParse({ rpe: 5 }).success, workoutPatchSchema.safeParse({ rev: 2, rpe: 5 }).success,
      workoutCreateSchema.safeParse({ ...base, requestId: "req-workout-1" }).success,
      workoutCreateSchema.safeParse({ ...base, requestId: "" }).success,
      workoutCreateSchema.safeParse({ ...base, requestId: "x".repeat(101) }).success])
      .toEqual([{ sessions: 2, minutes: 105, kcal: 310, modalities: [
        { modality: "endurance", sessions: 1, minutes: 60 }, { modality: "strength", sessions: 1, minutes: 45 }] },
      "2026-09-15T21:40:00.000Z", "2026-09-16T03:30:00.000Z", true, true, false, false, false, false, true, true, false, false]);
    const wakeNy = lastNightWake(new Date("2026-09-16T22:00:00.000Z"), TZ);
    const morningNy = new Date("2026-09-16T12:30:00.000Z");
    const wakeTokyo = lastNightWake(new Date("2026-09-16T09:00:00.000Z"), "Asia/Tokyo");
    expect([wakeNy.toISOString(), localDateOf(sleepFromHours(7.5, wakeNy, TZ, 4, "req-eve").start, TZ),
      lastNightWake(morningNy, TZ).toISOString(), wakeTokyo.toISOString(),
      localDateOf(sleepFromHours(8, wakeTokyo, "Asia/Tokyo", null, "req-jp").start, "Asia/Tokyo")])
      .toEqual(["2026-09-16T11:00:00.000Z", "2026-09-15", morningNy.toISOString(), "2026-09-15T22:00:00.000Z", "2026-09-15"]);
  });
  it("files hours typed for an earlier night under that night, on both sides of a clock change, and sends each night as its own entry", () => {
    // New York leaves daylight time on 1 November 2026, so 7 am is 11:00Z before it and 12:00Z after.
    const now = new Date("2026-11-03T14:00:00.000Z"), log = (evening: string | null, sent: Parameters<typeof quickSleepBody>[0] = null) => quickSleepBody(sent, 7.5, null, now, TZ, evening);
    const [last, before, after] = [log(null), log("2026-10-30"), log("2026-10-31")];
    expect([last, before, after].map(({ body }) => [body.start, body.end])).toEqual([["2026-11-03T06:30:00.000Z", "2026-11-03T14:00:00.000Z"],
      ["2026-10-31T03:30:00.000Z", "2026-10-31T11:00:00.000Z"], ["2026-11-01T04:30:00.000Z", "2026-11-01T12:00:00.000Z"]]);
    expect([log(null, last), log("2026-10-30", before)]).toEqual([last, before]);
    expect(new Set([last, before, after, log("2026-10-30", last), log(null, before)].map(({ body }) => body.requestId)).size).toBe(5);
    const stored = { at: last.at, body: last.body }; expect(log(null, stored)).toBe(stored); // Kept by an app version that knew only last night.
  });
  it("caches workouts and dynamic nutrition per account/window and handles errors, 409, delete, and 503", async () => {
    const a = bindAccount(A);
    const live = await fetchWorkouts(a, "2026-09-10", "2026-09-16", jFetch({ workouts: [makeWorkoutRow()] }));
    const same = await fetchWorkouts(a, "2026-09-10", "2026-09-16", { fetchImpl: off });
    const other = await fetchWorkouts(a, "2026-09-11", "2026-09-17", { fetchImpl: off });
    expect([live.offline, live.disabled, live.value, same.offline, same.value?.length, other.offline, other.value])
      .toEqual([false, false, [makeWorkoutRow()], true, 1, true, null]);
    await expect(fetchWorkouts(a, "2026-09-10", "2026-09-16", jFetch({}, 500))).rejects.toMatchObject({ status: 500 });
    await expect(editWorkout(a, "w1", { rev: 1, rpe: 5 }, jFetch({ error: "stale" }, 409)))
      .rejects.toMatchObject({ status: 409, code: "stale" } satisfies Partial<HttpStatusError>);
    const del = fetchStub(async (_u: string, _i?: RequestInit) => new Response(null, { status: 204 }));
    await deleteWorkout(a, "w1", 3, { fetchImpl: del });
    expect([del.mock.calls[0][0], del.mock.calls[0][1]?.method]).toEqual(["/api/health/workouts/w1?rev=3", "DELETE"]);
    localStorage.clear(); const a2 = bindAccount(A); let answer!: (r: Response) => void;
    const pending = fetchWorkouts(a2, "2026-09-10", "2026-09-16",
      { fetchImpl: (() => new Promise<Response>((r) => { answer = r; })) as unknown as typeof fetch });
    bindAccount(B); answer(jsonRes({ workouts: [makeWorkoutRow()] }));
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    expect([localStorage.getItem(`smc:u:${B}:${WORKOUTS_CACHE_NAME}`), localStorage.getItem(`smc:u:${A}:${WORKOUTS_CACHE_NAME}`),
      dynamicUrl("2026-09-15", "2026-09-15", TZ)])
      .toEqual([null, null, "/api/nutrition/dynamic?date=2026-09-15&today=2026-09-15&tz=America%2FNew_York"]);
    const [before, a3] = [Object.keys(localStorage), bindAccount(A)];
    await fetchDynamic(a3, "2026-09-15", "2026-09-15", TZ, jFetch({ status: "active", date: "2026-09-15" }));
    expect([Object.keys(localStorage).filter((k) => !before.includes(k)),
      (await fetchDynamic(a3, "2026-09-16", "2026-09-16", TZ, { fetchImpl: off })).value])
      .toEqual([[`smc:u:${A}:${DYNAMIC_CACHE_NAME}`], null]);
    expect(await fetchDynamic(a3, "2026-09-15", "2026-09-15", TZ, jFetch({ error: "unavailable" }, 503)))
      .toMatchObject({ disabled: true, offline: false, value: null });
    await expect(fetchDynamic(a3, "2026-09-15", "2026-09-15", TZ, jFetch({ error: "rate_limit_unavailable" }, 503)))
      .rejects.toMatchObject({ status: 503, code: "rate_limit_unavailable" });
  });
});
