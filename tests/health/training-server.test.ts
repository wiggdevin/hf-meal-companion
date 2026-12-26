/**
 * JADOS 05a: training session store (training-sessions.ts) and landed workout lifecycle.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { summarizeWorkouts, workoutCreateSchema } from "@/lib/health/workouts";
import { applySessionOps, createSession, getSession, listSessions, priorPerformance } from "@/lib/server/training-sessions";
import { deleteWorkout, updateWorkout } from "@/lib/server/workouts";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, op, OTHER_USER, refusal, start } from "@/tests/fixtures/jados-health/training";
import { quietErrors, trainingDb } from "./_training_db_harness";
import { detOp, dOp, finOp, occupyWorkout, pOp, rOp, setAdd, setDone, setUpd } from "./_training_fixtures";

const t = trainingDb();
const fix = (rpe: number | null, baseRev = 1) => detOp(baseRev, { rpe }, at(70));
const row = () => { const [w] = t.wk(); return [w.rpe, w.rev]; };
const edit = async (patch: { rpe?: number | null; start?: string }) => {
  const [w] = await t.workoutsOn(DAY);
  await updateWorkout(t.mine(), USER_ID, w.id, { rev: w.rev, ...patch });
};
describe("training session store", () => {
  it("handles concurrent starts, idempotent retries, and offline finished session alongside live", async () => {
    const results = await Promise.allSettled([t.create(start({ origin: "ios" })), t.create(start({ origin: "web" }))]);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect([results.map((r) => r.status).sort(), lost.reason.status, lost.reason.code])
      .toEqual([["fulfilled", "rejected"], 409, "active_session"]);
    const { active } = await t.list();
    expect([t.sess().length, active?.id]).toEqual([1, t.sess()[0].id]);
    await t.send(active!.id, [dOp(1)], at(1));
    const s = start(); const first = await t.create(s, [], at(2));
    expect([(await t.create(s, [], at(5))).session, t.wk()]).toEqual([first.session, []]);
    const offline = start(); const done = await t.create(offline, [finOp(at(45))], at(101));
    expect([done.session.status, t.wk().length, (await t.list()).recent.map((r) => r.id)]).toEqual(["finished", 1, [offline.id]]);
  });
  it.each(["PGRST205", "PGRST202"])("answers 503 while table or function is missing (%s)", async (code) => {
    t.failNext("training_sessions", code, "not found in the schema cache");
    expect(await refusal(t.create(start()))).toEqual([503, "unavailable"]);
  });
  it("retries every transition idempotently, rejects stale concurrent edits, and keeps distinct adds", async () => {
    const [s, setId] = [start(), randomUUID()]; await t.create(s);
    const ops = [pOp(5), rOp(10), setAdd(setId, "Squat", at(11)),
      setDone(setId, 1, at(12), { load: 80, unit: "kg", reps: 5 }, 120), op({ type: "rest_clear" }, at(13)),
      finOp(at(60), 1, { rpe: 7 })];
    for (const [i, o] of ops.entries()) expect(await t.send(s.id, [o], at(13 + i * 10))).toEqual(await t.send(s.id, [o], at(12 + i * 10)));
    expect([t.wk().length, (await t.get(s.id)).history.length]).toEqual([1, ops.length]);
    t.reset(); const [s2, id2] = [start(), randomUUID()]; await t.create(s2, [setAdd(id2, "Squat", at(1))], at(1));
    const res = await Promise.allSettled([t.send(s2.id, [setUpd(id2, 1, { reps: 5 }, at(2))], at(2)),
      t.send(s2.id, [setUpd(id2, 1, { reps: 6 }, at(2))], at(2))]);
    const lost = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
    const [set] = (await t.get(s2.id)).sets;
    expect([lost.reason.status, lost.reason.code, set.rev, [5, 6].includes(set.reps!)]).toEqual([409, "stale", 2, true]);
    await Promise.all([t.send(s2.id, [setAdd(randomUUID(), "Squat", at(3))], at(3)),
      t.send(s2.id, [setAdd(randomUUID(), "Row", at(3))], at(3))]);
    expect((await t.get(s2.id)).sets.slice(1).map((x) => x.exercise).sort()).toEqual(["Row", "Squat"]);
  });
  it("keeps earlier ops on partial failure and isolates another account's session id", async () => {
    const s = start(); await t.create(s);
    const ops = [pOp(1), op({ type: "set_remove", setId: randomUUID(), baseRev: 1 }, at(2)), rOp(3)];
    const run = await t.send(s.id, ops, at(4));
    expect([run.applied, run.session.status, await refusal(t.send(s.id, ops.slice(1), at(4)))])
      .toEqual([1, "paused", [404, "not_found"]]);
    t.reset(); const [id, before, other] = [await t.finishedLift(), t.snap(), t.db.client(OTHER_USER)];
    expect([await refusal(getSession(other, OTHER_USER, id)),
      await refusal(applySessionOps(other, OTHER_USER, id, [pOp(61)], at(61))),
      await listSessions(other, OTHER_USER), t.snap()]).toEqual([
      [404, "session_not_found"], [404, "session_not_found"], { active: null, unreadable: null, recent: [] }, before]);
    await createSession(other, OTHER_USER, start({ id }), [], at(62));
    expect([t.sess().length, (await t.get(id)).status]).toEqual([1, "finished"]);
  });
  it("lists what was done in each finished session only when it is asked for, and says unknown for what cannot be read", async () => {
    const [bench, warm, gone] = [randomUUID(), randomUUID(), randomUUID()];
    const id = await t.finish([setAdd(bench, "Bench", at(1), { load: 60, unit: "kg", reps: 5 }), setDone(bench, 1, at(2)), pOp(10), rOp(20),
      setAdd(warm, "Squat", at(21)), setAdd(gone, "bench ", at(22), { load: 60, unit: "kg", reps: 9 }), setDone(gone, 1, at(23)),
      op({ type: "set_remove", setId: gone, baseRev: 2 }, at(24)), finOp(at(60))]);
    const detailed = async () => (await listSessions(t.mine(), USER_ID, { detail: true })).recent[0];
    expect((await t.list()).recent[0]).not.toHaveProperty("lifts");
    expect(await detailed()).toMatchObject({ id, minutes: 50, distanceM: null, // Ten of the sixty minutes were a pause.
      lifts: [{ exercise: "Bench", sets: [{ load: 60, unit: "kg", reps: 5, rpe: null, side: null, bodyweight: false }] }] });
    t.sess()[0].sets = [{ id: "not a set" }] as never;
    expect(await detailed()).toMatchObject({ id, minutes: null, lifts: null });
  });
  it("returns newest earlier prior performance and quotes PostgREST special-char array elements", async () => {
    const lift = (m: number, load: number) => {
      const setId = randomUUID();
      return t.finish([setAdd(setId, "Squat", at(m + 1), { suggestion: { load: 999, unit: "kg", reps: 1 } }),
        setDone(setId, 1, at(m + 2), { load, unit: "kg", reps: 5 }), finOp(at(m + 30))], { startedAt: at(m).toISOString() }, at(m + 30));
    };
    await lift(0, 80); const newest = await lift(60, 85);
    expect([(await t.prior(" SQUAT"))?.sets[0].load, (await t.prior("squat", newest))?.sets[0].load,
      await t.prior("Bench press"), await priorPerformance(t.db.client(OTHER_USER), OTHER_USER, "Squat", null)])
      .toEqual([85, 80, null, null]);
    const NAME = 'Press, "over\\head" {wide}';
    const id = await t.finish([setAdd(randomUUID(), NAME, at(1)), finOp(at(30))], {}, at(30));
    expect([await t.prior(NAME), await t.prior("Press")]).toEqual([null, null]);
    const sid = randomUUID();
    const sId = await t.finish([setAdd(sid, NAME, at(1)), setDone(sid, 1, at(2), { reps: 5 }), finOp(at(30))], {}, at(30));
    expect([(await t.prior(NAME))?.sessionId, id !== sId]).toEqual([sId, true]);
    const urls: URL[] = [];
    const client = createClient("http://db.test", "fixture-key", { auth: { persistSession: false },
      global: { fetch: async (input) => { urls.push(new URL(String(input))); return Response.json([]); } } });
    expect([await priorPerformance(client, USER_ID, NAME, null), urls.map((u) => u.searchParams.get("exercise_keys"))])
      .toEqual([null, [String.raw`cs.{"press, \"over\\head\" {wide}"}`]]);
  });
  it("handles unreadable live/finished rows, bad started_at, and unknown tz without leaking payload", async () => {
    const log = quietErrors();
    const done = await t.finish([finOp(at(-60))], { startedAt: at(-90).toISOString() }, at(0));
    const s = start(); await t.create(s);
    const bad = [{ from: "another version" }]; t.sess().find((r) => r.id === s.id)!.sets = bad;
    const list = await t.list();
    expect([await refusal(t.get(s.id)), await refusal(t.send(s.id, [pOp(1)], at(1))),
      list.active, list.unreadable, list.recent.map((r) => r.id)]).toEqual([[409, "unreadable"], [409, "unreadable"], null, s.id, [done]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("another version");
    const ops = [dOp(5), setAdd(randomUUID(), "Squat", at(6)), finOp(at(7))];
    expect([await t.send(s.id, ops, at(8)), await t.send(s.id, [ops[0]], at(9)), await refusal(t.send(s.id, ops.slice(1), at(8))),
      t.sess().find((r) => r.id === s.id), t.wk().length]).toEqual([
      expect.objectContaining({ applied: 1, session: expect.objectContaining({ id: s.id, status: "discarded", rev: 2, sets: [] }) }),
      expect.objectContaining({ applied: 1, session: expect.objectContaining({ id: s.id, status: "discarded", rev: 2 }) }),
      [409, "unreadable_ended"], expect.objectContaining({ status: "discarded", sets: bad }), 1]);
    await t.create(start(), [], at(10));
    expect(t.sess().map((r) => r.status)).toEqual(["finished", "discarded", "active"]);
    t.reset(); const finId = await t.finishedLift(); t.sess()[0].history = [{}];
    expect([await refusal(t.send(finId, [dOp(70)], at(70))), t.sess()[0].status]).toEqual([[409, "unreadable_ended"], "finished"]);
    t.reset(); const badStart = start(); await t.create(badStart); t.sess()[0].started_at = "infinity";
    expect([await t.list(), await refusal(t.get(badStart.id)),
      (await t.send(badStart.id, [dOp(40)], at(40))).session.status, (await t.create(start(), [], at(41))).session.status])
      .toEqual([{ active: null, unreadable: badStart.id, recent: [] }, [409, "unreadable"], "discarded", "active"]);
    t.reset(); const [tzDone, tzLive] = [await t.finishedLift(), start({ startedAt: at(70).toISOString() })];
    await t.create(tzLive, [], at(70));
    for (const r of t.sess()) r.tz = "Mars/Olympus";
    expect([await refusal(t.get(tzDone)), await t.list()]).toEqual([
      [409, "unreadable_ended"], { active: null, unreadable: tzLive.id, recent: [] }]);
    const { session } = await t.send(tzLive.id, [dOp(80)], at(80));
    expect([session.status, session.tz]).toEqual(["discarded", "UTC"]);
  });
});
describe("landing a finished session", () => {
  it("rolls back failed workout writes, lands concurrent finishes once, and discard beats finish", async () => {
    const [s, finish] = [start(), finOp(at(60))];
    t.failNext("health_workouts", "57014", "timeout");
    await expect(t.create(s, [finish], at(60))).rejects.toThrow("timeout");
    expect(t.sess()).toEqual([]); await t.create(s);
    t.failNext("health_workouts", "57014", "timeout");
    await expect(t.send(s.id, [finish], at(60))).rejects.toThrow("timeout");
    expect([t.sess()[0].status, t.wk().length]).toEqual(["active", 0]);
    await t.send(s.id, [finish], at(61));
    expect([t.sess()[0].status, t.wk().length]).toEqual(["finished", 1]);
    t.reset(); const s2 = start(); await t.create(s2);
    await Promise.all([t.send(s2.id, [finOp(at(60))], at(60)), t.send(s2.id, [finOp(at(60))], at(60))]);
    expect(t.wk()).toHaveLength(1);
    t.reset(); const s3 = start(); await t.create(s3);
    t.db.afterRead = { table: "training_sessions", run: async () => { await t.send(s3.id, [dOp(60)], at(60)); } };
    expect([await refusal(t.send(s3.id, [finOp(at(60))], at(60))), t.sess()[0].status, t.wk().length])
      .toEqual([[409, "session_closed"], "discarded", 0]);
  });
  it("counts active minutes across pauses and propagates detail edits but not set edits", async () => {
    await t.finish([pOp(30), rOp(150), finOp(at(180))], {}, at(180));
    const workouts = await t.workoutsOn(DAY);
    expect([summarizeWorkouts(workouts), t.exercise(workouts)]).toEqual([
      expect.objectContaining({ sessions: 1, minutes: 60, kcal: null }), expect.objectContaining({ sessions: 1, minutes: 60 })]);
    t.reset(); const runId = await t.finish([finOp(at(30), 1, { distanceM: 5000 })], { kind: "run" }, at(30));
    expect(t.wk()[0]).toMatchObject({ modality: "endurance", distance_m: 5000, active_kcal: null, rpe: null, rev: 1 });
    await t.send(runId, [detOp(2, { distanceM: 5200, rpe: 6 }, at(40))], at(40));
    expect(t.wk()[0]).toMatchObject({ distance_m: 5200, rpe: 6, rev: 2, end_time: at(30).toISOString() });
    const setId = randomUUID();
    const liftId = await t.finish([setAdd(setId, "Squat", at(51)), finOp(at(80))], { startedAt: at(50).toISOString() }, at(80));
    const landed = JSON.stringify(t.wk()[1]);
    expect([(await t.send(liftId, [setUpd(setId, 1, { reps: 8 }, at(90))], at(90))).session.sets[0].reps, JSON.stringify(t.wk()[1])])
      .toEqual([8, landed]);
  });
  it.each([9, null])("a retry after a lost answer leaves newer edit (%s)", async (rpe) => {
    const [id, first] = [await t.finishedLift(), fix(7)];
    const answer = await t.send(id, [first], at(70)); await edit({ rpe });
    expect([await t.send(id, [first], at(72)), row()]).toEqual([answer, [rpe, 3]]);
  });
  it.each([0, 1, 2])("cut off after %i writes: newer workout edit stands unless nothing stored", async (writes) => {
    const [id, first] = [await t.finishedLift(), fix(7)]; await edit({ rpe: 9 });
    t.db.writesLeft = writes; await t.send(id, [first], at(70)).catch(() => undefined); t.db.writesLeft = Infinity;
    const [stored, landed] = [(await t.get(id)).details.rpe === 7, row()[0]];
    await edit({ rpe: null }); await t.send(id, [first], at(72));
    expect({ landed, afterRetry: row()[0] }).toEqual(stored ? { landed: 7, afterRetry: null } : { landed: 9, afterRetry: 7 });
  });
  it.each([null, 8])("two concurrent corrections leave both with the later one (%s)", async (rpe) => {
    for (const race of ["afterRead", "afterWrite"] as const) {
      t.reset(); const id = await t.finishedLift();
      t.db[race] = { table: "training_sessions",
        run: async () => { await t.send(id, [fix(rpe, race === "afterRead" ? 1 : 2)], at(71)); } };
      const first = t.send(id, [fix(7)], at(70));
      if (race === "afterRead") expect(await refusal(first)).toEqual([409, "stale"]); else await first;
      expect([(await t.get(id)).details.rpe, row()[0]]).toEqual([rpe, rpe]);
    }
  });
  it("refuses invalid workout windows (before start or >24h), keeps batch semantics, and overwrites prior edit", async () => {
    const id = await t.finishedLift(); await edit({ start: at(50).toISOString() });
    const [before, end] = [t.snap(), (min: number, baseRev = 1) => detOp(baseRev, { endedAt: at(min).toISOString() }, at(70))];
    for (const now of [at(70), at(71)]) expect(await refusal(t.send(id, [end(40)], now))).toEqual([422, "workout_window"]);
    expect(t.snap()).toBe(before);
    const ops = [fix(7), end(40, 2), detOp(2, { title: "Legs" }, at(72))];
    expect([await t.send(id, ops, at(73)), await refusal(t.send(id, ops.slice(1), at(73))),
      (await t.send(id, ops.slice(2), at(73))).session, t.wk()[0]]).toEqual([
      expect.objectContaining({ applied: 1, session: expect.objectContaining({
        details: expect.objectContaining({ rpe: 7, title: null }) }) }),
      [422, "workout_window"],
      expect.objectContaining({ details: expect.objectContaining({ title: "Legs" }), endedAt: at(60).toISOString() }),
      expect.objectContaining({ rpe: 7, title: "Legs", start_time: at(50).toISOString(), end_time: at(60).toISOString() })]);
    const by = async (batched: boolean, ends: number[]) => {
      t.reset(); const sid = await t.finishedLift(); await edit({ start: at(50).toISOString() });
      const batch = ends.map((m, i) => end(m, i + 1));
      let [applied, code] = [0, null as string | null];
      for (const part of batched ? [batch] : batch.map((o) => [o])) {
        try { applied += (await t.send(sid, part, at(70))).applied; } catch (e) { code = (e as { code: string }).code; break; }
      }
      const { start_time, end_time } = t.wk()[0];
      return { applied, code: batched && applied > 0 ? "not told" : code, start_time, end_time };
    };
    expect([await by(true, [40, 60]), await by(true, [40, 60])])
      .toEqual([await by(false, [40, 60]), expect.objectContaining({ applied: 0, code: "workout_window" })]);
    for (const ends of [[55, 40, 60], [55, 58]]) {
      const { code: _told, ...b } = await by(true, ends);
      expect([await by(false, ends), b]).toEqual([expect.objectContaining(b),
        expect.objectContaining({ applied: ends.includes(40) ? 1 : 2, end_time: at(ends.includes(40) ? 55 : 58).toISOString() })]);
    }
    t.reset(); const id2 = await t.finishedLift();
    const stretch = (from: number) => Object.assign(t.wk()[0], { start_time: at(from).toISOString() });
    stretch(-1400); const snap = t.snap();
    expect([await refusal(t.send(id2, [end(41)], at(70))), t.snap()]).toEqual([[422, "workout_window"], snap]);
    await t.send(id2, [end(40)], at(70)); expect(t.wk()[0].end_time).toBe(at(40).toISOString());
    stretch(-2000); await t.send(id2, [fix(8, 2)], at(71)); expect(row()).toEqual([8, 3]);
  });
  it("replaces earlier edit, keeps newer details on stale finish, guards request_id/RPC, ignores deleted row", async () => {
    const id = await t.finishedLift(); await edit({ rpe: 9 }); await t.send(id, [fix(6)], at(70)); expect(row()).toEqual([6, 3]);
    t.reset(); const s = start(); await t.create(s); await t.send(s.id, [detOp(1, { rpe: 9 }, at(50))], at(50));
    const late = finOp(at(49), 1, { rpe: 7 });
    for (const now of [at(55), at(56)]) {
      const { session, applied } = await t.send(s.id, [late], now);
      expect([applied, session.status, session.details.rpe, session.history.find((e) => e.op.opId === late.opId)?.refused])
        .toEqual([1, "finished", 9, "stale"]);
    }
    expect(t.wk().map((w) => w.rpe)).toEqual([9]);
    t.reset(); const [s2, setId] = [start(), randomUUID()]; await t.create(s2); occupyWorkout(t.db, s2.id);
    const [other, ops] = [JSON.stringify(t.wk()), [setAdd(setId, "Squat", at(1)), finOp(at(60))]];
    expect([await t.send(s2.id, ops, at(60)), await refusal(t.send(s2.id, ops.slice(1), at(60))), JSON.stringify(t.wk())])
      .toEqual([expect.objectContaining({ applied: 1, session: expect.objectContaining({
        status: "active", sets: [expect.objectContaining({ id: setId })] }) }), [409, "workout_taken"], other]);
    const s3 = start(); occupyWorkout(t.db, s3.id);
    expect([await refusal(t.create(s3, [finOp(at(60))], at(60))), t.sess().length]).toEqual([[409, "workout_taken"], 1]);
    const log = (requestId: string) => workoutCreateSchema.safeParse({ requestId, modality: "strength",
      start: at(0).toISOString(), end: at(60).toISOString(), tz: "UTC" }).success;
    expect([log(`training:${randomUUID()}`), log("training:"), log("my-training:1")]).toEqual([false, false, true]);
    t.reset(); const id3 = await t.finishedLift();
    const [before, stored] = [t.snap(), { ...t.sess()[0] }];
    const rpc = async (args: object) => (await t.mine().rpc("store_training_session", args)).error?.code;
    expect(await rpc({ p_session: { ...stored, id: randomUUID() } })).toBe("22023");
    for (const rev of [stored.rev as number, 0]) {
      expect(await rpc({ p_session: { ...stored, rev }, p_base_rev: stored.rev })).toBe("22023");
    }
    expect(t.snap()).toBe(before);
    const [w] = await t.workoutsOn(DAY); await deleteWorkout(t.mine(), USER_ID, w.id, w.rev);
    await t.send(id3, [fix(9)], at(90));
    expect([await t.workoutsOn(DAY), t.db.tables.health_workouts.map((r) => r.rpe)]).toEqual([[], [null]]);
  });
  it.each([
    ["local midnight", "2027-03-11T04:30:00.000Z", "2027-03-10", "2027-03-11"],
    ["the 2027-03-14 daylight-saving change", "2027-03-14T06:30:00.000Z", "2027-03-14", "2027-03-15"],
    ["the 2027-11-07 daylight-saving change", "2027-11-07T05:30:00.000Z", "2027-11-07", "2027-11-08"],
  ])("a session across %s is one 60-minute workout on the day it began", async (_n, from, day, next) => {
    const ms = Date.parse(from);
    await t.finish([finOp(at(60, ms))], { startedAt: from }, at(60, ms));
    const workouts = await t.workoutsOn(day);
    expect([summarizeWorkouts(workouts), t.exercise(workouts, day), await t.workoutsOn(next)])
      .toEqual([expect.objectContaining({ sessions: 1, minutes: 60 }), expect.objectContaining({ sessions: 1, minutes: 60 }), []]);
  });
});
