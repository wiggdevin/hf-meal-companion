/**
 * JADOS 05a / 06 audit (Lane E): one session, one energy contribution. The same workout and the
 * same active energy arrive from HealthKit, a hand log, a re-import and a delayed import; each case
 * below says what the day must show. A reproduced defect is an `it.fails("JE-NNN …")` whose body
 * holds the one expected behaviour, beside a passing twin that pins today's actual value, so the
 * defect stays executable and CI stays green until the fix lands (then flip `it.fails` to `it`).
 */
import { describe, expect, it } from "vitest";
import type { NormalizedSample } from "@/lib/health/contract";
import { healthIngestBodySchema } from "@/lib/health/contract";
import { rollUpDay } from "@/lib/health/daily";
import { dedupeKey } from "@/lib/health/dedupe";
import { normalizeHealthAutoExport, normalizeHealthKit, normalizeWorkouts } from "@/lib/health/normalize";
import { presetWorkout, summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { createWorkout } from "@/lib/server/workouts";
import {
  HEALTHKIT_V2_STRENGTH_SESSION, USER_ID, callMcpTool, fakeClient, fixtureHealthKitWorkout, liquidInput,
  manualCopyOfFixtureWorkout, workoutRow,
} from "@/tests/fixtures/jados-health";

const ZONE = "America/New_York";
const SENT_AT = new Date(HEALTHKIT_V2_STRENGTH_SESSION.sent_at);

/** The fixture's HealthKit samples plus a morning walk: 600 kcal of Apple Health energy in all. */
function healthKitDay(): NormalizedSample[] {
  const walk = { type: "active_energy", value: 250, unit: "kcal",
    start_time: "2027-03-10T13:00:00.000Z", end_time: "2027-03-10T13:30:00.000Z",
    vendor_sample_id: "FIXTURE-AE-0003", device_label: "Watch" };
  const { samples, rejected } = normalizeHealthKit(
    { ...HEALTHKIT_V2_STRENGTH_SESSION, samples: [...HEALTHKIT_V2_STRENGTH_SESSION.samples, walk] }, ZONE);
  expect(rejected).toEqual([]);
  return samples.map((s) => ({ ...s, source_kind: "apple_healthkit" }));
}

/** The same 600 kcal as a Health Auto Export daily aggregate (one row per day, the export default). */
function healthAutoExportDay(): NormalizedSample[] {
  const payload = { data: { metrics: [{ name: "active_energy", units: "kcal",
    data: [{ date: "2027-03-10 00:00:00 -0500", qty: 600, source: "Apple Watch" }] }] } };
  const { samples, rejected } = normalizeHealthAutoExport(payload, ZONE, SENT_AT);
  expect(rejected).toEqual([]);
  return samples.map((s) => ({ ...s, source_kind: "health_auto_export" }));
}

function asWorkout(id: string, w: { modality: Workout["modality"]; start: string; end: string;
    activeKcal: number | null; rpe: number | null; source?: string }): Workout {
  return { id, modality: w.modality, title: null, start: w.start, end: w.end, tz: ZONE,
    activeKcal: w.activeKcal, distanceM: null, avgHrBpm: null, rpe: w.rpe, notes: null,
    source: w.source ?? "manual", rev: 1 };
}

describe("duplicate active energy (JE-001)", () => {
  it("one provider alone totals the day once", () => {
    expect(rollUpDay(healthKitDay(), ZONE).active_kcal).toBe(600);
    expect(rollUpDay(healthAutoExportDay(), ZONE).active_kcal).toBe(600);
  });

  it("a re-sent HealthKit sample (same UUID) has the same dedupe key, so the upsert keeps one row", () => {
    const [first] = healthKitDay();
    const again = { ...first, vendor_updated_at: "2027-03-11T08:00:00.000Z" };
    expect(dedupeKey(again)).toBe(dedupeKey(first));
  });

  it("JE-001 HealthKit + Health Auto Export of the same Apple Health energy counts it once", () => {
    const day = rollUpDay([...healthKitDay(), ...healthAutoExportDay()], ZONE);
    expect(day.active_kcal).toBeLessThanOrEqual(600);
    expect(day.active_kcal).toBe(600);
    expect(day.provenance.active_energy?.kind).toBe("apple_healthkit");
  });

  it("JE-001 keeps the more complete provider total when HealthKit and Health Auto Export differ, never summing", () => {
    const partialHk = healthKitDay().slice(0, 1); // partial day (< 600)
    const day = rollUpDay([...partialHk, ...healthAutoExportDay()], ZONE);
    expect(day.active_kcal).toBe(600);
    expect(day.provenance.active_energy?.kind).toBe("health_auto_export");
  });
});

describe("one workout from HealthKit and a hand log (JE-002)", () => {
  const healthKit = fixtureHealthKitWorkout();
  const manual = manualCopyOfFixtureWorkout();

  it("Liquid adds the session's energy once (the energy rule holds)", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({
      todayWorkouts: [manual, healthKit],
      todayActiveEnergy: { kcal: 350, coverage: "intervals",
        windows: [{ start: healthKit.start, end: healthKit.end }] },
    }));
    expect(out.exercise.addedKcal).toBe(0);
    expect(out.exercise.loadKcal).toBe(350);
  });

  it("Liquid still adds a hand log once when no device energy covers it", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [manual],
      todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] } }));
    expect(out.exercise.addedKcal).toBe(340);
  });

  it("JE-002 the weekly summary counts the HealthKit session and its hand-logged copy as one session", () => {
    const week = summarizeWorkouts([asWorkout("w-hk", healthKit), asWorkout("w-manual", manual)]);
    expect(week).toMatchObject({ sessions: 1, minutes: 60, kcal: 350 });
    expect(summarizeWorkouts([asWorkout("w-manual", manual), asWorkout("w-hk", healthKit)]))
      .toMatchObject({ sessions: 1, minutes: 60, kcal: 350 });
  });

  it("JE-002 keeps distinct sessions (different modality or non-overlapping time) in the weekly summary", () => {
    const later = asWorkout("w-manual-later", { ...manual,
      start: "2027-03-10T19:00:00.000Z", end: "2027-03-10T19:30:00.000Z", activeKcal: 150 });
    const otherModality = asWorkout("w-manual-run", { ...manual, modality: "endurance", activeKcal: 200 });
    expect(summarizeWorkouts([asWorkout("w-hk", healthKit), later]))
      .toMatchObject({ sessions: 2, minutes: 90, kcal: 500 });
    expect(summarizeWorkouts([asWorkout("w-hk", healthKit), otherModality]))
      .toMatchObject({ sessions: 2, minutes: 116, kcal: 550 });
  });

  it("pins today's value: Liquid reports 2 sessions and 116 minutes for the one session", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [manual, healthKit],
      todayActiveEnergy: { kcal: 350, coverage: "intervals",
        windows: [{ start: healthKit.start, end: healthKit.end }] } }));
    expect(out.exercise).toMatchObject({ sessions: 2, minutes: 116 });
  });
});

