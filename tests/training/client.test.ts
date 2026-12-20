/** JADOS 05a: single-write training actions, recorded vs server state, and unreadable session discard. */
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as idb from "@/lib/sync/idb";
import { discardUnreadableSession, openLiveTrainingSession, recordTrainingOps, startTrainingSession }
  from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, ZONE } from "@/tests/fixtures/jados-health/training";
import { begin, clock, db, h, held, net, opts, record, setUpDevices, sync }
  from "@/tests/fixtures/jados-health/training-devices";

const writes = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const real = await orig<typeof import("@/lib/sync/idb")>();
  return { ...real, putMeta: ((...args: Parameters<typeof real.putMeta>) => { writes.count += 1; return real.putMeta(...args); }) as typeof real.putMeta };
});
setUpDevices();
afterEach(() => { writes.count = 0; });

const squat = (setId: string) => [
  { type: "set_add" as const, setId, exercise: "Squat", fields: { load: 60, unit: "lb" as const, reps: 5 } },
  { type: "set_complete" as const, setId, baseRev: 1, restSeconds: 90 },
];

describe("one action is one write", () => {
  it("writes once for a completed set + rest or a finished run", async () => {
    const { session } = await begin();
    writes.count = 0;
    await recordTrainingOps(h, session.id, () => squat(randomUUID()), opts());
    expect(writes.count).toBe(1);
    expect((await held())[0].session).toMatchObject({ sets: [{ done: true, reps: 5 }], rest: { seconds: 90 } });
    // Run starting cleanly after discarding active lift? Original runs in separate test so reset happens via setUpDevices!
  });

  it("writes once for a run that is already over", async () => {
    clock(60);
    const run = await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, opts(),
      (s) => [{ type: "finish", at: at(30).toISOString(), baseRev: s.detailsRev, details: { distanceM: 5000 } }]);
    expect(writes.count).toBe(1);
    expect(run.session).toMatchObject({ status: "finished", endedAt: at(30).toISOString(), details: { distanceM: 5000 } });
  });

  it("writes nothing when part of an action fails or a run cannot finish", async () => {
    const { session } = await begin();
    const before = await idb.getMeta(h, "training_sessions");
    const [first] = squat(randomUUID());
    await expect(recordTrainingOps(h, session.id, () => [first, { type: "set_complete", setId: randomUUID(), baseRev: 1 }], opts()))
      .rejects.toMatchObject({ code: "not_found" });
    expect(await idb.getMeta(h, "training_sessions")).toEqual(before);
    await expect(startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, opts(),
      () => [{ type: "finish", at: at(0).toISOString() }])).rejects.toMatchObject({ code: "active_session" });
  });

  it("does not start a run that cannot be finished", async () => {
    await expect(startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts(),
      () => [{ type: "finish" }])).rejects.toMatchObject({ code: "no_active_time" });
    expect(await held()).toEqual([]);
  });
});

describe("recorded vs server state and unreadable sessions", () => {
  it("retains refused offline edits in recorded after session_not_found", async () => {
    const { session } = await begin();
    await sync();
    net.signal = "offline";
    await recordTrainingOps(h, session.id, () => squat(randomUUID()), opts());
    const [before] = await held();
    expect(before.recorded).toEqual(before.session);
    db.tables.training_sessions = [];
    net.signal = "online";
    await sync();
    expect((await held())[0]).toMatchObject({ blocked: "session_not_found", session: { sets: [] },
      recorded: { sets: [{ exercise: "Squat", load: 60, unit: "lb", reps: 5, done: true }] } });
  });

  it("marks an unreadable session as conflict and frees it once discarded on server", async () => {
    const { session } = await begin();
    await sync();
    db.sessions(USER_ID)[0].sets = [{ from: "another version" }];
    expect(await openLiveTrainingSession(h, opts())).toMatchObject({ live: null, unreadable: session.id });
    expect((await held())[0]).toMatchObject({ blocked: "unreadable", sync: "conflict" });
    clock(20);
    await record(session.id, { type: "finish" });
    await sync();
    await discardUnreadableSession(h, session.id, opts());
    expect(await held()).toEqual([]);
    expect(db.sessions(USER_ID)[0].status).toBe("discarded");
  });
});
