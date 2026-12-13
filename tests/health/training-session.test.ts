/**
 * JADOS 05a: the training session state machine (lib/training/session.ts), with no database and an
 * explicit clock. Synthetic data only.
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

const ZONE = "America/New_York";
const MIN = 60_000;
const T0 = Date.parse("2027-03-10T18:00:00.000Z");
const at = (minutes: number, from = T0) => new Date(from + minutes * MIN);

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
/** An operation as it crosses the wire: parsed by the schema the route uses. */
function op(input: Without<TrainingOp, "opId" | "at">, when: Date): TrainingOp {
  return trainingOpSchema.parse({ opId: randomUUID(), at: when.toISOString(), ...input });
}
function begin(kind: "lift" | "run" = "lift", when = at(0)): TrainingSession {
  return startSession({ id: randomUUID(), kind, origin: "web", tz: ZONE, startedAt: when.toISOString() }, when);
}
function run(s: TrainingSession, o: TrainingOp, now = new Date(o.at)): TrainingSession {
  const r = applyOp(s, o, now);
  if (r.rejection) throw new Error(`${o.type} refused: ${r.rejection.code}`);
  return r.session;
}
function code(s: TrainingSession, o: TrainingOp, now = new Date(o.at)): string | null {
  return applyOp(s, o, now).rejection?.code ?? null;
}
const minutes = (s: TrainingSession, now: Date) => activeMs(s, now) / MIN;

