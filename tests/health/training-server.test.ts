/**
 * JADOS 05a: the training session store (lib/server/training-sessions.ts) and how a finished session
 * reaches the existing workout list, week summary and energy rule exactly once. Synthetic data only;
 * `TrainingDb` stands in for Postgres.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { HttpError } from "@/lib/server/auth";
import { deleteWorkout, listWorkouts, updateWorkout } from "@/lib/server/workouts";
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
type Watch = { vendorId: string; modality: Workout["modality"]; activeKcal: number; start: string; end: string; tz?: string };
/** The phone that sends an import names the same record when it links it. */
const link = (w: Watch, when: Date) => op({ type: "link_import", source: "apple_healthkit", externalId: w.vendorId,
  modality: w.modality, startedAt: w.start, endedAt: w.end, tz: w.tz ?? ZONE }, when);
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

  it.each(["PGRST205", "PGRST202"])("answers 503 while the table or the function is missing (%s)", async (code) => {
    db.failNextWrite.push({ table: "training_sessions", error: { code, message: "not found in the schema cache" } });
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
      op({ type: "rest_clear" }, at(13)), op({ type: "finish", baseRev: 1, details: { rpe: 7 } }, at(60))];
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
    expect(await listSessions(other, OTHER_USER)).toEqual({ active: null, unreadable: null, recent: [] });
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

describe("a live session whose stored detail cannot be read", () => {
  async function broken(): Promise<string> {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    db.sessions(USER_ID).find((r) => r.id === s.id)!.sets = [{ from: "another version" }];
    return s.id;
  }
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

  it("is a clear refusal, and the list names it beside the finished ones", async () => {
    const log = quiet();
    const done = start({ startedAt: at(-90).toISOString() });
    await createSession(mine(), USER_ID, done, [op({ type: "finish" }, at(-60))], at(0));
    const id = await broken();
    expect(await refusal(getSession(mine(), USER_ID, id))).toEqual([409, "unreadable"]);
    expect(await refusal(send(id, [op({ type: "pause" }, at(1))], at(1)))).toEqual([409, "unreadable"]);
    const list = await listSessions(mine(), USER_ID);
    expect([list.active, list.unreadable, list.recent.map((r) => r.id)]).toEqual([null, id, [done.id]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("another version");
  });

  it("can be discarded, twice too, keeps what was stored, and the next start goes through", async () => {
    quiet();
    const id = await broken();
    const discard = op({ type: "discard" }, at(5));
    for (const now of [at(5), at(6)]) {
      expect(await send(id, [discard], now)).toMatchObject({ applied: 1, session: { id, status: "discarded", rev: 2 } });
    }
    expect(db.sessions(USER_ID)[0]).toMatchObject({ status: "discarded", sets: [{ from: "another version" }] });
    expect(db.workouts(USER_ID)).toEqual([]);
    await createSession(mine(), USER_ID, start(), [], at(7));
    expect(db.sessions(USER_ID).map((r) => r.status)).toEqual(["discarded", "active"]);
  });

  it("a finished one takes no change, and says that it has ended", async () => {
    quiet();
    const id = await finishedLift();
    db.sessions(USER_ID)[0].history = [{}];
    expect(await refusal(send(id, [op({ type: "discard" }, at(70))], at(70)))).toEqual([409, "unreadable_ended"]);
    expect(db.sessions(USER_ID)[0].status).toBe("finished");
  });

  it("a start time that is no date is unreadable too: named, discarded, and the next start goes through", async () => {
    quiet();
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    db.sessions(USER_ID)[0].started_at = "infinity";
    expect(await listSessions(mine(), USER_ID)).toEqual({ active: null, unreadable: s.id, recent: [] });
    expect(await refusal(getSession(mine(), USER_ID, s.id))).toEqual([409, "unreadable"]);
    expect((await send(s.id, [op({ type: "discard" }, at(40))], at(40))).session.status).toBe("discarded");
    expect((await createSession(mine(), USER_ID, start(), [], at(41))).session.status).toBe("active");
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
  it("a finish whose workout cannot be written stores nothing; the retry lands both", async () => {
    const s = start();
    const fail = () => db.failNextWrite.push({ table: "health_workouts", error: { code: "57014", message: "timeout" } });
    const finish = op({ type: "finish" }, at(60));
    fail();
    await expect(createSession(mine(), USER_ID, s, [finish], at(60))).rejects.toThrow("timeout");
    expect(db.sessions(USER_ID)).toEqual([]);

    await createSession(mine(), USER_ID, s, [], at(0));
    fail();
    await expect(send(s.id, [finish], at(60))).rejects.toThrow("timeout");
    expect([db.sessions(USER_ID)[0].status, db.workouts(USER_ID).length]).toEqual(["active", 0]);
    await send(s.id, [finish], at(61));
    expect([db.sessions(USER_ID)[0].status, db.workouts(USER_ID).length]).toEqual(["finished", 1]);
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
    const watch: Watch = { vendorId: "fixture-watch-1", modality: "strength", activeKcal: 320,
      start: at(1).toISOString(), end: at(59).toISOString() };
    db.importWorkout(USER_ID, watch);
    db.importWorkout(USER_ID, watch);
    await send(id, [link(watch, at(200))], at(200));
    await send(id, [link(watch, at(201))], at(201));
    const workouts = await workoutsOn(DAY);
    expect(workouts).toHaveLength(2);
    expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 58, kcal: 320 });
    const both = energy(workouts);
    const watchOnly = energy(workouts.filter((w) => w.source !== "manual"));
    expect(both.addedKcal).toBe(watchOnly.addedKcal);
    expect(both.addedKcal).not.toBe(alone.addedKcal);
    const session = await getSession(mine(), USER_ID, id);
    expect(session.imports).toHaveLength(1);
    expect(session.status).toBe("finished");
  });

  it.each(["before", "after"])("an import linked %s the finish counts on one day, also when the session has another zone", async (when) => {
    // 02:00 UTC on 10 March is 21:00 on 9 March in New York.
    const s = start({ tz: "UTC", startedAt: "2027-03-10T02:00:00.000Z" });
    const watch: Watch = { vendorId: "fixture-watch-3", modality: "strength", activeKcal: 320,
      start: s.startedAt, end: "2027-03-10T03:00:00.000Z", tz: ZONE };
    db.importWorkout(USER_ID, watch);
    const ops = [link(watch, at(0)), op({ type: "finish", baseRev: 1, details: { activeKcal: 320 } }, new Date(watch.end))];
    await createSession(mine(), USER_ID, s, when === "before" ? ops : ops.reverse(), at(0));
    expect(summarizeWorkouts(await workoutsOn("2027-03-09"))).toMatchObject({ sessions: 1, kcal: 320 });
    expect(await workoutsOn(DAY)).toEqual([]);
  });

  it("a set corrected after finishing leaves the workout alone; a corrected effort and distance reach it", async () => {
    const s = start({ kind: "run" });
    await createSession(mine(), USER_ID, s, [op({ type: "finish", baseRev: 1, details: { distanceM: 5000 } }, at(30))], at(30));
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

  describe("a linked import whose times share little with the session", () => {
    /** One active minute, 120 paused, 59 more: lands 18:00 to 19:00, while the watch has 20:01 to 21:00. */
    async function split(): Promise<string> {
      const s = start();
      await createSession(mine(), USER_ID, s, [op({ type: "pause" }, at(1)), op({ type: "resume" }, at(121)),
        op({ type: "finish" }, at(180))], at(180));
      return s.id;
    }
    const watch: Watch = { vendorId: "fixture-watch-2", modality: "hiit", activeKcal: 320,
      start: at(121).toISOString(), end: at(180).toISOString() };

    it.each(["the import arrives first", "the link is stored first"])("counts once when %s", async (order) => {
      const id = await split();
      if (order === "the import arrives first") db.importWorkout(USER_ID, watch);
      await send(id, [link(watch, at(200))], at(200));
      db.importWorkout(USER_ID, watch);
      const workouts = await workoutsOn(DAY);
      expect(workouts).toHaveLength(2);
      expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 59, kcal: 320 });
      expect(energy(workouts).addedKcal).toBe(energy(workouts.filter((w) => w.source !== "manual")).addedKcal);
    });

    it("without a link they stay two sessions", async () => {
      await split();
      db.importWorkout(USER_ID, watch);
      expect(summarizeWorkouts(await workoutsOn(DAY))).toMatchObject({ sessions: 2, minutes: 119 });
    });

    it("a link sent again does not undo a later edit of the workout", async () => {
      const id = await split();
      const once = link(watch, at(200));
      await send(id, [once], at(200));
      const [w] = await workoutsOn(DAY);
      await updateWorkout(mine(), USER_ID, w.id, { rev: w.rev, modality: "strength" });
      await send(id, [once], at(201));
      expect(db.workouts(USER_ID)[0]).toMatchObject({ modality: "strength", start_time: watch.start, rev: 3 });
    });
  });

  describe("a correction and a later edit of the workout", () => {
    const fix = (rpe: number | null, baseRev = 1) => op({ type: "details", baseRev, patch: { rpe } }, at(70));
    const row = () => { const [w] = db.workouts(USER_ID); return [w.rpe, w.rev]; };
    async function edit(patch: { rpe?: number | null; notes?: string }) {
      const [w] = await workoutsOn(DAY);
      await updateWorkout(mine(), USER_ID, w.id, { rev: w.rev, ...patch });
    }

    it.each([9, null])("a retry after a lost answer leaves the newer edit (%s), also one back to the old value", async (rpe) => {
      const id = await finishedLift();
      const first = fix(7);
      const answer = await send(id, [first], at(70));
      await edit({ rpe });
      expect(await send(id, [first], at(72))).toEqual(answer);
      expect(row()).toEqual([rpe, 3]);
    });

    it.each([0, 1, 2])("cut off after %i writes: a later edit of the workout stands, unless nothing had been stored", async (writes) => {
      const id = await finishedLift();
      await edit({ rpe: 9 });
      const first = fix(7);
      db.writesLeft = writes;
      await send(id, [first], at(70)).catch(() => undefined);
      db.writesLeft = Infinity;
      const stored = (await getSession(mine(), USER_ID, id)).details.rpe === 7;
      const landed = row()[0];
      await edit({ rpe: null });
      await send(id, [first], at(72));
      expect({ landed, afterRetry: row()[0] }).toEqual(stored ? { landed: 7, afterRetry: null } : { landed: 9, afterRetry: 7 });
    });

    it.each([null, 8])("two corrections at the same time leave the session and the workout with the later one (%s)", async (rpe) => {
      for (const race of ["afterRead", "afterWrite"] as const) {
        db = new TrainingDb();
        const id = await finishedLift();
        // The other device's correction runs whole inside this one's request.
        const other = fix(rpe, race === "afterRead" ? 1 : 2);
        db[race] = { table: "training_sessions", run: async () => { await send(id, [other], at(71)); } };
        const first = send(id, [fix(7)], at(70));
        if (race === "afterRead") expect(await refusal(first)).toEqual([409, "stale"]);
        else await first;
        expect((await getSession(mine(), USER_ID, id)).details.rpe).toBe(rpe);
        expect(row()[0]).toBe(rpe);
      }
    });

    it("an end before the start the workout was given by hand is refused for good, and nothing is stored", async () => {
      const id = await finishedLift();
      const [w] = await workoutsOn(DAY);
      await updateWorkout(mine(), USER_ID, w.id, { rev: w.rev, start: at(50).toISOString() });
      const before = JSON.stringify(db.tables);
      const end = (baseRev: number) => op({ type: "details", baseRev, patch: { endedAt: at(40).toISOString() } }, at(70));
      const alone = end(1);
      for (const now of [at(70), at(71)]) expect(await refusal(send(id, [alone], now))).toEqual([422, "workout_window"]);
      expect(JSON.stringify(db.tables)).toBe(before);

      // In a batch only that one is refused: what came before it is stored, as with any other refusal.
      const ops = [fix(7), end(2), op({ type: "details", baseRev: 2, patch: { title: "Legs" } }, at(72))];
      expect(await send(id, ops, at(73))).toMatchObject({ applied: 1, session: { details: { rpe: 7, title: null } } });
      expect(await refusal(send(id, ops.slice(1), at(73)))).toEqual([422, "workout_window"]);
      expect((await send(id, ops.slice(2), at(73))).session).toMatchObject({ details: { title: "Legs" }, endedAt: at(60).toISOString() });
      expect(db.workouts(USER_ID)[0]).toMatchObject({ rpe: 7, title: "Legs", start_time: at(50).toISOString(), end_time: at(60).toISOString() });
    });

    it("a new correction replaces an edit made on the workout before it", async () => {
      const id = await finishedLift();
      await edit({ rpe: 9 });
      await send(id, [fix(6)], at(70));
      expect(row()).toEqual([6, 3]);
    });
  });

  it("a finish that carries older details ends the session and lands the newer ones", async () => {
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    await send(s.id, [op({ type: "details", baseRev: 1, patch: { rpe: 9 } }, at(50))], at(50));
    const late = op({ type: "finish", baseRev: 1, details: { rpe: 7 } }, at(49));
    for (const now of [at(55), at(56)]) {
      const { session, applied } = await send(s.id, [late], now);
      expect([applied, session.status, session.details.rpe]).toEqual([1, "finished", 9]);
      expect(session.history.find((e) => e.op.opId === late.opId)?.refused).toBe("stale");
    }
    expect(db.workouts(USER_ID).map((w) => w.rpe)).toEqual([9]);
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
