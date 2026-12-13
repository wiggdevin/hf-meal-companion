/**
 * JADOS 05a: what is stored on the phone and can no longer be sent: the session is gone from the
 * server, another tab was faster, or an older version of the app wrote it. One such entry never stops
 * the others, and it goes away only when the person dismisses it. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getMeta, putMeta } from "@/lib/sync/idb";
import {
  dismissTrainingConflict, dismissTrainingSession, openLiveTrainingSession, TRAINING_SESSIONS_KEY,
} from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op } from "@/tests/fixtures/jados-health/training";
import {
  begin, clock, db, h, held, net, opts, pickUp, record, setUpDevices, sync,
} from "@/tests/fixtures/jados-health/training-devices";

setUpDevices();

type Stored = { id: string; queue: unknown[]; conflicts: unknown[]; base: unknown; refresh: boolean };
const stored = () => getMeta(h, TRAINING_SESSIONS_KEY) as Promise<Stored[]>;
const store = (entries: unknown[]) => putMeta(h, TRAINING_SESSIONS_KEY, entries);
const gone = async () => { db.tables.training_sessions = []; };

/** Both devices hold the session with one set, and the tablet's edit of that set is on the server. */
async function editedElsewhere(): Promise<{ id: string; setId: string }> {
  const { session: { id } } = await begin();
  const setId = randomUUID();
  await record(id, { type: "set_add", setId, exercise: "Squat" });
  await sync();
  await pickUp("tablet");
  await openLiveTrainingSession(h, opts());
  await record(id, { type: "set_update", setId, baseRev: 1, patch: { reps: 5 } });
  await sync();
  await pickUp("phone");
  return { id, setId };
}

describe("a refusal that comes late", () => {
  it("leaves a fresh edit alone when another tab has dealt with the refused one", async () => {
    const { id, setId } = await editedElsewhere();
    await record(id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } });
    const fresh = op({ type: "set_update", setId, baseRev: 2, patch: { reps: 8 } }, at(1));
    const newest = (await pickUp("tablet"), (await stored())[0].base);
    await pickUp("phone");
    // While the refusal is on its way, the other tab takes it, reads the server's copy and edits again.
    net.inTransit = async () => {
      const [entry] = await stored();
      await store([{ ...entry, base: newest, queue: [fresh], conflicts: [{ op: entry.queue[0], code: "stale" }], refresh: false }]);
    };
    await sync();
    const [entry] = await held();
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["set_update", "stale"]]);
    expect(entry.session.sets[0]).toMatchObject({ reps: 8, rev: 3 });
    expect((db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps).toBe(8);
  });
});

describe("a session the server does not have any more", () => {
  /** It says so, keeps what was queued as conflicts, asks nothing more, and makes room once dismissed. */
  async function expectOver(id: string, conflicts: string[][]) {
    await sync();
    const [entry] = await held();
    expect(entry).toMatchObject({ sync: "conflict", blocked: "session_not_found" });
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual(conflicts);
    const sent = net.requests.length;
    await sync();
    expect(net.requests).toHaveLength(sent);
    await dismissTrainingSession(h, id);
    expect(await held()).toEqual([]);
    const next = await begin();
    await sync();
    expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[next.session.id, "synced"]]);
  }

  it.each(["pause", "discard"] as const)("learned from a queued %s", async (type) => {
    const { session: { id } } = await begin();
    await sync();
    await gone();
    await record(id, { type: "rest_clear" });
    await record(id, { type });
    await expectOver(id, [["rest_clear", "session_not_found"], [type, "session_not_found"]]);
  });

  it("learned when its copy is read again after a refusal", async () => {
    const { id, setId } = await editedElsewhere();
    await record(id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } });
    net.inTransit = gone;
    await expectOver(id, [["set_update", "stale"]]);
  });

  it("is not the same as a set it does not have: the rest of the session goes on", async () => {
    const { id, setId } = await editedElsewhere();
    await record(id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } });
    await record(id, { type: "pause" });
    (db.sessions(USER_ID)[0].sets as unknown[]).length = 0;
    await sync();
    expect((await held())[0]).toMatchObject({ blocked: null, conflicts: [{ code: "not_found" }], session: { status: "paused" } });
  });
});

describe("a session whose workout has no place to land", () => {
  const occupy = (id: string) => db.insert("health_workouts", USER_ID, { user_id: USER_ID, modality: "strength",
    start_time: at(-200).toISOString(), end_time: at(-100).toISOString(), tz: "UTC", request_id: `training:${id}` });

  it("started and finished before it was sent: over, and dismissible", async () => {
    const { session: { id } } = await begin();
    clock(60);
    await record(id, { type: "finish" });
    occupy(id);
    await sync();
    expect((await held())[0]).toMatchObject({ blocked: "workout_taken",
      conflicts: [{ op: { type: "finish" }, code: "workout_taken" }] });
    const sent = net.requests.length;
    await sync();
    expect(net.requests).toHaveLength(sent);
    await dismissTrainingSession(h, id);
    expect(await held()).toEqual([]);
  });

  it("already on the server: only the finish is refused, and the session can be discarded", async () => {
    const { session: { id } } = await begin();
    await sync();
    occupy(id);
    clock(60);
    await record(id, { type: "finish" });
    await sync();
    expect((await held())[0]).toMatchObject({ blocked: null, session: { status: "active" }, conflicts: [{ code: "workout_taken" }] });
    await record(id, { type: "discard" });
    await sync();
    expect(db.sessions(USER_ID)[0].status).toBe("discarded");
  });
});

describe("what an older version stored", () => {
  it("a malformed entry is a conflict of its own: the valid one goes up, and a new start is not stopped", async () => {
    const { session: { id } } = await begin();
    const [valid] = await stored();
    await store([null, valid, { ...valid, id: "not-an-id", base: 7 }]);
    const ids = (await held()).map((e) => e.session.id);
    await sync();
    const entries = await held();
    expect(entries.map((e) => e.session.id)).toEqual(ids);
    expect(entries.map((e) => [e.sync, e.blocked])).toEqual([["conflict", "malformed"], ["synced", null], ["conflict", "malformed"]]);
    expect(entries[0].conflicts).toMatchObject([{ code: "malformed", op: { type: "unreadable", stored: null } }]);
    expect(db.sessions(USER_ID).map((r) => r.id)).toEqual([id]);
    await record(id, { type: "discard" });
    await sync();
    for (const e of [entries[0], entries[2]]) await dismissTrainingSession(h, e.session.id);
    expect((await held()).map((e) => e.session.id)).toEqual([id]);
    await store([null]);
    expect((await begin()).session.status).toBe("active");
  });

  it("a queued link_import is a conflict to dismiss, and the other queued changes go up", async () => {
    const { session: { id } } = await begin();
    await sync();
    await record(id, { type: "pause" });
    const [entry] = await stored();
    const link = { opId: randomUUID(), at: at(0).toISOString(), type: "link_import",
      import: { vendorWorkoutId: "FIXTURE-WK-05A", start: at(0).toISOString(), end: at(60).toISOString() } };
    // The session as that version kept it, with the list this one has no more.
    await store([{ ...entry, base: { ...entry.base as object, imports: [] }, queue: [link, ...entry.queue] }]);
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "conflict", blocked: null, session: { status: "paused" },
      conflicts: [{ code: "unsupported", op: { opId: link.opId, stored: link } }] });
    expect(db.sessions(USER_ID)[0].status).toBe("paused");
    await dismissTrainingConflict(h, id, link.opId);
    expect((await held())[0].sync).toBe("synced");
  });
});