describe("start, pause, resume, finish, discard", () => {
  it("a pause across a screen lock takes the whole gap out of the active time", () => {
    let s = run(begin(), op({ type: "pause" }, at(20)));
    expect(minutes(s, at(200))).toBe(20);
    s = run(s, op({ type: "resume" }, at(200)));
    s = run(s, op({ type: "finish" }, at(230)));
    expect(s).toMatchObject({ status: "finished", endedAt: at(230).toISOString() });
    expect(minutes(s, at(999))).toBe(50);
  });

  it("finishing while paused ends the pause at the finish and counts none of it", () => {
    const s = run(run(begin(), op({ type: "pause" }, at(30))), op({ type: "finish" }, at(90)));
    expect(s.pauses).toEqual([{ startedAt: at(30).toISOString(), endedAt: at(90).toISOString() }]);
    expect(minutes(s, at(90))).toBe(30);
  });

  it("a retry of every transition changes nothing, also after later ones", () => {
    const setId = randomUUID();
    const ops = [op({ type: "pause" }, at(5)), op({ type: "resume" }, at(6)),
      op({ type: "set_add", setId, exercise: "Squat" }, at(7)),
      op({ type: "set_complete", setId, baseRev: 1, actual: { reps: 5 }, restSeconds: 90 }, at(8)),
      op({ type: "rest_clear" }, at(9)), op({ type: "details", baseRev: 1, patch: { rpe: 7 } }, at(9)),
      op({ type: "set_remove", setId, baseRev: 2 }, at(9)), op({ type: "finish" }, at(10))];
    const done = applyOps(begin(), ops, at(10));
    expect(done).toMatchObject({ applied: ops.length, rejection: null });
    for (const o of ops) expect(applyOp(done.session, o, at(50)).session).toBe(done.session);
  });

  it("a pause that had no effect stays without effect when its retry comes after a resume", () => {
    const second = op({ type: "pause" }, at(11));
    let s = run(run(begin(), op({ type: "pause" }, at(10))), second);
    s = run(s, op({ type: "resume" }, at(15)));
    expect(run(s, second, at(16)).status).toBe("active");
  });

  it("a second device's clock that runs behind never moves time backwards or into the future", () => {
    let s = run(begin(), op({ type: "pause" }, at(10)));
    s = run(s, op({ type: "resume" }, at(9)), at(10));
    expect(minutes(s, at(20))).toBe(20);
    s = run(s, op({ type: "finish" }, at(45)), at(30));
    expect(s.endedAt).toBe(at(30).toISOString());
  });

  it("a discarded session accepts nothing more and a finished one cannot be discarded", () => {
    const gone = run(begin(), op({ type: "discard" }, at(5)));
    expect(gone).toMatchObject({ status: "discarded", endedAt: null });
    expect(code(gone, op({ type: "finish" }, at(6)))).toBe("session_closed");
    expect(code(gone, op({ type: "set_add", setId: randomUUID(), exercise: "Squat" }, at(6)))).toBe("session_closed");
    expect(code(gone, op({ type: "discard" }, at(6)))).toBeNull();
    const done = run(begin(), op({ type: "finish" }, at(30)));
    expect(code(done, op({ type: "discard" }, at(31)))).toBe("already_finished");
    expect(code(done, op({ type: "resume" }, at(31)))).toBe("session_closed");
  });

  it("a second finish is harmless, unless it says something different", () => {
    const done = run(begin(), op({ type: "finish", baseRev: 1, details: { rpe: 7 } }, at(30)));
    expect(run(done, op({ type: "finish" }, at(40))).endedAt).toBe(at(30).toISOString());
    expect(code(done, op({ type: "finish", baseRev: 2, details: { rpe: 9 } }, at(40)))).toBe("already_finished");
  });

  it("a second finish whose details agree is refused too: the change queued after it names another revision", () => {
    const phone = op({ type: "finish", baseRev: 1, details: { title: "Legs", rpe: 9 } }, at(30));
    const done = run(begin(), phone);
    expect(code(done, op({ type: "finish", baseRev: 1, details: { title: "Legs" } }, at(31)))).toBe("already_finished");
    expect(run(done, phone, at(40))).toBe(done);
  });

  it("a session with no active time, or longer than a day, is refused instead of given a made-up length", () => {
    const paused = run(begin(), op({ type: "pause" }, at(0)));
    expect(code(paused, op({ type: "finish" }, at(30)))).toBe("no_active_time");
    const forgotten = begin();
    expect(code(forgotten, op({ type: "finish" }, at(3 * 1440)))).toBe("too_long");
    expect(run(forgotten, op({ type: "finish" }, at(45)), at(3 * 1440)).endedAt).toBe(at(45).toISOString());
  });

  const full = () => ({ ...begin(), history: Array.from({ length: MAX_HISTORY }, () => (
    { op: op({ type: "rest_clear" }, at(1)), receivedAt: at(1).toISOString(), before: null })) });

  it("a full session can still be finished", () => {
    expect(code(full(), op({ type: "pause" }, at(2)))).toBe("session_full");
    expect(code(full(), op({ type: "finish" }, at(2)))).toBeNull();
  });

  it.each(["finish", "discard"] as const)("a full session takes one %s; another one is refused, its retry is not", (type) => {
    const last = op({ type }, at(2));
    const ended = run(full(), last);
    expect(ended.history).toHaveLength(MAX_HISTORY + 1);
    expect(code(ended, op({ type }, at(3)))).toBe("session_full");
    expect(run(ended, last, at(3))).toBe(ended);
  });

  it("details given with a finish from an older copy are left out and reported; the session still ends", () => {
    const saved = run(begin(), op({ type: "details", baseRev: 1, patch: { rpe: 9 } }, at(50)));
    const late = op({ type: "finish", baseRev: 1, details: { rpe: 7, title: "Legs" } }, at(49));
    const done = run(saved, late, at(55));
    expect(done).toMatchObject({ status: "finished", endedAt: at(49).toISOString(), details: { rpe: 9, title: null } });
    expect(done.history.at(-1)).toMatchObject({ op: { opId: late.opId }, refused: "stale", before: null });
    expect(trainingSessionSchema.parse(done)).toEqual(done);
    // What the same device queued after that finish was made on the refused values.
    expect(code(done, op({ type: "details", baseRev: 2, patch: { rpe: 6 } }, at(52)), at(55))).toBe("stale");
  });

  it("details given with a finish are taken from a current copy, and from an older one that agrees", () => {
    const saved = run(begin(), op({ type: "details", baseRev: 1, patch: { rpe: 9 } }, at(20)));
    for (const [baseRev, rpe] of [[2, 7], [1, 9]]) {
      const done = run(saved, op({ type: "finish", baseRev, details: { rpe } }, at(30)));
      expect([done.status, done.details.rpe, done.history.at(-1)!.refused]).toEqual(["finished", rpe, undefined]);
    }
    expect(trainingOpSchema.safeParse({ opId: randomUUID(), at: at(30).toISOString(), type: "finish",
      details: { rpe: 7 } }).success).toBe(false);
  });
});

