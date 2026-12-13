/**
 * JADOS 05a: the training session store (lib/server/training-sessions.ts) and how a finished session
 * reaches the existing workout list, week summary and energy rule exactly once. Synthetic data only;
 * `TrainingDb` stands in for Postgres.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { HttpError } from "@/lib/server/auth";
import { deleteWorkout, listWorkouts } from "@/lib/server/workouts";
import {
  applySessionOps, createSession, getSession, listSessions, priorPerformance,
} from "@/lib/server/training-sessions";
import { trainingOpSchema, trainingStartSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { USER_ID, liquidInput } from "@/tests/fixtures/jados-health";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

const ZONE = "America/New_York";
const OTHER_USER = "00000000-0000-4000-8000-00000000e5a2";
const DAY = "2027-03-10";
const T0 = Date.parse("2027-03-10T18:00:00.000Z");
const at = (minutes: number, from = T0) => new Date(from + minutes * 60_000);

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
const op = (input: Without<TrainingOp, "opId" | "at">, when: Date): TrainingOp =>
  trainingOpSchema.parse({ opId: randomUUID(), at: when.toISOString(), ...input });
const start = (over: Partial<TrainingStart> = {}): TrainingStart => trainingStartSchema.parse({
  id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString(), ...over });

let db: TrainingDb;
beforeEach(() => { db = new TrainingDb(); });

const mine = () => db.client(USER_ID);
const send = (id: string, ops: TrainingOp[], now: Date) => applySessionOps(mine(), USER_ID, id, ops, now);
const workoutsOn = (date: string) => listWorkouts(mine(), USER_ID, date, date);
const energy = (workouts: Workout[], date = DAY) => computeLiquidDynamicNutrition(liquidInput({ date,
  asOf: new Date(Date.parse(`${date}T23:59:00.000Z`) + 8 * 3_600_000).toISOString(),
  todayWorkouts: workouts.map((w) => ({ modality: w.modality, start: w.start, end: w.end,
    activeKcal: w.activeKcal, rpe: w.rpe, source: w.source })) })).exercise;

async function refusal(p: Promise<unknown>): Promise<[number, string]> {
  try { await p; } catch (e) { if (e instanceof HttpError) return [e.status, e.code]; throw e; }
  throw new Error("expected a refusal");
}
/** A 60-minute lift, finished and landed. */
async function finishedLift(): Promise<string> {
  const s = start();
  await createSession(mine(), USER_ID, s, [], at(0));
  await send(s.id, [op({ type: "finish" }, at(60))], at(60));
  return s.id;
}

