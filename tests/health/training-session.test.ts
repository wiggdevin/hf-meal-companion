/**
 * JADOS 05a: pure training session state machine (lib/training/session.ts). Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { localDateOf } from "@/lib/health/daily";
import {
  MAX_HISTORY, trainingOpSchema, trainingSessionSchema, trainingStartSchema,
  type TrainingOp, type TrainingSession,
} from "@/lib/training/schema";
import {
  activeMs, applyOp, applyOps, landedWorkout, priorFrom, restRemainingMs, setNumber, startSession,
} from "@/lib/training/session";
import { at, op, ZONE } from "@/tests/fixtures/jados-health/training";
import { detOp, dOp, finOp, pOp, rOp, setAdd, setDone, setUpd } from "./_training_fixtures";

const MIN = 60_000;
const begin = (kind: "lift" | "run" = "lift", when = at(0)): TrainingSession =>
  startSession({ id: randomUUID(), kind, origin: "web", tz: ZONE, startedAt: when.toISOString() }, when);
const run = (s: TrainingSession, o: TrainingOp, now = new Date(o.at)): TrainingSession => {
  const r = applyOp(s, o, now);
  if (r.rejection) throw new Error(`${o.type} refused: ${r.rejection.code}`);
  return r.session;
};
const code = (s: TrainingSession, o: TrainingOp, now = new Date(o.at)) => applyOp(s, o, now).rejection?.code ?? null;
const mins = (s: TrainingSession, now: Date) => activeMs(s, now) / MIN;
const runSeq = (s: TrainingSession, ops: TrainingOp[], now = new Date(ops.at(-1)!.at)) => applyOps(s, ops, now).session;

describe("training session state machine", () => {
  it("handles pauses across lock/finish, retries, no-op pause, and backward clocks", () => {
    const locked = run(begin(), pOp(20));
    const done = runSeq(locked, [rOp(200), finOp(at(230))]);
    const pFin = runSeq(begin(), [pOp(30), finOp(at(90))]);
    expect([mins(locked, at(200)), done.status, done.endedAt, mins(done, at(999)), pFin.pauses, mins(pFin, at(90))])
      .toEqual([20, "finished", at(230).toISOString(), 50,
        [{ startedAt: at(30).toISOString(), endedAt: at(90).toISOString() }], 30]);
    const setId = randomUUID();
    const ops = [pOp(5), rOp(6), setAdd(setId, "Squat", at(7)), setDone(setId, 1, at(8), { reps: 5 }, 90),
      op({ type: "rest_clear" }, at(9)), detOp(1, { rpe: 7 }, at(9)),
      op({ type: "set_remove", setId, baseRev: 2 }, at(9)), finOp(at(10))];
    const all = applyOps(begin(), ops, at(10));
    expect(all).toMatchObject({ applied: ops.length, rejection: null });
    for (const o of ops) expect(applyOp(all.session, o, at(50)).session).toBe(all.session);
    const second = pOp(11);
    const resumed = run(run(run(run(begin(), pOp(10)), second), rOp(15)), second, at(16));
    const skew = run(run(begin(), pOp(10)), rOp(9), at(10));
    expect([resumed.status, mins(skew, at(20)), run(skew, finOp(at(45)), at(30)).endedAt])
      .toEqual(["active", 20, at(30).toISOString()]);
  });

  it("guards closed/finished states, zero/>24h active time, full history, and stale finish details", () => {
    const gone = run(begin(), dOp(5));
    const done = run(begin(), finOp(at(30), 1, { title: "Legs", rpe: 9 }));
    const forgotten = begin();
    expect([gone.status, gone.endedAt, code(gone, finOp(at(6))), code(gone, setAdd(randomUUID(), "Squat", at(6))),
      code(gone, dOp(6)), code(done, dOp(31)), code(done, rOp(31)), run(done, finOp(at(40))).endedAt,
      code(done, finOp(at(40), 2, { rpe: 7 })), code(done, finOp(at(31), 1, { title: "Legs" })),
      run(done, done.history.at(-1)!.op, at(40)),
      code(run(begin(), pOp(0)), finOp(at(30))), code(forgotten, finOp(at(3 * 1440))),
      run(forgotten, finOp(at(45)), at(3 * 1440)).endedAt])
      .toEqual(["discarded", null, "session_closed", "session_closed", null, "already_finished", "session_closed",
        at(30).toISOString(), "already_finished", "already_finished", done, "no_active_time", "too_long", at(45).toISOString()]);
    const saved = run(begin(), detOp(1, { rpe: 9 }, at(50)));
    const late = finOp(at(49), 1, { rpe: 7, title: "Legs" });
    const dLate = run(saved, late, at(55));
    expect([dLate.status, dLate.endedAt, dLate.details, trainingSessionSchema.parse(dLate), dLate.history.at(-1),
      code(dLate, detOp(2, { rpe: 6 }, at(52)), at(55))])
      .toEqual(["finished", at(49).toISOString(), expect.objectContaining({ rpe: 9, title: null }), dLate,
        expect.objectContaining({ op: expect.objectContaining({ opId: late.opId }), refused: "stale", before: null }), "stale"]);
    const v2 = run(begin(), detOp(1, { rpe: 9 }, at(20)));
    for (const [baseRev, rpe] of [[2, 7], [1, 9]]) {
      const fin = run(v2, finOp(at(30), baseRev, { rpe }));
      expect([fin.status, fin.details.rpe, fin.history.at(-1)!.refused]).toEqual(["finished", rpe, undefined]);
    }
    const noRev = { opId: randomUUID(), at: at(30).toISOString(), type: "finish", details: { rpe: 7 } };
    expect(trainingOpSchema.safeParse(noRev).success).toBe(false);
  });

  it.each(["finish", "discard"] as const)("a full session refuses pause, takes one %s, refuses another, allows retry", (type) => {
    const f = { ...begin(), history: Array.from({ length: MAX_HISTORY }, () => (
      { op: op({ type: "rest_clear" }, at(1)), receivedAt: at(1).toISOString(), before: null })) };
    const last = op({ type }, at(2));
    const ended = run(f, last);
    expect([code(f, pOp(2)), ended.history.length, code(ended, op({ type }, at(3))), run(ended, last, at(3))])
      .toEqual(["session_full", MAX_HISTORY + 1, "session_full", ended]);
  });

  it("handles sets, stale edits, numbering, rest timer, priorFrom, and post-finish corrections", () => {
    const setId = randomUUID();
    const planned = () => run(begin(), setAdd(setId, "Bench press", at(1), { suggestion: { load: 62.5, unit: "kg", reps: 8 } }));
    const s = runSeq(planned(), [setDone(setId, 1, at(3), { load: 60, unit: "kg", reps: 8, rpe: 8.5 }),
      setAdd(randomUUID(), "Pull-up", at(4), { bodyweight: true, load: -20, unit: "lb", reps: 6, side: "left", group: "A" })]);
    expect([run(planned(), setDone(setId, 1, at(3))).sets[0], s.sets,
      code(begin(), setAdd(randomUUID(), "Row", at(2), { load: 40 })),
      code(begin(), setAdd(randomUUID(), "Row", at(2), { load: -10, unit: "kg" })),
      code(begin("run"), setAdd(randomUUID(), "Row", at(2), {})),
      code(begin(), finOp(at(30), 1, { distanceM: 5000 }))]).toEqual([
      expect.objectContaining({ done: true, doneAt: at(3).toISOString(), load: null, reps: null, rpe: null,
        suggestion: { load: 62.5, unit: "kg", reps: 8 } }),
      [expect.objectContaining({ load: 60, unit: "kg", reps: 8, rpe: 8.5, side: null, group: null }),
        expect.objectContaining({ load: -20, unit: "lb", bodyweight: true, side: "left", group: "A" })],
      "invalid", "invalid", "invalid", "invalid"]);
    const phone = setDone(setId, 1, at(3), { reps: 8 });
    const doneS = run(planned(), phone);
    expect([code(doneS, setUpd(setId, 1, { reps: 6 }, at(3))),
      ...[{ reps: 6 }, { reps: 8 }, undefined].map((a) => code(doneS, setDone(setId, 1, at(3), a))),
      run(doneS, phone, at(4)), run(doneS, setDone(setId, 2, at(4))).sets])
      .toEqual(["stale", "stale", "stale", "stale", doneS, doneS.sets]);
    const ids = Array.from({ length: 4 }, () => randomUUID());
    let num = runSeq(begin(), ([["Squat"], [" squat "], ["Split squat", "left"], ["Split squat", "right"]] as const)
      .map(([ex, side], i) => setAdd(ids[i], ex, at(i + 1), { side: side ?? null })));
    expect(ids.map((id) => setNumber(num, id))).toEqual([1, 2, 1, 1]);
    num = run(num, op({ type: "set_remove", setId: ids[0], baseRev: 1 }, at(6)));
    expect([ids.map((id) => setNumber(num, id)), num.sets[0].removedAt]).toEqual([[null, 1, 1, 1], at(6).toISOString()]);
    const timed = run(planned(), setDone(setId, 1, at(3), undefined, 120));
    const re = trainingSessionSchema.parse(JSON.parse(JSON.stringify(timed)));
    const prior = runSeq(planned(), [setDone(setId, 1, at(3), { load: 60, unit: "kg", reps: 7 }),
      setAdd(randomUUID(), "Bench press", at(4))]);
    expect([timed.rest, restRemainingMs(re, at(4)), restRemainingMs(re, at(60)), run(timed, finOp(at(61))).rest,
      priorFrom(prior, "BENCH  press"), priorFrom(prior, "Squat")]).toEqual([
      { endsAt: at(5).toISOString(), seconds: 120, setId }, MIN, 0, null,
      { sessionId: prior.id, startedAt: prior.startedAt,
        sets: [{ load: 60, unit: "kg", reps: 7, rpe: null, side: null, bodyweight: false }] }, null]);
    const id = randomUUID();
    const dead = runSeq(begin(), [setAdd(id, "Deadlift", at(1), { load: 100, unit: "kg", reps: 5 }), finOp(at(30))]);
    const deadUpd = run(dead, setUpd(id, 1, { reps: 4 }, at(60)));
    const fin = run(begin(), finOp(at(30)));
    expect([deadUpd.sets[0], deadUpd.history.at(-1), landedWorkout(deadUpd),
      run(fin, detOp(1, { endedAt: at(40).toISOString() }, at(60))).endedAt,
      code(fin, detOp(1, { endedAt: at(-1).toISOString() }, at(60))),
      code(fin, detOp(1, { endedAt: at(90).toISOString() }, at(60))),
      code(fin, detOp(2, { rpe: 5 }, at(60))), code(begin(), detOp(1, { endedAt: at(40).toISOString() }, at(60)))]).toEqual([
      expect.objectContaining({ reps: 4, load: 100, rev: 2 }),
      expect.objectContaining({ before: expect.objectContaining({ reps: 5 }), receivedAt: at(60).toISOString() }),
      landedWorkout(dead), at(40).toISOString(), "invalid", "invalid", "stale", "invalid"]);
  });

  it.each([
    ["0000-01-01T00:00:00Z", false], ["0000-12-31T23:59:59.999Z", false], ["0001-01-01T00:00:00+01:00", false],
    ["9999-12-31T23:30:00-01:00", false], ["0001-01-01T00:00:00Z", true], ["9999-12-31T23:59:59Z", true],
  ])("startedAt %s accepted=%s", (startedAt, ok) => {
    expect(trainingStartSchema.safeParse({ id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt }).success).toBe(ok);
  });

  it.each([["a NUL", "Leg\0s"], ["half of a surrogate pair", "Leg\ud83d"]])("refuses %s in every text", (_n, bad) => {
    const base = { opId: randomUUID(), at: at(1).toISOString() };
    const bodies = [{ type: "details", baseRev: 1, patch: { title: bad } }, { type: "details", baseRev: 1, patch: { notes: bad } },
      { type: "set_add", setId: randomUUID(), exercise: bad }, { type: "pause", device: bad },
      { type: "set_add", setId: randomUUID(), exercise: "Row", fields: { group: bad } }];
    expect([bodies.map((b) => trainingOpSchema.safeParse({ ...base, ...b }).success),
      trainingOpSchema.safeParse({ ...base, type: "details", baseRev: 1, patch: { title: "Legs 🏋️" } }).success])
      .toEqual([bodies.map(() => false), true]);
  });

  it("refuses unknown tz, keeps run distance/nulls, strips pause time, and stays 60 min across midnight/DST", () => {
    const runS = run(begin("run"), finOp(at(28), 1, { distanceM: 5000 }));
    const p = runSeq(begin(), [pOp(20), rOp(140), finOp(at(170))]);
    expect([trainingSessionSchema.safeParse({ ...begin(), tz: "Mars/Olympus" }).success, landedWorkout(runS),
      landedWorkout(run(begin("run"), finOp(at(28)))).distance_m, landedWorkout(p), p.endedAt]).toEqual([
      false, { modality: "endurance", title: null, start_time: at(0).toISOString(), end_time: at(28).toISOString(),
        tz: ZONE, active_kcal: null, distance_m: 5000, rpe: null, notes: null }, null,
      expect.objectContaining({ start_time: at(0).toISOString(), end_time: at(50).toISOString() }), at(170).toISOString()]);
    for (const [from, date] of [["2027-03-11T04:30:00.000Z", "2027-03-10"], ["2027-03-14T06:30:00.000Z", "2027-03-14"],
      ["2027-11-07T05:30:00.000Z", "2027-11-07"]] as const) {
      const t = Date.parse(from);
      const w = landedWorkout(runSeq(begin("lift", at(0, t)), [pOp(20, t), rOp(50, t), finOp(at(90, t))]));
      expect([(Date.parse(w.end_time) - Date.parse(w.start_time)) / MIN, localDateOf(w.start_time, w.tz)]).toEqual([60, date]);
    }
  });
});
