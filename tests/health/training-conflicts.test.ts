/**
 * JADOS 05a: two devices that disagree, unreadable/refused sessions, and unsendable stored entries.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { listWorkouts, updateWorkout } from "@/lib/server/workouts";
import { getMeta, putMeta } from "@/lib/sync/idb";
import {
  discardUnreadableSession, dismissTrainingConflict, dismissTrainingSession, openLiveTrainingSession,
  openTrainingSession, TRAINING_SESSIONS_KEY,
} from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op } from "@/tests/fixtures/jados-health/training";
import { begin, db, h, held, net, opts, pickUp, record, setUpDevices, sync } from "@/tests/fixtures/jados-health/training-devices";
import { quietErrors } from "./_training_db_harness";
import {
  conflictPairs, dismissAllConflicts, editedElsewhere, expectNoMoreRequests, expectTop,
  openOn, sendSync, spoilLive, step, syncOn, twoDeviceRace,
} from "./_training_devices_harness";
import { occupyWorkout } from "./_training_fixtures";

setUpDevices();
type Stored = { id: string; queue: unknown[]; conflicts: unknown[]; base: unknown; refresh: boolean };
const stored = () => getMeta(h, TRAINING_SESSIONS_KEY) as Promise<Stored[]>;
const store = (entries: unknown[]) => putMeta(h, TRAINING_SESSIONS_KEY, entries);
const gone = async () => { db.tables.training_sessions = []; };
async function expectOver(id: string, conflicts: string[][]) {
  await sync();
  const [entry] = await held();
  expect([entry.sync, entry.blocked, conflictPairs(entry)]).toEqual(["conflict", "session_not_found", conflicts]);
  await expectNoMoreRequests();
  await dismissTrainingSession(h, id); expect(await held()).toEqual([]);
  const next = await begin(); await sync();
  expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[next.session.id, "synced"]]);
}
describe("two devices", () => {
  it("a start while another device is live is kept, blocked, and goes through once that ends", async () => {
    const { session: first } = await begin(); await sync(); await pickUp("tablet");
    const { session: second } = await begin(); await sync();
    expect([(await held())[0], db.sessions(USER_ID).length, (await openLiveTrainingSession(h, opts())).live?.session.id])
      .toEqual([expect.objectContaining({ sync: "conflict", blocked: "active_session" }), 1, first.id]);
    await sendSync(first.id, [{ type: "discard" }]); await sync();
    expect((await held()).find((e) => e.session.id === second.id))
      .toMatchObject({ sync: "synced", blocked: null, session: { status: "active" } });
    expect(db.sessions(USER_ID).map((r) => r.status).sort()).toEqual(["active", "discarded"]);
  });
  it("offline set edit conflicts while new set adds go through", async () => {
    const [shared, own] = [randomUUID(), randomUUID()];
    const { session, entry } = await twoDeviceRace({
      setup: (id) => step(id, [{ type: "set_add", setId: shared, exercise: "Squat" }]),
      tablet: (id) => step(id, [{ type: "set_update", setId: shared, baseRev: 1, patch: { reps: 6 } },
        { type: "set_update", setId: shared, baseRev: 2, patch: { rpe: 9 } }, { type: "set_add", setId: own, exercise: "Row" }]),
      phone: (id) => step(id, [{ type: "set_update", setId: shared, baseRev: 1, patch: { reps: 5 } }]),
    });
    expect([entry.sync, entry.conflicts.map((c) => c.code), entry.session.sets.map((s) => [s.exercise, s.reps, s.rpe])])
      .toEqual(["conflict", ["stale", "stale"], [["Squat", 5, null], ["Row", null, null]]]);
    await dismissAllConflicts(session.id);
  });
  it("details with a late finish conflict once; finish still lands", async () => {
    const { session, entry } = await twoDeviceRace({
      loseFirstTabletSync: true,
      tablet: (id) => step(id, [49, { type: "finish", baseRev: 1, details: { rpe: 7 } },
        { type: "details", baseRev: 2, patch: { title: "Legs" } }]),
      phone: (id) => step(id, [50, { type: "details", baseRev: 1, patch: { rpe: 9 } }]),
    });
    expect([entry.session, conflictPairs(entry), db.workouts(USER_ID).map((w) => w.rpe)]).toEqual([
      expect.objectContaining({ status: "finished", details: expect.objectContaining({ rpe: 9, title: null }) }),
      [["finish", "stale"], ["details", "stale"]], [9]]);
    await dismissAllConflicts(session.id);
  });
  it("a finish whose details sit on a refused edit ends without them", async () => {
    const { session, entry } = await twoDeviceRace({
      tablet: (id) => step(id, [48, { type: "details", baseRev: 1, patch: { rpe: 6 } },
        49, { type: "finish", baseRev: 2, details: { rpe: 7 } }]),
      phone: (id) => step(id, [50, { type: "details", baseRev: 1, patch: { rpe: 9 } }]),
    });
    expect([entry.session, conflictPairs(entry), entry.conflicts[1].op,
      db.sessions(USER_ID)[0].rpe, db.workouts(USER_ID).map((w) => w.rpe)]).toEqual([
      expect.objectContaining({ status: "finished", endedAt: at(49).toISOString(), details: expect.objectContaining({ rpe: 9 }) }),
      [["details", "stale"], ["finish", "stale"]], expect.objectContaining({ details: { rpe: 7 } }), 9, [9]]);
    await dismissAllConflicts(session.id);
  });
  it.each([
    ["different effort", { rpe: 7 }, { rpe: 9 }, { rpe: 9, title: null }],
    ["same title, one effort", { title: "Legs" }, { title: "Legs", rpe: 9 }, { title: "Legs", rpe: 9 }],
  ])("a refused finish (%s) takes queued details with it", async (_l, tabDet, phoneDet, expected) => {
    const { entry } = await twoDeviceRace({
      tablet: (id) => step(id, [40, { type: "finish", baseRev: 1, details: tabDet },
        { type: "details", baseRev: 2, patch: expected.title ? { rpe: 7 } : { title: "Legs" } }]),
      phone: (id) => step(id, [{ type: "finish", baseRev: 1, details: phoneDet }]),
    });
    expect([conflictPairs(entry), entry.session.details, db.workouts(USER_ID)]).toEqual([
      [["finish", "already_finished"], ["details", "already_finished"]],
      expect.objectContaining(expected), [expect.objectContaining(expected)]]);
  });
  it("a set completed on both keeps the first value and reports queued edits", async () => {
    const setId = randomUUID();
    const { entry } = await twoDeviceRace({
      setup: (id) => step(id, [{ type: "set_add", setId, exercise: "Squat" }]),
      tablet: (id) => step(id, [{ type: "set_complete", setId, baseRev: 1 },
        { type: "set_update", setId, baseRev: 2, patch: { reps: 7 } }]),
      phone: (id) => step(id, [{ type: "set_complete", setId, baseRev: 1, actual: { reps: 9 } }]),
    });
    expect([entry.session.sets[0], (db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps, conflictPairs(entry)])
      .toEqual([expect.objectContaining({ reps: 9, done: true }), 9, [["set_complete", "stale"], ["set_update", "stale"]]]);
  });
  it("an invalid workout end stops retrying", async () => {
    const { session } = await begin();
    await sendSync(session.id, [60, { type: "finish" }]);
    const [w] = await listWorkouts(db.client(USER_ID), USER_ID, "2027-03-10", "2027-03-10");
    await updateWorkout(db.client(USER_ID), USER_ID, w.id, { rev: w.rev, start: at(50).toISOString() });
    await sendSync(session.id, [{ type: "details", baseRev: 1, patch: { endedAt: at(40).toISOString() } }]);
    const [entry] = await held();
    expect([conflictPairs(entry), entry.session.endedAt]).toEqual([[["details", "workout_window"]], at(60).toISOString()]);
    await expectNoMoreRequests();
  });
  it("a start finished offline with replaced details reports them as conflicts", async () => {
    const { session } = await begin(); net.signal = "lost"; await sync(); net.signal = "online";
    await openOn("tablet"); await sendSync(session.id, [{ type: "details", baseRev: 1, patch: { rpe: 9 } }]);
    await pickUp("phone"); await sendSync(session.id, [30, { type: "finish", baseRev: 1, details: { rpe: 7 } }]);
    const [entry] = await held();
    expect([net.requests.at(-1), conflictPairs(entry), entry.session]).toEqual([
      "POST /api/training/sessions", [["finish", "stale"]],
      expect.objectContaining({ status: "finished", details: expect.objectContaining({ rpe: 9 }) })]);
  });
  it("handles unreadable live session (hold/discard)", async () => {
    quietErrors(); const [{ session }, setId] = [await begin(), randomUUID()]; await sync(); spoilLive();
    expect([(await openLiveTrainingSession(h, opts())).unreadable, (await held()).map((e) => e.session.id)])
      .toEqual([session.id, [session.id]]);
    await sendSync(session.id, [{ type: "set_add", setId, exercise: "Squat" }]); await sync();
    await expectTop({ sync: "conflict", blocked: "unreadable", conflicts: [], session: { status: "active", sets: [{ id: setId }] } });
    expect(await openLiveTrainingSession(h, opts())).toMatchObject({ live: null, unreadable: session.id });
    await sendSync(session.id, [{ type: "discard" }]);
    await expectTop({ sync: "synced", blocked: null, session: { status: "discarded" } });
    const next = await begin(); await sync();
    expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[next.session.id, "synced"]]);
  });
  it("a prior refusal does not block discarding an unreadable session", async () => {
    quietErrors(); const { session } = await begin(); await sync();
    await openOn("tablet"); await sendSync(session.id, [{ type: "details", baseRev: 1, patch: { rpe: 9 } }]);
    await pickUp("phone"); await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 7 } });
    net.inTransit = async () => spoilLive(); await sync();
    await expectTop({ blocked: "unreadable", conflicts: [{ code: "stale" }] });
    await sendSync(session.id, [{ type: "discard" }]); await expectTop({ blocked: null, session: { status: "discarded" } });
  });
  it("another device discards an unreadable session to unblock its waiting start", async () => {
    quietErrors(); const { session: lost } = await begin(); await sync(); spoilLive();
    await pickUp("tablet"); const { session } = await begin(); await sync();
    expect((await held())[0].blocked).toBe("active_session");
    const { unreadable } = await openLiveTrainingSession(h, opts()); expect(unreadable).toBe(lost.id);
    await discardUnreadableSession(h, unreadable!, opts()); await sync();
    expect([(await held()).map((e) => [e.session.id, e.sync]), db.sessions(USER_ID).map((r) => r.status)])
      .toEqual([[[session.id, "synced"]], ["discarded", "active"]]);
  });
  it("handles unreadable ended dismissal and remotely finished live session", async () => {
    quietErrors(); const { session } = await begin(); await sync(); await step(session.id, [20, { type: "pause" }]);
    await openOn("tablet"); await sendSync(session.id, [40, { type: "finish" }]); spoilLive(); await syncOn("phone");
    await expectTop({ sync: "conflict", blocked: "unreadable_ended", conflicts: [{ op: { type: "pause" }, code: "unreadable_ended" }] });
    await expectNoMoreRequests(); await dismissTrainingSession(h, session.id); await dismissTrainingSession(h, session.id);
    expect(await held()).toEqual([]); const next = await begin(); await sync();
    expect(db.sessions(USER_ID).map((r) => r.status)).toEqual(["finished", "active"]);
    await expect(dismissTrainingSession(h, next.session.id)).rejects.toMatchObject({ code: "not_dismissible" });
    await openOn("tablet"); await sendSync(next.session.id, [60, { type: "finish" }]); await pickUp("phone");
    const { live, recent } = await openLiveTrainingSession(h, opts());
    expect([live, recent.map((r) => r.id), await held()]).toEqual([null, [next.session.id, session.id], []]);
    expect((await openTrainingSession(h, next.session.id, opts())).session.status).toBe("finished");
  });
  it("a start whose answer was lost, ended elsewhere meanwhile, never wedges this device", async () => {
    const { session } = await begin(); net.signal = "lost"; await sync(); net.signal = "online";
    await openOn("tablet"); await sendSync(session.id, [{ type: "discard" }]);
    await pickUp("phone"); await sendSync(session.id, [{ type: "pause" }]); const [entry] = await held();
    expect([entry, conflictPairs(entry), (await begin()).session.status]).toEqual([
      expect.objectContaining({ blocked: null, sync: "conflict", session: expect.objectContaining({ status: "discarded" }) }),
      [["pause", "session_closed"]], "active"]);
  });
});
describe("unsendable stored training entries", () => {
  it("leaves a fresh edit alone when another tab has dealt with the refused one", async () => {
    const { id, setId } = await editedElsewhere();
    await record(id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } });
    const fresh = op({ type: "set_update", setId, baseRev: 2, patch: { reps: 8 } }, at(1));
    const newest = (await pickUp("tablet"), (await stored())[0].base); await pickUp("phone");
    net.inTransit = async () => {
      const [e] = await stored();
      await store([{ ...e, base: newest, queue: [fresh], conflicts: [{ op: e.queue[0], code: "stale" }], refresh: false }]);
    };
    await sync(); const [entry] = await held();
    expect([conflictPairs(entry), (db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps, entry.session.sets[0]])
      .toEqual([[["set_update", "stale"]], 8, expect.objectContaining({ reps: 8, rev: 3 })]);
  });
  it.each(["pause", "discard"] as const)("detects deleted session from queued %s", async (type) => {
    const { session: { id } } = await begin(); await sync(); await gone(); await step(id, [{ type: "rest_clear" }, { type }]);
    await expectOver(id, [["rest_clear", "session_not_found"], [type, "session_not_found"]]);
  });
  it("detects deleted session on re-read after a refusal", async () => {
    const { id, setId } = await editedElsewhere();
    await record(id, { type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }); net.inTransit = gone;
    await expectOver(id, [["set_update", "stale"]]);
  });
  it("keeps the rest of the session going when only a set is missing", async () => {
    const { id, setId } = await editedElsewhere();
    await step(id, [{ type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }, { type: "pause" }]);
    (db.sessions(USER_ID)[0].sets as unknown[]).length = 0; await sync();
    await expectTop({ blocked: null, conflicts: [{ code: "not_found" }], session: { status: "paused" } });
  });
  it("workout_taken: offline finish is dismissible; synced session discards cleanly", async () => {
    const { session: { id } } = await begin(); await step(id, [60, { type: "finish" }]); occupyWorkout(db, id); await sync();
    await expectTop({ blocked: "workout_taken", conflicts: [{ op: { type: "finish" }, code: "workout_taken" }] });
    await expectNoMoreRequests(); await dismissTrainingSession(h, id); expect(await held()).toEqual([]);
  });
  it("workout_taken on server refuses only the finish and allows discard", async () => {
    const { session: { id } } = await begin(); await sync(); occupyWorkout(db, id); await sendSync(id, [60, { type: "finish" }]);
    await expectTop({ blocked: null, session: { status: "active" }, conflicts: [{ code: "workout_taken" }] });
    await sendSync(id, [{ type: "discard" }]); expect(db.sessions(USER_ID)[0].status).toBe("discarded");
  });
  it("isolates malformed legacy entries without stopping valid entries or new starts", async () => {
    const { session: { id } } = await begin(); const [valid] = await stored();
    await store([null, valid, { ...valid, id: "not-an-id", base: 7 }]);
    const ids = (await held()).map((e) => e.session.id); await sync(); const entries = await held();
    expect([entries.map((e) => e.session.id), entries.map((e) => [e.sync, e.blocked]), db.sessions(USER_ID).map((r) => r.id)])
      .toEqual([ids, [["conflict", "malformed"], ["synced", null], ["conflict", "malformed"]], [id]]);
    expect(entries[0].conflicts).toMatchObject([{ code: "malformed", op: { type: "unreadable", stored: null } }]);
    await sendSync(id, [{ type: "discard" }]);
    for (const e of [entries[0], entries[2]]) await dismissTrainingSession(h, e.session.id);
    expect((await held()).map((e) => e.session.id)).toEqual([id]); await store([null]);
    expect((await begin()).session.status).toBe("active");
  });
  it("surfaces legacy queued link_import as a dismissible conflict while other ops sync", async () => {
    const { session: { id } } = await begin(); await sync(); await record(id, { type: "pause" }); const [entry] = await stored();
    const link = { opId: randomUUID(), at: at(0).toISOString(), type: "link_import",
      import: { vendorWorkoutId: "FIXTURE-WK-05A", start: at(0).toISOString(), end: at(60).toISOString() } };
    await store([{ ...entry, base: { ...entry.base as object, imports: [] }, queue: [link, ...entry.queue] }]); await sync();
    await expectTop({ sync: "conflict", blocked: null, session: { status: "paused" },
      conflicts: [{ code: "unsupported", op: { opId: link.opId, stored: link } }] });
    await dismissTrainingConflict(h, id, link.opId); expect((await held())[0].sync).toBe("synced");
  });
});
