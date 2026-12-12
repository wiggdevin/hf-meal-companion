// @vitest-environment jsdom
/**
 * Lane 4: HealthKit workouts — the v2 ingest contract, normalization, the shared helpers and the
 * account-scoped client cache (lib/health/cached-read.ts, lib/health/workouts-client.ts,
 * lib/nutrition/dynamic-client.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { healthIngestBodySchema, healthIngestEnvelopeSchema } from "@/lib/health/contract";
import { normalizeWorkouts } from "@/lib/health/normalize";
import {
  lastNightWake, presetWorkout, sleepCreateSchema, sleepFromHours, summarizeWorkouts, workoutCreateSchema,
  workoutPatchSchema, type Workout,
} from "@/lib/health/workouts";
import { localDateOf } from "@/lib/health/daily";
import { deleteWorkout, editWorkout, fetchWorkouts, WORKOUTS_CACHE_NAME } from "@/lib/health/workouts-client";
import { HttpStatusError } from "@/lib/health/cached-read";
import { DYNAMIC_CACHE_NAME, dynamicUrl, fetchDynamic } from "@/lib/nutrition/dynamic-client";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TZ = "America/New_York";

const WORKOUT = { vendor_workout_id: "HK-1", modality: "strength" as const,
  start_time: "2026-09-15T17:00:00-04:00", end_time: "2026-09-15T17:45:00-04:00", active_kcal: 310 };

const envelope = (extra: Record<string, unknown>) => ({ source_kind: "apple_healthkit",
  sent_at: "2026-09-15T18:00:00-04:00", tz: TZ, samples: [], ...extra });

const row = (over: Partial<Workout> = {}): Workout => ({ id: "w1", modality: "strength", title: null,
  start: "2026-09-15T21:00:00.000Z", end: "2026-09-15T21:45:00.000Z", tz: TZ, activeKcal: 310,
  distanceM: null, avgHrBpm: null, rpe: null, notes: null, source: "manual", rev: 1, ...over });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => { localStorage.clear(); unbindAccount(); });

describe("v2 ingest contract", () => {
  it("accepts version 2, workouts and deletes from apple_healthkit", () => {
    const parsed = healthIngestBodySchema.safeParse(envelope({ version: 2, workouts: [WORKOUT],
      deleted: [{ kind: "workout", vendor_id: "HK-0" }] }));
    expect(parsed.success).toBe(true);
    expect(healthIngestEnvelopeSchema.safeParse(envelope({ version: 2, workouts: [WORKOUT] })).success).toBe(true);
  });

  it.each(["version", "workouts", "deleted"])("rejects %s from any other source kind", (key) => {
    const value = key === "version" ? 2 : key === "workouts" ? [WORKOUT] : [{ kind: "sample", vendor_id: "x" }];
    const body = { ...envelope({ [key]: value }), source_kind: "apple_health_shortcut" };
    expect(healthIngestBodySchema.safeParse(body).success).toBe(false);
    expect(healthIngestEnvelopeSchema.safeParse(body).success).toBe(false);
  });

  it("rejects a workout that ends before it starts, or over the kcal cap", () => {
    const backwards = { ...WORKOUT, end_time: "2026-09-15T16:00:00-04:00" };
    expect(healthIngestBodySchema.safeParse(envelope({ workouts: [backwards] })).success).toBe(false);
    expect(healthIngestBodySchema.safeParse(envelope({ workouts: [{ ...WORKOUT, active_kcal: 20_000 }] })).success)
      .toBe(false);
  });
});

describe("normalizeWorkouts", () => {
  it("writes UTC instants, the payload zone and nulls for missing numbers", () => {
    const [w] = normalizeWorkouts([WORKOUT], TZ, "2026-09-15T22:00:00.000Z");
    expect(w).toEqual({ vendor_workout_id: "HK-1", modality: "strength", title: null,
      start_time: "2026-09-15T21:00:00.000Z", end_time: "2026-09-15T21:45:00.000Z", tz: TZ,
      active_kcal: 310, distance_m: null, avg_hr_bpm: null, vendor_updated_at: "2026-09-15T22:00:00.000Z" });
  });

  it("keeps the vendor's own updated time over the send time", () => {
    const [w] = normalizeWorkouts([{ ...WORKOUT, vendor_updated_at: "2026-09-15T21:50:00Z" }], TZ, "2026-09-15T22:00:00Z");
    expect(w.vendor_updated_at).toBe("2026-09-15T21:50:00Z");
  });
});

describe("workout and sleep helpers", () => {
  it("summarizes a week by sessions, minutes, kcal and modality", () => {
    const week = summarizeWorkouts([row(), row({ id: "w2", modality: "endurance", activeKcal: null,
      start: "2026-09-16T10:00:00.000Z", end: "2026-09-16T11:00:00.000Z" })]);
    expect(week).toEqual({ sessions: 2, minutes: 105, kcal: 310, modalities: [
      { modality: "endurance", sessions: 1, minutes: 60 }, { modality: "strength", sessions: 1, minutes: 45 }] });
  });

  it("builds a preset session ending now that passes the create schema", () => {
    const now = new Date("2026-09-15T22:00:00.000Z");
    const w = presetWorkout("hiit", 20, now, TZ, { rpe: 7 });
    expect(w.start).toBe("2026-09-15T21:40:00.000Z");
    expect(workoutCreateSchema.safeParse(w).success).toBe(true);
  });

  it("builds a hand-logged night that passes the sleep schema", () => {
    const s = sleepFromHours(7.5, new Date("2026-09-16T11:00:00.000Z"), TZ, 4, "req-1");
    expect(s.start).toBe("2026-09-16T03:30:00.000Z");
    expect(sleepCreateSchema.safeParse(s).success).toBe(true);
    expect(sleepCreateSchema.safeParse({ ...s, quality: 6 }).success).toBe(false);
  });

  it("rejects invalid IANA time zones on workout and sleep create schemas", () => {
    const now = new Date("2026-09-15T22:00:00.000Z");
    const w = presetWorkout("strength", 30, now, "NotAZone");
    expect(workoutCreateSchema.safeParse(w).success).toBe(false);
    const s = sleepFromHours(7.5, new Date("2026-09-16T11:00:00.000Z"), "NotAZone", 4, "req-tz");
    expect(sleepCreateSchema.safeParse(s).success).toBe(false);
  });

  it("anchors lastNightWake to 07:00 local in the afternoon/evening and keeps now before noon", () => {
    // 18:00 EDT on 2026-09-16 -> anchors wake to 07:00 EDT (11:00Z), so 7.5h starts 23:30 EDT on 2026-09-15.
    const eveningNy = new Date("2026-09-16T22:00:00.000Z");
    const wakeNy = lastNightWake(eveningNy, "America/New_York");
    expect(wakeNy.toISOString()).toBe("2026-09-16T11:00:00.000Z");
    const s = sleepFromHours(7.5, wakeNy, "America/New_York", 4, "req-eve");
    expect(localDateOf(s.start, "America/New_York")).toBe("2026-09-15");

    // 08:30 EDT on 2026-09-16 -> before noon, keeps exact submission instant.
    const morningNy = new Date("2026-09-16T12:30:00.000Z");
    expect(lastNightWake(morningNy, "America/New_York").toISOString()).toBe(morningNy.toISOString());

    // Positive UTC offset: 18:00 JST on 2026-09-16 (09:00Z) -> 07:00 JST (2026-09-15T22:00:00Z).
    const eveningTokyo = new Date("2026-09-16T09:00:00.000Z");
    const wakeTokyo = lastNightWake(eveningTokyo, "Asia/Tokyo");
    expect(wakeTokyo.toISOString()).toBe("2026-09-15T22:00:00.000Z");
    const sTokyo = sleepFromHours(8, wakeTokyo, "Asia/Tokyo", null, "req-jp");
    expect(localDateOf(sTokyo.start, "Asia/Tokyo")).toBe("2026-09-15");
  });

  it("requires the last-seen rev on an edit", () => {
    expect(workoutPatchSchema.safeParse({ rpe: 5 }).success).toBe(false);
    expect(workoutPatchSchema.safeParse({ rev: 2, rpe: 5 }).success).toBe(true);
  });

  it("accepts optional requestId on workoutCreateSchema within bounds", () => {
    const base = presetWorkout("strength", 30, new Date("2026-09-15T22:00:00.000Z"), TZ);
    expect(workoutCreateSchema.safeParse({ ...base, requestId: "req-workout-1" }).success).toBe(true);
    expect(workoutCreateSchema.safeParse({ ...base, requestId: "" }).success).toBe(false);
    expect(workoutCreateSchema.safeParse({ ...base, requestId: "x".repeat(101) }).success).toBe(false);
  });
});

describe("workouts client cache", () => {
  it("a server error rejects and never replays the cached answer", async () => {
    const a = bindAccount(A);
    const ok = vi.fn(async () => json({ workouts: [row()] }));
    await fetchWorkouts(a, "2026-09-10", "2026-09-16", { fetchImpl: ok as unknown as typeof fetch });
    const boom = vi.fn(async () => new Response("{}", { status: 500 }));
    await expect(fetchWorkouts(a, "2026-09-10", "2026-09-16", { fetchImpl: boom as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 500 });
  });

  it("caches the server's answer per window and replays it offline for that window only", async () => {
    const a = bindAccount(A);
    const ok = vi.fn(async () => json({ workouts: [row()] }));
    const live = await fetchWorkouts(a, "2026-09-10", "2026-09-16", { fetchImpl: ok as unknown as typeof fetch });
    expect(live).toMatchObject({ offline: false, disabled: false });
    expect(live.value).toHaveLength(1);

    const down = vi.fn(async () => { throw new TypeError("offline"); });
    const same = await fetchWorkouts(a, "2026-09-10", "2026-09-16", { fetchImpl: down as unknown as typeof fetch });
    expect(same.offline).toBe(true);
    expect(same.value).toHaveLength(1);
    const other = await fetchWorkouts(a, "2026-09-11", "2026-09-17", { fetchImpl: down as unknown as typeof fetch });
    expect(other).toMatchObject({ offline: true, value: null });
  });

  it("files the cache under the account and caches nothing for an account that changed", async () => {
    const a = bindAccount(A);
    let answer!: (r: Response) => void;
    const pending = fetchWorkouts(a, "2026-09-10", "2026-09-16",
      { fetchImpl: (() => new Promise<Response>((r) => { answer = r; })) as unknown as typeof fetch });
    bindAccount(B);
    answer(json({ workouts: [row()] }));
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    expect(localStorage.getItem(`smc:u:${B}:${WORKOUTS_CACHE_NAME}`)).toBeNull();
    expect(localStorage.getItem(`smc:u:${A}:${WORKOUTS_CACHE_NAME}`)).toBeNull();
  });

  it("surfaces a stale edit as a 409 with the server's code", async () => {
    const a = bindAccount(A);
    const stale = vi.fn(async () => json({ error: "stale" }, 409));
    await expect(editWorkout(a, "w1", { rev: 1, rpe: 5 }, { fetchImpl: stale as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 409, code: "stale" } satisfies Partial<HttpStatusError>);
  });

  it("deletes with the last-seen rev", async () => {
    const a = bindAccount(A);
    const del = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    await deleteWorkout(a, "w1", 3, { fetchImpl: del as unknown as typeof fetch });
    expect(del.mock.calls[0][0]).toBe("/api/health/workouts/w1?rev=3");
    expect(del.mock.calls[0][1]?.method).toBe("DELETE");
  });
});

describe("dynamic nutrition client", () => {
  it("sends the phone's day and zone", () => {
    expect(dynamicUrl("2026-09-15", "2026-09-15", TZ))
      .toBe("/api/nutrition/dynamic?date=2026-09-15&today=2026-09-15&tz=America%2FNew_York");
  });

  it("keeps the last answer for that date only and never writes Settings", async () => {
    const a = bindAccount(A);
    const before = Object.keys(localStorage);
    const ok = vi.fn(async () => json({ status: "held", date: "2026-09-15" }));
    await fetchDynamic(a, "2026-09-15", "2026-09-15", TZ, { fetchImpl: ok as unknown as typeof fetch });
    const added = Object.keys(localStorage).filter((k) => !before.includes(k));
    expect(added).toEqual([`smc:u:${A}:${DYNAMIC_CACHE_NAME}`]);
    const down = vi.fn(async () => { throw new TypeError("offline"); });
    const otherDay = await fetchDynamic(a, "2026-09-16", "2026-09-16", TZ, { fetchImpl: down as unknown as typeof fetch });
    expect(otherDay.value).toBeNull();
  });

  it("reads an explicit feature-off 503 as disabled without replaying cached active numbers", async () => {
    const a = bindAccount(A);
    const ok = vi.fn(async () => json({ status: "active", date: "2026-09-15" }));
    await fetchDynamic(a, "2026-09-15", "2026-09-15", TZ, { fetchImpl: ok as unknown as typeof fetch });
    const off = vi.fn(async () => json({ error: "unavailable" }, 503));
    const read = await fetchDynamic(a, "2026-09-15", "2026-09-15", TZ, { fetchImpl: off as unknown as typeof fetch });
    expect(read).toMatchObject({ disabled: true, offline: false, value: null });
  });

  it("rejects transient 503 errors (e.g. rate_limit_unavailable) instead of returning cached numbers", async () => {
    const a = bindAccount(A);
    const ok = vi.fn(async () => json({ status: "active", date: "2026-09-15" }));
    await fetchDynamic(a, "2026-09-15", "2026-09-15", TZ, { fetchImpl: ok as unknown as typeof fetch });
    const transient = vi.fn(async () => json({ error: "rate_limit_unavailable" }, 503));
    await expect(fetchDynamic(a, "2026-09-15", "2026-09-15", TZ, { fetchImpl: transient as unknown as typeof fetch }))
      .rejects.toMatchObject({ status: 503, code: "rate_limit_unavailable" });
  });
});