describe("sets", () => {
  const setId = randomUUID();
  const planned = () => run(begin(), op({ type: "set_add", setId, exercise: "Bench press",
    fields: { suggestion: { load: 62.5, unit: "kg", reps: 8 } } }, at(1)));

  it("one tap completes a set; a suggestion never becomes the recorded figure", () => {
    const s = run(planned(), op({ type: "set_complete", setId, baseRev: 1 }, at(3)));
    expect(s.sets[0]).toMatchObject({ done: true, doneAt: at(3).toISOString(), load: null, reps: null, rpe: null,
      suggestion: { load: 62.5, unit: "kg", reps: 8 } });
  });

  it("keeps load with its unit, reps, effort, side, bodyweight and superset group", () => {
    const pull = randomUUID();
    let s = run(planned(), op({ type: "set_complete", setId, baseRev: 1,
      actual: { load: 60, unit: "kg", reps: 8, rpe: 8.5 } }, at(3)));
    s = run(s, op({ type: "set_add", setId: pull, exercise: "Pull-up",
      fields: { bodyweight: true, load: -20, unit: "lb", reps: 6, side: "left", group: "A" } }, at(4)));
    expect(s.sets[0]).toMatchObject({ load: 60, unit: "kg", reps: 8, rpe: 8.5, side: null, group: null });
    expect(s.sets[1]).toMatchObject({ load: -20, unit: "lb", bodyweight: true, side: "left", group: "A" });
  });

  it("refuses a load with no unit, assistance on a loaded set, sets on a run and distance on a lift", () => {
    const add = (fields: object) => op({ type: "set_add", setId: randomUUID(), exercise: "Row", fields }, at(2));
    expect(code(begin(), add({ load: 40 }))).toBe("invalid");
    expect(code(begin(), add({ load: -10, unit: "kg" }))).toBe("invalid");
    expect(code(begin("run"), add({}))).toBe("invalid");
    expect(code(begin(), op({ type: "finish", baseRev: 1, details: { distanceM: 5000 } }, at(30)))).toBe("invalid");
  });

  it("two devices on one set: the older copy is stale, also a completion that agrees with the first", () => {
    const phone = op({ type: "set_complete", setId, baseRev: 1, actual: { reps: 8 } }, at(3));
    const s = run(planned(), phone);
    expect(code(s, op({ type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }, at(3)))).toBe("stale");
    for (const actual of [{ reps: 6 }, { reps: 8 }, undefined]) {
      expect(code(s, op({ type: "set_complete", setId, baseRev: 1, actual }, at(3)))).toBe("stale");
    }
    expect(run(s, phone, at(4))).toBe(s);
    // The same copy tapped twice is one completion.
    expect(run(s, op({ type: "set_complete", setId, baseRev: 2 }, at(4))).sets).toEqual(s.sets);
  });

  it("set numbers survive a removal and count per exercise and side", () => {
    let s = begin();
    const ids = Array.from({ length: 4 }, () => randomUUID());
    const add = (i: number, exercise: string, side: "left" | "right" | null = null) =>
      run(s, op({ type: "set_add", setId: ids[i], exercise, fields: { side } }, at(i + 1)));
    s = add(0, "Squat"); s = add(1, " squat "); s = add(2, "Split squat", "left"); s = add(3, "Split squat", "right");
    expect(ids.map((i) => setNumber(s, i))).toEqual([1, 2, 1, 1]);
    s = run(s, op({ type: "set_remove", setId: ids[0], baseRev: 1 }, at(6)));
    expect(ids.map((i) => setNumber(s, i))).toEqual([null, 1, 1, 1]);
    expect(s.sets[0].removedAt).toBe(at(6).toISOString());
  });

  it("the rest timer is an end time: the time left is right after any gap and on any device", () => {
    let s = run(planned(), op({ type: "set_complete", setId, baseRev: 1, restSeconds: 120 }, at(3)));
    expect(s.rest).toEqual({ endsAt: at(5).toISOString(), seconds: 120, setId });
    const reloaded = trainingSessionSchema.parse(JSON.parse(JSON.stringify(s)));
    expect(restRemainingMs(reloaded, at(4))).toBe(MIN);
    expect(restRemainingMs(reloaded, at(60))).toBe(0);
    s = run(s, op({ type: "finish" }, at(61)));
    expect(s.rest).toBeNull();
  });

  it("prior performance is what was done: no suggestion, no unfinished or removed set", () => {
    const extra = randomUUID();
    let s = run(planned(), op({ type: "set_complete", setId, baseRev: 1,
      actual: { load: 60, unit: "kg", reps: 7 } }, at(3)));
    s = run(s, op({ type: "set_add", setId: extra, exercise: "Bench press" }, at(4)));
    expect(priorFrom(s, "BENCH  press")).toEqual({ sessionId: s.id, startedAt: s.startedAt,
      sets: [{ load: 60, unit: "kg", reps: 7, rpe: null, side: null, bodyweight: false }] });
    expect(priorFrom(s, "Squat")).toBeNull();
  });
});

