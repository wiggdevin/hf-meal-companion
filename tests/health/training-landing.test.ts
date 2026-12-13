/**
 * JADOS 05a: the one `health_workouts` row a finished training session owns, and how it stays right
 * after corrections, retries, races and edits made on the workout itself. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { summarizeWorkouts, workoutCreateSchema, type Workout } from "@/lib/health/workouts";
import { applySessionOps, createSession, getSession } from "@/lib/server/training-sessions";
import { deleteWorkout, listWorkouts, updateWorkout } from "@/lib/server/workouts";
import type { TrainingOp } from "@/lib/training/schema";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, liquid, op, refusal, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

let db: TrainingDb;
beforeEach(() => { db = new TrainingDb(); });

const mine = () => db.client(USER_ID);
const send = (id: string, ops: TrainingOp[], now: Date) => applySessionOps(mine(), USER_ID, id, ops, now);
const workoutsOn = (date: string) => listWorkouts(mine(), USER_ID, date, date);
const exercise = (workouts: Workout[], date = DAY) => liquid(workouts, date).exercise;
/** A 60-minute lift, finished and landed. */
async function finishedLift(): Promise<string> {
  const s = start();
  await createSession(mine(), USER_ID, s, [op({ type: "finish" }, at(60))], at(60));
  return s.id;
}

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
    expect(exercise(workouts)).toMatchObject({ sessions: 1, minutes: 60 });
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

    it("time corrections in one batch get the answers they get one by one", async () => {
      const by = async (batched: boolean, ends: number[], workoutStart: number) => {
        db = new TrainingDb();
        const id = await finishedLift();
        const [w] = await workoutsOn(DAY);
        await updateWorkout(mine(), USER_ID, w.id, { rev: w.rev, start: at(workoutStart).toISOString() });
        const ops = ends.map((end, i) => op({ type: "details", baseRev: i + 1, patch: { endedAt: at(end).toISOString() } }, at(70)));
        let applied = 0;
        let code: string | null = null;
        for (const part of batched ? [ops] : ops.map((o) => [o])) {
          try { applied += (await send(id, part, at(70))).applied; } catch (e) { code = (e as { code: string }).code; break; }
        }
        const { start_time, end_time } = db.workouts(USER_ID)[0];
        return { applied, code: batched && applied > 0 ? "not told" : code, start_time, end_time };
      };
      // The first end leaves the workout (moved to minute 50 by hand) no length, the second would.
      expect(await by(true, [40, 60], 50)).toEqual(await by(false, [40, 60], 50));
      expect(await by(true, [40, 60], 50)).toMatchObject({ applied: 0, code: "workout_window" });
      for (const ends of [[55, 40, 60], [55, 58]]) {
        const { code: _told, ...batch } = await by(true, ends, 50);
        expect(await by(false, ends, 50)).toMatchObject(batch);
        expect(batch).toMatchObject({ applied: ends.includes(40) ? 1 : 2, end_time: at(ends.includes(40) ? 55 : 58).toISOString() });
      }
    });

    it("an end that would make the workout longer than a day is refused; its effort can still be corrected", async () => {
      const id = await finishedLift();
      const stretch = (from: number) => Object.assign(db.workouts(USER_ID)[0], { start_time: at(from).toISOString() });
      stretch(-1400);
      const before = JSON.stringify(db.tables);
      const end = (minute: number) => op({ type: "details", baseRev: 1, patch: { endedAt: at(minute).toISOString() } }, at(70));
      expect(await refusal(send(id, [end(41)], at(70)))).toEqual([422, "workout_window"]);
      expect(JSON.stringify(db.tables)).toBe(before);
      await send(id, [end(40)], at(70));
      expect(db.workouts(USER_ID)[0].end_time).toBe(at(40).toISOString());
      stretch(-2000);
      await send(id, [fix(8, 2)], at(71));
      expect(row()).toEqual([8, 3]);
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

  describe("another workout in the place of the session's own", () => {
    const occupy = (id: string) => db.insert("health_workouts", USER_ID, { user_id: USER_ID, modality: "strength",
      start_time: at(-200).toISOString(), end_time: at(-100).toISOString(), tz: "UTC", request_id: `training:${id}` });

    it("refuses the finish, keeps what came before it and leaves the other workout alone", async () => {
      const s = start();
      const setId = randomUUID();
      await createSession(mine(), USER_ID, s, [], at(0));
      occupy(s.id);
      const other = JSON.stringify(db.workouts(USER_ID));
      const ops = [op({ type: "set_add", setId, exercise: "Squat" }, at(1)), op({ type: "finish" }, at(60))];
      expect(await send(s.id, ops, at(60))).toMatchObject({ applied: 1, session: { status: "active", sets: [{ id: setId }] } });
      expect(await refusal(send(s.id, ops.slice(1), at(60)))).toEqual([409, "workout_taken"]);
      expect(db.sessions(USER_ID)[0]).toMatchObject({ status: "active", rev: 2 });
      expect(JSON.stringify(db.workouts(USER_ID))).toBe(other);
    });

    it("refuses a session that is started and finished in one request, and stores none of it", async () => {
      const s = start();
      occupy(s.id);
      expect(await refusal(createSession(mine(), USER_ID, s, [op({ type: "finish" }, at(60))], at(60)))).toEqual([409, "workout_taken"]);
      expect(db.sessions(USER_ID)).toEqual([]);
    });

    it("cannot be logged by hand: the request id of a session is not accepted from outside", () => {
      const log = (requestId: string) => workoutCreateSchema.safeParse({ requestId, modality: "strength",
        start: at(0).toISOString(), end: at(60).toISOString(), tz: "UTC" }).success;
      expect([log(`training:${randomUUID()}`), log("training:"), log("my-training:1")]).toEqual([false, false, true]);
    });
  });

  it("the store refuses a finished session with no workout, and a revision that does not move on", async () => {
    const id = await finishedLift();
    const before = JSON.stringify(db.tables);
    const stored = { ...db.sessions(USER_ID)[0] };
    const rpc = async (args: object) => (await mine().rpc("store_training_session", args)).error?.code;
    expect(await rpc({ p_session: { ...stored, id: randomUUID() } })).toBe("22023");
    for (const rev of [stored.rev as number, 0]) {
      expect(await rpc({ p_session: { ...stored, rev }, p_base_rev: stored.rev })).toBe("22023");
    }
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(id).toBe(stored.id);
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
    expect(exercise(workouts, day)).toMatchObject({ sessions: 1, minutes: 60 });
    expect(await workoutsOn(next)).toEqual([]);
  });
});
