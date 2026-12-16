/**
 * JADOS 05a / 05b audit (Lane E): suspended and interrupted sessions. The plan's A5 asks that a
 * lift or run survive lock, app termination, reconnect and a concurrent start on phone and web,
 * and resume once. GAP-01 and GAP-02 are closed in the data and server layer (lib/training/*,
 * lib/server/training-sessions.ts, `training_sessions`); no screen uses it yet. GAP-03 (native
 * recording) is still open: its tests are passing absence checks that will fail, on purpose, the day
 * it lands. The older parts (rev-checked edits, vendor-owned fields) are tested as they are.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { summarizeWorkouts, workoutCreateSchema } from "@/lib/health/workouts";
import { HttpError } from "@/lib/server/auth";
import { applySessionOps, createSession, getSession, listSessions } from "@/lib/server/training-sessions";
import { listWorkouts, updateWorkout } from "@/lib/server/workouts";
import { trainingOpSchema, trainingStartSchema } from "@/lib/training/schema";
import { USER_ID, fakeClient, workoutRow } from "@/tests/fixtures/jados-health";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

const ROOT = path.resolve(__dirname, "../..");
const ZONE = "America/New_York";

function filesUnder(dir: string, ext: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(ext)).map((f) => path.join(ROOT, dir, f));
}

async function httpError(p: Promise<unknown>): Promise<HttpError> {
  try { await p; } catch (e) { if (e instanceof HttpError) return e; throw e; }
  throw new Error("expected an HttpError");
}

/** The store on a stateful double: the cases behind these are in training-{session,server,client}.test.ts. */
function shared() {
  const db = new TrainingDb();
  const client = db.client(USER_ID);
  const at = (minutes: number) => new Date(Date.parse("2027-03-10T18:00:00.000Z") + minutes * 60_000);
  const start = (kind: "lift" | "run", origin: "web" | "ios", minute = 0) => trainingStartSchema.parse({
    id: randomUUID(), kind, origin, tz: ZONE, startedAt: at(minute).toISOString() });
  const op = (minute: number, body: Record<string, unknown>) =>
    trainingOpSchema.parse({ opId: randomUUID(), at: at(minute).toISOString(), ...body });
  return { db, client, at, start, op };
}

describe("GAP-01, closed at the data layer: one shared session record (05a A5)", () => {
  it("a session is open on the server while it runs, and the second device resumes the same one", async () => {
    const { db, client, at, start, op } = shared();
    const phone = start("lift", "ios");
    await createSession(client, USER_ID, phone, [op(10, { type: "pause" })], at(10));
    const { active } = await listSessions(client, USER_ID);
    expect(active).toMatchObject({ id: phone.id, origin: "ios", tz: ZONE, status: "paused", endedAt: null });
    await applySessionOps(client, USER_ID, phone.id, [op(40, { type: "resume" }), op(60, { type: "finish" })], at(60));
    expect(db.sessions(USER_ID)).toHaveLength(1);
    expect(db.workouts(USER_ID)).toHaveLength(1);
    expect(summarizeWorkouts(await listWorkouts(client, USER_ID, "2027-03-10", "2027-03-10")))
      .toMatchObject({ sessions: 1, minutes: 30 });
  });

  it("a concurrent start on phone and web is detected: one is live, the other answers 409 active_session", async () => {
    const { db, client, at, start } = shared();
    await createSession(client, USER_ID, start("lift", "ios"), [], at(0));
    const e = await httpError(createSession(client, USER_ID, start("lift", "web", 1), [], at(1)));
    expect([e.status, e.code]).toEqual([409, "active_session"]);
    expect(db.sessions(USER_ID)).toHaveLength(1);
  });

  it("the one-tap log still stores finished sessions only", () => {
    const base = { modality: "strength", start: "2027-03-10T18:00:00.000Z", tz: ZONE };
    expect(workoutCreateSchema.safeParse(base).success).toBe(false);
    expect(workoutCreateSchema.safeParse({ ...base, end: base.start }).success).toBe(false);
    expect(workoutCreateSchema.safeParse({ ...base, end: "2027-03-10T19:00:00.000Z" }).success).toBe(true);
  });
});