describe("corrections and history", () => {
  it("a set corrected after finishing keeps the replaced values in the history", () => {
    const setId = randomUUID();
    let s = run(begin(), op({ type: "set_add", setId, exercise: "Deadlift", fields: { load: 100, unit: "kg", reps: 5 } }, at(1)));
    s = run(s, op({ type: "finish" }, at(30)));
    const landed = landedWorkout(s);
    s = run(s, op({ type: "set_update", setId, baseRev: 1, patch: { reps: 4 } }, at(60)));
    expect(s.sets[0]).toMatchObject({ reps: 4, load: 100, rev: 2 });
    expect(s.history.at(-1)).toMatchObject({ before: { reps: 5 }, receivedAt: at(60).toISOString() });
    expect(landedWorkout(s)).toEqual(landed);
  });

  it("corrected times are checked strictly; an older copy of the details is stale", () => {
    const s = run(begin(), op({ type: "finish" }, at(30)));
    const fix = (patch: object, baseRev = 1) => op({ type: "details", baseRev, patch }, at(60));
    expect(run(s, fix({ endedAt: at(40).toISOString() })).endedAt).toBe(at(40).toISOString());
    expect(code(s, fix({ endedAt: at(-1).toISOString() }))).toBe("invalid");
    expect(code(s, fix({ endedAt: at(90).toISOString() }))).toBe("invalid");
    expect(code(s, fix({ rpe: 5 }, 2))).toBe("stale");
    expect(code(begin(), fix({ endedAt: at(40).toISOString() }))).toBe("invalid");
  });
});

describe("what can be stored", () => {
  const started = (startedAt: string) => trainingStartSchema.safeParse({ id: randomUUID(), kind: "lift", origin: "web",
    tz: ZONE, startedAt }).success;
  it.each(["0000-01-01T00:00:00Z", "0000-12-31T23:59:59.999Z", "0001-01-01T00:00:00+01:00", "9999-12-31T23:30:00-01:00"])(
    "refuses %s: Postgres or a four-digit year cannot hold it in UTC", (time) => { expect(started(time)).toBe(false); });
  it.each(["0001-01-01T00:00:00Z", "9999-12-31T23:59:59Z"])("takes %s", (time) => { expect(started(time)).toBe(true); });

  it.each([["a NUL", "Leg\0s"], ["half of a surrogate pair", "Leg\ud83d"]])("refuses %s in every text", (_name, bad) => {
    const base = { opId: randomUUID(), at: at(1).toISOString() };
    const bodies = [{ type: "details", baseRev: 1, patch: { title: bad } }, { type: "details", baseRev: 1, patch: { notes: bad } },
      { type: "set_add", setId: randomUUID(), exercise: bad }, { type: "pause", device: bad },
      { type: "set_add", setId: randomUUID(), exercise: "Row", fields: { group: bad } }];
    expect(bodies.map((b) => trainingOpSchema.safeParse({ ...base, ...b }).success)).toEqual(bodies.map(() => false));
    expect(trainingOpSchema.safeParse({ ...base, type: "details", baseRev: 1, patch: { title: "Legs 🏋️" } }).success).toBe(true);
  });

  it("refuses a stored time zone that does not exist", () => {
    expect(trainingSessionSchema.safeParse({ ...begin(), tz: "Mars/Olympus" }).success).toBe(false);
  });
});

describe("the workout a finished session lands", () => {
  it("a run keeps its distance, and everything the person did not say stays null", () => {
    const s = run(begin("run"), op({ type: "finish", baseRev: 1, details: { distanceM: 5000 } }, at(28)));
    expect(landedWorkout(s)).toEqual({ modality: "endurance", title: null, start_time: at(0).toISOString(),
      end_time: at(28).toISOString(), tz: ZONE, active_kcal: null, distance_m: 5000, rpe: null, notes: null });
    expect(landedWorkout(run(begin("run"), op({ type: "finish" }, at(28)))).distance_m).toBeNull();
  });

  it("paused time adds no minutes to the window the energy rule prices", () => {
    let s = run(begin(), op({ type: "pause" }, at(20)));
    s = run(run(s, op({ type: "resume" }, at(140))), op({ type: "finish" }, at(170)));
    expect(landedWorkout(s)).toMatchObject({ start_time: at(0).toISOString(), end_time: at(50).toISOString() });
    expect(s.endedAt).toBe(at(170).toISOString());
  });

  it.each([
    ["across local midnight", "2027-03-11T04:30:00.000Z", "2027-03-10"],
    ["across the 2027-03-14 change to summer time", "2027-03-14T06:30:00.000Z", "2027-03-14"],
    ["across the 2027-11-07 change to winter time", "2027-11-07T05:30:00.000Z", "2027-11-07"],
  ])("%s: 60 real minutes stay 60, on the local day it began", (_name, start, date) => {
    const t = Date.parse(start);
    let s = begin("lift", at(0, t));
    s = run(s, op({ type: "pause" }, at(20, t)));
    s = run(s, op({ type: "resume" }, at(50, t)));
    s = run(s, op({ type: "finish" }, at(90, t)));
    const w = landedWorkout(s);
    expect((Date.parse(w.end_time) - Date.parse(w.start_time)) / MIN).toBe(60);
    expect(localDateOf(w.start_time, w.tz)).toBe(date);
  });
});
