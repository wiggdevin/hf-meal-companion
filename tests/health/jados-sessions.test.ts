/**
 * JADOS 05a / 05b audit (Lane E): suspended and interrupted sessions. The plan's A5 asks that a
 * lift or run survive lock, app termination, reconnect and a concurrent start on phone and web,
 * and resume once. No shared session record exists yet, so this file pins the GAP precisely (what
 * exists, what does not) instead of inventing one; each GAP test is a passing absence check that
 * will fail, on purpose, the day the record lands, so the audit is revisited. The parts that do
 * exist (rev-checked edits, vendor-owned fields, finished-session create) are tested as they are.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { workoutCreateSchema, workoutPatchSchema } from "@/lib/health/workouts";
import { HttpError } from "@/lib/server/auth";
import { createWorkout, updateWorkout } from "@/lib/server/workouts";
import { USER_ID, fakeClient, migrationText, workoutRow } from "@/tests/fixtures/jados-health";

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

describe("GAP-01: no shared session record (05a A5)", () => {
  it("health_workouts stores finished sessions only: no state, pause, owner device or sync status column", () => {
    const sql = migrationText("20270113090000_healthkit_workouts.sql");
    const table = /create table if not exists public\.health_workouts \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? "";
    expect(table).toMatch(/start_time timestamptz not null/);
    expect(table).toMatch(/end_time timestamptz not null/);
    expect(table).not.toMatch(/\b(state|status|paused_at|pauses|resumed_at|device_id|owner_device|sync_status|edit_history)\b/);
  });

  it("no migration creates a session, pause, set or route table", () => {
    const creates = filesUnder("supabase/migrations", ".sql").flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)/gi)].map((m) => m[1]));
    expect(creates.length).toBeGreaterThan(0);
    expect(creates.filter((t) => /session|pause|lift|exercise_set|workout_set|route|run_/i.test(t))).toEqual([]);
  });

  it("a create must carry an end after its start, so an open (in-progress) session cannot be stored", () => {
    const base = { modality: "strength", start: "2027-03-10T18:00:00.000Z", tz: ZONE };
    expect(workoutCreateSchema.safeParse(base).success).toBe(false);
    expect(workoutCreateSchema.safeParse({ ...base, end: base.start }).success).toBe(false);
    expect(workoutCreateSchema.safeParse({ ...base, end: "2027-03-10T19:00:00.000Z" }).success).toBe(true);
  });

  it("a concurrent start on phone and web is two independent inserts: nothing detects the overlap", async () => {
    let inserts = 0;
    const { client } = fakeClient((_t, mine) => {
      const insert = mine.find((c) => c.op === "insert")?.args[0] as Record<string, string> | undefined;
      if (insert) inserts += 1;
      return { data: workoutRow({ id: `w-${inserts}`, start_time: "2027-03-10T18:00:00.000Z",
        end_time: "2027-03-10T19:00:00.000Z" }), error: null };
    });
    const phone = { requestId: "fixture-phone", modality: "strength" as const, start: "2027-03-10T18:00:00.000Z",
      end: "2027-03-10T19:00:00.000Z", tz: ZONE };
    const web = { ...phone, requestId: "fixture-web", start: "2027-03-10T18:01:00.000Z" };
    const [a, b] = await Promise.all([createWorkout(client, USER_ID, phone), createWorkout(client, USER_ID, web)]);
    expect(inserts).toBe(2);
    expect(a.id).not.toBe(b.id);
  });
});

describe("GAP-02: no lifting detail or manual run distance (05a)", () => {
  it("sets, reps, rest time and distance on a manual create are dropped, not stored", () => {
    const parsed = workoutCreateSchema.parse({ modality: "strength", start: "2027-03-10T18:00:00.000Z",
      end: "2027-03-10T19:00:00.000Z", tz: ZONE, sets: [{ reps: 5, kg: 60, restSeconds: 120 }], distanceM: 5000 });
    expect(parsed).not.toHaveProperty("sets");
    expect(parsed).not.toHaveProperty("distanceM");
  });

  it("a patch cannot set distance either", () => {
    const parsed = workoutPatchSchema.parse({ rev: 1, distanceM: 5000 });
    expect(parsed).not.toHaveProperty("distanceM");
  });
});

describe("GAP-03: no native recording (05b); native recording stays disabled", () => {
  it("no Swift source starts a workout session, live builder, route builder, location updates or background task", () => {
    const hits = filesUnder("apple", ".swift").filter((f) =>
      /HKWorkoutSession|HKLiveWorkoutBuilder|HKWorkoutRouteBuilder|CLLocationManager|BGTaskScheduler/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });

  it("the iOS app declares no background modes and no location usage", () => {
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