describe("starting", () => {
  it("two devices that start at the same moment: one session is live, the other is told to resolve it", async () => {
    const results = await Promise.allSettled([
      createSession(mine(), USER_ID, start({ origin: "ios" }), [], at(0)),
      createSession(mine(), USER_ID, start({ origin: "web" }), [], at(0))]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect([lost.reason.status, lost.reason.code]).toEqual([409, "active_session"]);
    expect(db.sessions(USER_ID)).toHaveLength(1);
    const { active } = await listSessions(mine(), USER_ID);
    expect(active?.id).toBe(db.sessions(USER_ID)[0].id);
    await send(active!.id, [op({ type: "discard" }, at(1))], at(1));
    await createSession(mine(), USER_ID, start(), [], at(2));
    expect(db.workouts(USER_ID)).toEqual([]);
  });

  it("a retried start answers with the same session", async () => {
    const s = start();
    const first = await createSession(mine(), USER_ID, s, [], at(0));
    expect((await createSession(mine(), USER_ID, s, [], at(5))).session).toEqual(first.session);
    expect(db.sessions(USER_ID)).toHaveLength(1);
  });

  it("a session started and finished offline lands although another one is live", async () => {
    await createSession(mine(), USER_ID, start(), [], at(100));
    const offline = start();
    const done = await createSession(mine(), USER_ID, offline, [op({ type: "finish" }, at(45))], at(101));
    expect(done.session.status).toBe("finished");
    expect(db.workouts(USER_ID)).toHaveLength(1);
    expect((await listSessions(mine(), USER_ID)).recent.map((r) => r.id)).toEqual([offline.id]);
  });

  it("answers 503 while the table is missing", async () => {
    db.failNextWrite.push({ table: "training_sessions", error: { code: "PGRST205", message: "no table" } });
    expect(await refusal(createSession(mine(), USER_ID, start(), [], at(0)))).toEqual([503, "unavailable"]);
  });
});

describe("changes", () => {
  it("every transition retried once leaves the same session and one workout", async () => {
    const s = start();
    const setId = randomUUID();
    await createSession(mine(), USER_ID, s, [], at(0));
    const ops = [op({ type: "pause" }, at(5)), op({ type: "resume" }, at(10)),
      op({ type: "set_add", setId, exercise: "Squat" }, at(11)),
      op({ type: "set_complete", setId, baseRev: 1, actual: { load: 80, unit: "kg", reps: 5 }, restSeconds: 120 }, at(12)),
      op({ type: "rest_clear" }, at(13)), op({ type: "finish", details: { rpe: 7 } }, at(60))];
    for (const [i, o] of ops.entries()) {
      const once = await send(s.id, [o], at(12 + i * 10));
      expect(await send(s.id, [o], at(13 + i * 10))).toEqual(once);
    }
    expect(db.workouts(USER_ID)).toHaveLength(1);
    expect((await getSession(mine(), USER_ID, s.id)).history).toHaveLength(ops.length);
  });

  it("two devices editing the same set: the second, older copy is refused and the first value stands", async () => {
    const s = start();
    const setId = randomUUID();
    await createSession(mine(), USER_ID, s, [op({ type: "set_add", setId, exercise: "Squat" }, at(1))], at(1));
    const edit = (reps: number) => op({ type: "set_update", setId, baseRev: 1, patch: { reps } }, at(2));
    const results = await Promise.allSettled([send(s.id, [edit(5)], at(2)), send(s.id, [edit(6)], at(2))]);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect([lost.reason.status, lost.reason.code]).toEqual([409, "stale"]);
    const [set] = (await getSession(mine(), USER_ID, s.id)).sets;
    expect(set.rev).toBe(2);
    expect([5, 6]).toContain(set.reps);
  });

  it("two devices adding different sets at once keep both", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    const add = (exercise: string) => op({ type: "set_add", setId: randomUUID(), exercise }, at(1));
    await Promise.all([send(s.id, [add("Squat")], at(1)), send(s.id, [add("Row")], at(1))]);
    expect((await getSession(mine(), USER_ID, s.id)).sets.map((x) => x.exercise).sort()).toEqual(["Row", "Squat"]);
  });

  it("a refused operation part way keeps the ones before it and answers for itself when sent again", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    const bad = op({ type: "set_remove", setId: randomUUID(), baseRev: 1 }, at(2));
    const ops = [op({ type: "pause" }, at(1)), bad, op({ type: "resume" }, at(3))];
    const run = await send(s.id, ops, at(4));
    expect([run.applied, run.session.status]).toEqual([1, "paused"]);
    expect(await refusal(send(s.id, ops.slice(1), at(4)))).toEqual([404, "not_found"]);
  });

  it("another account's session id reads, changes and reveals nothing", async () => {
    const id = await finishedLift();
    const before = JSON.stringify(db.tables);
    const other = db.client(OTHER_USER);
    expect(await refusal(getSession(other, OTHER_USER, id))).toEqual([404, "not_found"]);
    expect(await refusal(applySessionOps(other, OTHER_USER, id, [op({ type: "pause" }, at(61))], at(61))))
      .toEqual([404, "not_found"]);
    expect(await listSessions(other, OTHER_USER)).toEqual({ active: null, recent: [] });
    expect(JSON.stringify(db.tables)).toBe(before);
    await createSession(other, OTHER_USER, start({ id }), [], at(62));
    expect(db.sessions(USER_ID)).toHaveLength(1);
    expect((await getSession(mine(), USER_ID, id)).status).toBe("finished");
  });

  it("prior performance is the newest earlier session with that exercise, without this one", async () => {
    const lift = async (minute: number, load: number) => {
      const s = start({ startedAt: at(minute).toISOString() });
      const setId = randomUUID();
      await createSession(mine(), USER_ID, s, [
        op({ type: "set_add", setId, exercise: "Squat", fields: { suggestion: { load: 999, unit: "kg", reps: 1 } } }, at(minute + 1)),
        op({ type: "set_complete", setId, baseRev: 1, actual: { load, unit: "kg", reps: 5 } }, at(minute + 2)),
        op({ type: "finish" }, at(minute + 30))], at(minute + 30));
      return s.id;
    };
    await lift(0, 80);
    const newest = await lift(60, 85);
    expect((await priorPerformance(mine(), USER_ID, " SQUAT", null))?.sets[0].load).toBe(85);
    expect((await priorPerformance(mine(), USER_ID, "squat", newest))?.sets[0].load).toBe(80);
    expect(await priorPerformance(mine(), USER_ID, "Bench press", null)).toBeNull();
    expect(await priorPerformance(db.client(OTHER_USER), OTHER_USER, "Squat", null)).toBeNull();
  });
});