describe("re-import and delayed import of one HealthKit workout", () => {
  it("normalizes to the same vendor_workout_id, the upsert key, on every send", () => {
    const body = healthIngestBodySchema.parse(HEALTHKIT_V2_STRENGTH_SESSION);
    const first = normalizeWorkouts(body.workouts ?? [], body.tz, body.sent_at);
    const delayed = normalizeWorkouts(body.workouts ?? [], body.tz, "2027-03-12T07:00:00.000Z");
    expect(first.map((w) => w.vendor_workout_id)).toEqual(["FIXTURE-WK-0001"]);
    expect(delayed.map((w) => w.vendor_workout_id)).toEqual(first.map((w) => w.vendor_workout_id));
  });
});

describe("a retried manual log (JE-003, JE-004)", () => {
  const NOW = new Date("2027-03-10T19:00:00.000Z");

  function insertingClient() {
    let inserts = 0;
    const { client, calls } = fakeClient((table, mine) => {
      if (mine.some((c) => c.op === "insert")) {
        inserts += 1;
        const row = (mine.find((c) => c.op === "insert")!.args[0]) as Record<string, string>;
        return { data: workoutRow({ id: `w-${inserts}`, start_time: row.start_time, end_time: row.end_time,
          tz: row.tz }), error: null };
      }
      return { data: null, error: null };
    });
    return { client, calls, inserts: () => inserts };
  }

  it("a requestId makes the server replay the first row (the existing contract)", async () => {
    let inserted = false;
    const { client } = fakeClient((_table, mine) => {
      if (mine.some((c) => c.op === "insert")) {
        if (inserted) return { data: null, error: { code: "23505", message: "duplicate" } };
        inserted = true;
      }
      return { data: workoutRow({ id: "w-1", start_time: "2027-03-10T18:15:00.000Z",
        end_time: "2027-03-10T19:00:00.000Z" }), error: null };
    });
    const input = { ...presetWorkout("strength", 45, NOW, ZONE), requestId: "fixture-request-1" };
    const a = await createWorkout(client, USER_ID, input);
    const b = await createWorkout(client, USER_ID, input);
    expect(b.id).toBe(a.id);
  });

  it("JE-003 the phone's quick log (presetWorkout) carries a fresh requestId per tap so a retried POST lands once", async () => {
    const first = presetWorkout("strength", 45, NOW, ZONE);
    const second = presetWorkout("strength", 45, NOW, ZONE);
    expect(first.requestId).toEqual(expect.any(String));
    expect(second.requestId).toEqual(expect.any(String));
    expect(second.requestId).not.toBe(first.requestId);
    let inserted = false;
    const { client } = fakeClient((_table, mine) => {
      if (mine.some((c) => c.op === "insert")) {
        if (inserted) return { data: null, error: { code: "23505", message: "duplicate" } };
        inserted = true;
      }
      return { data: workoutRow({ id: "w-1", start_time: first.start, end_time: first.end }), error: null };
    });
    const a = await createWorkout(client, USER_ID, first);
    const b = await createWorkout(client, USER_ID, first);
    expect(b.id).toBe(a.id);
  });

  it("pins today's value: the MCP log_workout schema strips a requestId, so the insert has none", async () => {
    const db = insertingClient();
    const out = await callMcpTool(db.client, "log_workout", { requestId: "fixture-request-2", modality: "strength",
      start: "2027-03-10T18:15:00.000Z", end: "2027-03-10T19:00:00.000Z", tz: ZONE });
    expect(out.isError).toBeUndefined();
    const insert = db.calls.find((c) => c.op === "insert")!.args[0] as Record<string, unknown>;
    expect(insert).not.toHaveProperty("request_id");
  });

  it.fails("JE-004 the MCP log_workout tool passes a requestId through to the insert", async () => {
    const db = insertingClient();
    await callMcpTool(db.client, "log_workout", { requestId: "fixture-request-2", modality: "strength",
      start: "2027-03-10T18:15:00.000Z", end: "2027-03-10T19:00:00.000Z", tz: ZONE });
    expect(db.calls.find((c) => c.op === "insert")!.args[0]).toHaveProperty("request_id", "fixture-request-2");
  });
});
