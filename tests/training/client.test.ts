/**
 * JADOS 05a: what one action leaves on the phone, and what a session that takes nothing more still
 * holds. One phone, the real storage and the real routes. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as idb from "@/lib/sync/idb";
import {
  discardUnreadableSession, openLiveTrainingSession, recordTrainingOps, startTrainingSession,
} from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, ZONE } from "@/tests/fixtures/jados-health/training";
import { begin, clock, db, h, held, net, opts, record, setUpDevices, sync } from "@/tests/fixtures/jados-health/training-devices";

const writes = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/sync/idb", async (original) => {
  const real = await original<typeof import("@/lib/sync/idb")>();
  const putMeta: typeof real.putMeta = (...args) => { writes.count += 1; return real.putMeta(...args); };
  return { ...real, putMeta };
});
setUpDevices();
afterEach(() => { writes.count = 0; });

const squat = (setId: string) => [
  { type: "set_add" as const, setId, exercise: "Squat", fields: { load: 60, unit: "lb" as const, reps: 5 } },
  { type: "set_complete" as const, setId, baseRev: 1, restSeconds: 90 },
];

describe("one action is one write", () => {
  it("a completed set with its rest", async () => {
    const { session } = await begin();
    writes.count = 0;
    await recordTrainingOps(h, session.id, () => squat(randomUUID()), opts());
    expect(writes.count).toBe(1);
    expect((await held())[0].session).toMatchObject({ sets: [{ done: true, reps: 5 }], rest: { seconds: 90 } });
  });

  it("a run that is over", async () => {
    clock(60);
    const run = await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, opts(),
      (s) => [{ type: "finish", at: at(30).toISOString(), baseRev: s.detailsRev, details: { distanceM: 5000 } }]);
    expect(writes.count).toBe(1);
    expect(run.session).toMatchObject({ status: "finished", endedAt: at(30).toISOString(), details: { distanceM: 5000 } });
  });

  it("is not made at all when one part of it is not possible", async () => {
    const { session } = await begin();
    const before = await idb.getMeta(h, "training_sessions");
    const [first] = squat(randomUUID());
    await expect(recordTrainingOps(h, session.id, () => [first,
      { type: "set_complete", setId: randomUUID(), baseRev: 1 }], opts())).rejects.toMatchObject({ code: "not_found" });
    expect(await idb.getMeta(h, "training_sessions")).toEqual(before);
    await expect(startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, opts(),
      () => [{ type: "finish", at: at(0).toISOString() }])).rejects.toMatchObject({ code: "active_session" });
  });

  it("a run that can't be finished is not started either", async () => {
    await expect(startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts(),
      () => [{ type: "finish" }])).rejects.toMatchObject({ code: "no_active_time" });
    expect(await held()).toEqual([]);
  });
});

describe("what was recorded here", () => {
  it("is the session itself, until nothing more goes through: then the refused changes are in it", async () => {
    const { session } = await begin();
    await sync();
    net.signal = "offline";
    await recordTrainingOps(h, session.id, () => squat(randomUUID()), opts());
    const [before] = await held();
    expect(before.recorded).toEqual(before.session);

    db.tables.training_sessions = [];
    net.signal = "online";
    await sync();
    const [after] = await held();
    expect(after).toMatchObject({ blocked: "session_not_found", session: { sets: [] },
      recorded: { sets: [{ exercise: "Squat", load: 60, unit: "lb", reps: 5, done: true }] } });
  });
});

describe("a held session the server can't read any more", () => {
  it("is marked by the server's own answer, with nothing to send, and is freed by the discard made there", async () => {
    const { session } = await begin();
    await sync();
    db.sessions(USER_ID)[0].sets = [{ from: "another version" }];
    const { live, unreadable } = await openLiveTrainingSession(h, opts());
    expect({ live, unreadable }).toEqual({ live: null, unreadable: session.id });
    expect((await held())[0]).toMatchObject({ blocked: "unreadable", sync: "conflict" });

    clock(20);
    await record(session.id, { type: "finish" }); // finished here, which the account can't take
    await sync();
    await discardUnreadableSession(h, session.id, opts());
    expect(await held()).toEqual([]);
    expect(db.sessions(USER_ID)[0].status).toBe("discarded");
  });
});
