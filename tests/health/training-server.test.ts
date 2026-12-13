/**
 * JADOS 05a: the training session store (lib/server/training-sessions.ts). What a finished session does
 * to its workout is in training-landing.test.ts, what an import does in training-imports.test.ts.
 * Synthetic data only; `TrainingDb` stands in for Postgres.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySessionOps, createSession, getSession, listSessions, priorPerformance,
} from "@/lib/server/training-sessions";
import type { TrainingOp } from "@/lib/training/schema";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, OTHER_USER, refusal, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

let db: TrainingDb;
beforeEach(() => { db = new TrainingDb(); });

const mine = () => db.client(USER_ID);
const send = (id: string, ops: TrainingOp[], now: Date) => applySessionOps(mine(), USER_ID, id, ops, now);
/** A 60-minute lift, finished and landed. */
async function finishedLift(): Promise<string> {
  const s = start();
  await createSession(mine(), USER_ID, s, [op({ type: "finish" }, at(60))], at(60));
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
    expect(await refusal(getSession(other, OTHER_USER, id))).toEqual([404, "session_not_found"]);
    expect(await refusal(applySessionOps(other, OTHER_USER, id, [op({ type: "pause" }, at(61))], at(61))))
      .toEqual([404, "session_not_found"]);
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

describe("what a stored row may hold", () => {
  it("only a discard of an unreadable session runs: what is sent after it is not reported as applied", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = start();
    await createSession(mine(), USER_ID, s, [], at(0));
    db.sessions(USER_ID)[0].sets = [{ from: "another version" }];
    const ops = [op({ type: "discard" }, at(5)), op({ type: "set_add", setId: randomUUID(), exercise: "Squat" }, at(6)),
      op({ type: "finish" }, at(7))];
    expect(await send(s.id, ops, at(8))).toMatchObject({ applied: 1, session: { status: "discarded", sets: [] } });
    expect(await refusal(send(s.id, ops.slice(1), at(8)))).toEqual([409, "unreadable_ended"]);
    expect(db.workouts(USER_ID)).toEqual([]);
  });

  it("a time zone that does not exist is unreadable: named, left out of the recent ones, and discarded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const done = await finishedLift();
    const s = start({ startedAt: at(70).toISOString() });
    await createSession(mine(), USER_ID, s, [], at(70));
    for (const row of db.sessions(USER_ID)) row.tz = "Mars/Olympus";
    expect(await refusal(getSession(mine(), USER_ID, done))).toEqual([409, "unreadable_ended"]);
    expect(await listSessions(mine(), USER_ID)).toEqual({ active: null, unreadable: s.id, recent: [] });
    const { session } = await send(s.id, [op({ type: "discard" }, at(80))], at(80));
    expect([session.status, session.tz]).toEqual(["discarded", "UTC"]);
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