describe("GAP-02, closed at the data layer: lifting detail and manual run distance (05a)", () => {
  it("load with its unit, reps, effort and the rest timer's end time are stored, apart from the suggestion", async () => {
    const { client, at, start, op } = shared();
    const s = start("lift", "web");
    const setId = randomUUID();
    const suggestion = { load: 62.5, unit: "kg", reps: 8 };
    await createSession(client, USER_ID, s, [
      op(1, { type: "set_add", setId, exercise: "Squat", fields: { suggestion } }),
      op(3, { type: "set_complete", setId, baseRev: 1, actual: { load: 60, unit: "kg", reps: 5, rpe: 8 }, restSeconds: 120 }),
    ], at(3));
    const stored = await getSession(client, USER_ID, s.id);
    expect(stored.sets[0]).toMatchObject({ done: true, load: 60, unit: "kg", reps: 5, rpe: 8, suggestion });
    expect(stored.rest).toMatchObject({ endsAt: at(5).toISOString() });
  });

  it("a manual run lands its minutes and distance with no wearable; an unknown distance stays null", async () => {
    const { client, at, start, op } = shared();
    for (const [minute, details] of [[0, { distanceM: 5000 }], [60, undefined]] as const) {
      await createSession(client, USER_ID, start("run", "web", minute),
        [op(minute + 28, { type: "finish", baseRev: 1, details })], at(minute + 28));
    }
    const runs = await listWorkouts(client, USER_ID, "2027-03-10", "2027-03-10");
    expect(runs.map((w) => [w.modality, w.distanceM, w.activeKcal, w.source]))
      .toEqual([["endurance", null, null, "manual"], ["endurance", 5000, null, "manual"]]);
  });
});

describe("GAP-03: no native recording in MealCompanion (05b recorder lives in standalone apple/CraftRoutes)", () => {
  it("no MealCompanion Swift source starts a workout session, live builder, route builder, location updates or background task", () => {
    const hits = filesUnder("apple/MealCompanion", ".swift").filter((f) =>
      /HKWorkoutSession|HKLiveWorkoutBuilder|HKWorkoutRouteBuilder|CLLocationManager|BGTaskScheduler/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });

  it("the MealCompanion iOS app declares no background modes and no location usage", () => {
    const plist = readFileSync(path.join(ROOT, "apple/MealCompanion/Apps/iOS/Info.plist"), "utf8");
    expect(plist).not.toMatch(/UIBackgroundModes|NSLocation/);
  });
});

describe("concurrent edits of one session (exists today)", () => {
  function editClient(stored: ReturnType<typeof workoutRow>, updated: ReturnType<typeof workoutRow> | null) {
    return fakeClient((_t, mine) => (mine.some((c) => c.op === "update")
      ? { data: updated, error: null } : { data: stored, error: null })).client;
  }

  it("an edit from a stale rev answers 409 stale", async () => {
    const client = editClient(workoutRow({ id: "w-1", start_time: "2027-03-10T18:00:00.000Z",
      end_time: "2027-03-10T19:00:00.000Z", rev: 2 }), null);
    const e = await httpError(updateWorkout(client, USER_ID, "w-1", { rev: 1, rpe: 7 }));
    expect([e.status, e.code]).toEqual([409, "stale"]);
  });

  it("phone and web editing at the same rev: the loser's conditional update matches no row and answers 409", async () => {
    const client = editClient(workoutRow({ id: "w-1", start_time: "2027-03-10T18:00:00.000Z",
      end_time: "2027-03-10T19:00:00.000Z", rev: 1 }), null);
    const e = await httpError(updateWorkout(client, USER_ID, "w-1", { rev: 1, rpe: 8 }));
    expect([e.status, e.code]).toEqual([409, "stale"]);
  });

  it("a synced HealthKit session keeps its source values: only effort and notes may change (422 vendor_owned)", async () => {
    const client = editClient(workoutRow({ id: "w-hk", source_id: "src-hk", start_time: "2027-03-10T18:00:00.000Z",
      end_time: "2027-03-10T19:00:00.000Z", active_kcal: 350, health_sources: { kind: "apple_healthkit" } }), null);
    const e = await httpError(updateWorkout(client, USER_ID, "w-hk", { rev: 1, activeKcal: 500 }));
    expect([e.status, e.code]).toEqual([422, "vendor_owned"]);
  });
});