describe("prior performance with a free-text exercise name", () => {
  const NAME = 'Press, "over\\head" {wide}';

  it("finds the name whatever it contains, and not another exercise that is a part of it", async () => {
    const s = start();
    const setId = randomUUID();
    await createSession(mine(), USER_ID, s, [op({ type: "set_add", setId, exercise: NAME }, at(1)),
      op({ type: "set_complete", setId, baseRev: 1, actual: { reps: 5 } }, at(2)), op({ type: "finish" }, at(30))], at(30));
    expect((await priorPerformance(mine(), USER_ID, NAME, null))?.sessionId).toBe(s.id);
    expect(await priorPerformance(mine(), USER_ID, "Press", null)).toBeNull();
  });

  it("the real client library sends one quoted array element", async () => {
    const urls: URL[] = [];
    const client = createClient("http://db.test", "fixture-key", { auth: { persistSession: false }, global: {
      fetch: async (input) => { urls.push(new URL(String(input))); return Response.json([]); } } });
    expect(await priorPerformance(client, USER_ID, NAME, null)).toBeNull();
    expect(urls.map((u) => u.searchParams.get("exercise_keys")))
      .toEqual([String.raw`cs.{"press, \"over\\head\" {wide}"}`]);
  });
});

describe("landing a finished session", () => {
  it("a finish that failed before the workout was written lands it on the retry", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    const finish = op({ type: "finish" }, at(60));
    db.failNextWrite.push({ table: "health_workouts", error: { code: "57014", message: "timeout" } });
    await expect(send(s.id, [finish], at(60))).rejects.toThrow("health_workouts insert");
    expect([db.sessions(USER_ID)[0].status, db.workouts(USER_ID).length]).toEqual(["finished", 0]);
    await send(s.id, [finish], at(61));
    expect(db.workouts(USER_ID)).toHaveLength(1);
  });

  it("two finishes at once land one workout", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    await Promise.all([send(s.id, [op({ type: "finish" }, at(60))], at(60)),
      send(s.id, [op({ type: "finish" }, at(60))], at(60))]);
    expect(db.workouts(USER_ID)).toHaveLength(1);
  });

  it("a discard that wins the race with a finish leaves no workout", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    db.afterRead = { table: "training_sessions",
      run: async () => { await send(s.id, [op({ type: "discard" }, at(60))], at(60)); } };
    expect(await refusal(send(s.id, [op({ type: "finish" }, at(60))], at(60)))).toEqual([409, "session_closed"]);
    expect([db.sessions(USER_ID)[0].status, db.workouts(USER_ID).length]).toEqual(["discarded", 0]);
  });

  it("a long pause adds no energy: the workout counts the active minutes", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [op({ type: "pause" }, at(30)), op({ type: "resume" }, at(150)),
      op({ type: "finish" }, at(180))], at(180));
    const workouts = await workoutsOn(DAY);
    expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 60, kcal: null });
    expect(energy(workouts)).toMatchObject({ sessions: 1, minutes: 60 });
  });

  it("a delayed HealthKit import of the same session, sent twice, counts once with the watch's figures", async () => {
    const id = await finishedLift();
    const alone = energy(await workoutsOn(DAY));
    const watch = { vendorId: "fixture-watch-1", modality: "strength", activeKcal: 320,
      start: at(1).toISOString(), end: at(59).toISOString() };
    db.importWorkout(USER_ID, watch);
    db.importWorkout(USER_ID, watch);
    await send(id, [op({ type: "link_import", source: "apple_healthkit", externalId: "fixture-watch-1" }, at(200))], at(200));
    await send(id, [op({ type: "link_import", source: "apple_healthkit", externalId: "fixture-watch-1" }, at(201))], at(201));
    const workouts = await workoutsOn(DAY);
    expect(workouts).toHaveLength(2);
    expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 58, kcal: 320 });
    const both = energy(workouts);
    const watchOnly = energy(workouts.filter((w) => w.source !== "manual"));
    // The two minutes the watch missed are the only thing the hand record may still add.
    expect(both.addedKcal - watchOnly.addedKcal).toBeLessThanOrEqual(10);
    expect(both.addedKcal).toBeLessThan(watchOnly.addedKcal + alone.addedKcal);
    const session = await getSession(mine(), USER_ID, id);
    expect(session.imports).toHaveLength(1);
    expect(session.status).toBe("finished");
  });

  it("a set corrected after finishing leaves the workout alone; a corrected effort and distance reach it", async () => {
    const s = start({ kind: "run" });
    await createSession(mine(), USER_ID, s, [op({ type: "finish", details: { distanceM: 5000 } }, at(30))], at(30));
    const row = () => db.workouts(USER_ID)[0];
    expect(row()).toMatchObject({ modality: "endurance", distance_m: 5000, active_kcal: null, rpe: null, rev: 1 });
    await send(s.id, [op({ type: "details", baseRev: 2, patch: { distanceM: 5200, rpe: 6 } }, at(40))], at(40));
    expect(row()).toMatchObject({ distance_m: 5200, rpe: 6, rev: 2, end_time: at(30).toISOString() });

    const lift = start({ startedAt: at(50).toISOString() });
    const setId = randomUUID();
    await createSession(mine(), USER_ID, lift, [op({ type: "set_add", setId, exercise: "Squat" }, at(51)),
      op({ type: "finish" }, at(80))], at(80));
    const landed = JSON.stringify(db.workouts(USER_ID)[1]);
    const fixed = await send(lift.id, [op({ type: "set_update", setId, baseRev: 1, patch: { reps: 8 } }, at(90))], at(90));
    expect(fixed.session.sets[0].reps).toBe(8);
    expect(JSON.stringify(db.workouts(USER_ID)[1])).toBe(landed);
  });

  it("a workout the person removed stays removed, whatever the session says later", async () => {
    const id = await finishedLift();
    const [w] = await workoutsOn(DAY);
    await deleteWorkout(mine(), USER_ID, w.id, w.rev);
    await send(id, [op({ type: "details", baseRev: 1, patch: { rpe: 9 } }, at(90))], at(90));
    expect(await workoutsOn(DAY)).toEqual([]);
    expect(db.tables.health_workouts.map((r) => r.rpe)).toEqual([null]);
  });

  it.each([
    ["local midnight", "2027-03-11T04:30:00.000Z", "2027-03-10", "2027-03-11"],
    ["the 2027-03-14 daylight-saving change", "2027-03-14T06:30:00.000Z", "2027-03-14", "2027-03-15"],
    ["the 2027-11-07 daylight-saving change", "2027-11-07T05:30:00.000Z", "2027-11-07", "2027-11-08"],
  ])("a session across %s is one 60-minute workout on the day it began", async (_name, from, day, next) => {
    const t = Date.parse(from);
    await createSession(mine(), USER_ID, start({ startedAt: from }), [op({ type: "finish" }, at(60, t))], at(60, t));
    const workouts = await workoutsOn(day);
    expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 60 });
    expect(energy(workouts, day)).toMatchObject({ sessions: 1, minutes: 60 });
    expect(await workoutsOn(next)).toEqual([]);
  });
});
