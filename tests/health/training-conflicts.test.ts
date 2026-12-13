/**
 * JADOS 05a: two devices on one account that disagree, and sessions the server refuses or cannot read.
 * Nothing a person recorded is lost without a word: it is sent, or it is a conflict. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listWorkouts, updateWorkout } from "@/lib/server/workouts";
import {
  discardUnreadableSession, dismissTrainingConflict, dismissTrainingSession, openLiveTrainingSession, openTrainingSession,
} from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at } from "@/tests/fixtures/jados-health/training";
import {
  begin, clock, db, h, held, net, opts, pickUp, record, setUpDevices, sync,
} from "@/tests/fixtures/jados-health/training-devices";

setUpDevices();

describe("two devices", () => {
  it("a start while another device has a live session is kept, marked blocked, and goes through once that one ends", async () => {
    const { session: first } = await begin();
    await sync();
    await pickUp("tablet");
    const { session: second } = await begin();
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "conflict", blocked: "active_session" });
    expect(db.sessions(USER_ID)).toHaveLength(1);
    const { live } = await openLiveTrainingSession(h, opts());
    expect(live?.session.id).toBe(first.id);
    await record(first.id, { type: "discard" });
    await sync();
    await sync();
    const entry = (await held()).find((e) => e.session.id === second.id);
    expect(entry).toMatchObject({ sync: "synced", blocked: null, session: { status: "active" } });
    expect(db.sessions(USER_ID).map((r) => r.status).sort()).toEqual(["active", "discarded"]);
  });

  it("an offline edit of a set the other device changed first is kept as a conflict; its other edits go through", async () => {
    const { session } = await begin();
    const [shared, own] = [randomUUID(), randomUUID()];
    await record(session.id, { type: "set_add", setId: shared, exercise: "Squat" });
    await sync();

    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    net.signal = "offline";
    await record(session.id, { type: "set_update", setId: shared, baseRev: 1, patch: { reps: 6 } });
    await record(session.id, { type: "set_update", setId: shared, baseRev: 2, patch: { rpe: 9 } });
    await record(session.id, { type: "set_add", setId: own, exercise: "Row" });

    net.signal = "online";
    await pickUp("phone");
    await record(session.id, { type: "set_update", setId: shared, baseRev: 1, patch: { reps: 5 } });
    await sync();

    await pickUp("tablet");
    await sync();
    const [entry] = await held();
    expect(entry.sync).toBe("conflict");
    expect(entry.conflicts.map((c) => c.code)).toEqual(["stale", "stale"]);
    expect(entry.session.sets.map((s) => [s.exercise, s.reps, s.rpe])).toEqual([["Squat", 5, null], ["Row", null, null]]);
    for (const c of entry.conflicts) await dismissTrainingConflict(h, session.id, c.op.opId);
    expect((await held())[0].sync).toBe("synced");
  });

  it("details given with a late finish are kept as a conflict, once; the session is finished", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    net.signal = "offline";
    clock(49);
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 7 } });
    await record(session.id, { type: "details", baseRev: 2, patch: { title: "Legs" } });
    net.signal = "online";
    await pickUp("phone");
    clock(50);
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
    await sync();

    await pickUp("tablet");
    clock(55);
    net.signal = "lost";
    await sync();
    net.signal = "online";
    await sync();
    await sync();
    const [entry] = await held();
    expect(entry.session).toMatchObject({ status: "finished", details: { rpe: 9, title: null } });
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["finish", "stale"], ["details", "stale"]]);
    expect(db.workouts(USER_ID).map((w) => w.rpe)).toEqual([9]);
    for (const c of entry.conflicts) await dismissTrainingConflict(h, session.id, c.op.opId);
    expect((await held())[0].sync).toBe("synced");
  });

  it("a finish whose details were written on a refused edit ends the session without them", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    net.signal = "offline";
    clock(48);
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 6 } });
    clock(49);
    await record(session.id, { type: "finish", baseRev: 2, details: { rpe: 7 } });
    net.signal = "online";
    await pickUp("phone");
    clock(50);
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
    await sync();

    await pickUp("tablet");
    clock(55);
    await sync();
    const [entry] = await held();
    expect(entry.session).toMatchObject({ status: "finished", endedAt: at(49).toISOString(), details: { rpe: 9 } });
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["details", "stale"], ["finish", "stale"]]);
    expect(entry.conflicts[1].op).toMatchObject({ details: { rpe: 7 } });
    expect([db.sessions(USER_ID)[0].rpe, db.workouts(USER_ID).map((w) => w.rpe)]).toEqual([9, [9]]);
    for (const c of entry.conflicts) await dismissTrainingConflict(h, session.id, c.op.opId);
    expect((await held())[0].sync).toBe("synced");
  });

  it("a finish that is refused takes the details written on top of its own with it", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    net.signal = "offline";
    clock(40);
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 7 } });
    await record(session.id, { type: "details", baseRev: 2, patch: { title: "Legs" } });
    net.signal = "online";
    await pickUp("phone");
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 9 } });
    await sync();
    await pickUp("tablet");
    await sync();
    const [entry] = await held();
    expect(entry.conflicts.map((c) => [c.op.type, c.code]))
      .toEqual([["finish", "already_finished"], ["details", "already_finished"]]);
    expect(entry.session.details).toMatchObject({ rpe: 9, title: null });
    expect(db.workouts(USER_ID)).toMatchObject([{ rpe: 9, title: null }]);
  });

  it("a set completed on both: the figure that came first stands, and what the other device did on top is a conflict", async () => {
    const { session } = await begin();
    const setId = randomUUID();
    await record(session.id, { type: "set_add", setId, exercise: "Squat" });
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    net.signal = "offline";
    await record(session.id, { type: "set_complete", setId, baseRev: 1 });
    await record(session.id, { type: "set_update", setId, baseRev: 2, patch: { reps: 7 } });
    net.signal = "online";
    await pickUp("phone");
    await record(session.id, { type: "set_complete", setId, baseRev: 1, actual: { reps: 9 } });
    await sync();

    await pickUp("tablet");
    await sync();
    const [entry] = await held();
    expect(entry.session.sets[0]).toMatchObject({ reps: 9, done: true });
    expect((db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps).toBe(9);
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["set_complete", "stale"], ["set_update", "stale"]]);
  });

  it("two finishes with the same title, one with an effort: an offline correction does not replace that effort", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    net.signal = "offline";
    clock(40);
    await record(session.id, { type: "finish", baseRev: 1, details: { title: "Legs" } });
    await record(session.id, { type: "details", baseRev: 2, patch: { rpe: 7 } });
    net.signal = "online";
    await pickUp("phone");
    await record(session.id, { type: "finish", baseRev: 1, details: { title: "Legs", rpe: 9 } });
    await sync();

    await pickUp("tablet");
    await sync();
    const [entry] = await held();
    expect(entry.session.details).toMatchObject({ title: "Legs", rpe: 9 });
    expect(db.workouts(USER_ID).map((w) => w.rpe)).toEqual([9]);
    expect(entry.conflicts.map((c) => [c.op.type, c.code]))
      .toEqual([["finish", "already_finished"], ["details", "already_finished"]]);
  });

  it("an end the workout cannot take becomes a conflict, and the phone stops sending it", async () => {
    const { session } = await begin();
    clock(60);
    await record(session.id, { type: "finish" });
    await sync();
    const client = db.client(USER_ID);
    const [w] = await listWorkouts(client, USER_ID, "2027-03-10", "2027-03-10");
    await updateWorkout(client, USER_ID, w.id, { rev: w.rev, start: at(50).toISOString() });
    await record(session.id, { type: "details", baseRev: 1, patch: { endedAt: at(40).toISOString() } });
    await sync();
    const [entry] = await held();
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["details", "workout_window"]]);
    expect(entry.session.endedAt).toBe(at(60).toISOString());
    const sent = net.requests.length;
    await sync();
    expect(net.requests).toHaveLength(sent);
  });

  it("a start that finished offline with details another device replaced reports them too", async () => {
    const { session } = await begin();
    net.signal = "lost";
    await sync();
    net.signal = "online";
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
    await sync();
    await pickUp("phone");
    clock(30);
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 7 } });
    await sync();
    expect(net.requests.at(-1)).toBe("POST /api/training/sessions");
    const [entry] = await held();
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["finish", "stale"]]);
    expect(entry.session).toMatchObject({ status: "finished", details: { rpe: 9 } });
  });

  describe("a live session the server can no longer read", () => {
    const spoil = () => { db.sessions(USER_ID)[0].sets = [{ from: "another version" }]; };
    beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

    it("the device that holds it says so, loses nothing and can discard it", async () => {
      const { session } = await begin();
      await sync();
      spoil();
      expect((await openLiveTrainingSession(h, opts())).unreadable).toBe(session.id);
      expect((await held()).map((e) => e.session.id)).toEqual([session.id]); // the last readable copy
      const setId = randomUUID();
      await record(session.id, { type: "set_add", setId, exercise: "Squat" });
      await sync();
      await sync();
      expect((await held())[0]).toMatchObject({ sync: "conflict", blocked: "unreadable", conflicts: [],
        session: { status: "active", sets: [{ id: setId }] } });
      expect(await openLiveTrainingSession(h, opts())).toMatchObject({ live: null, unreadable: session.id });
      expect(await held()).toHaveLength(1);
      await record(session.id, { type: "discard" });
      await sync();
      expect((await held())[0]).toMatchObject({ sync: "synced", blocked: null, session: { status: "discarded" } });
      const next = await begin();
      await sync();
      expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[next.session.id, "synced"]]);
    });

    it("a change refused just before does not stand in the way of the discard", async () => {
      const { session } = await begin();
      await sync();
      await pickUp("tablet");
      await openLiveTrainingSession(h, opts());
      await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
      await sync();
      await pickUp("phone");
      await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 7 } });
      net.inTransit = async () => spoil();
      await sync();
      expect((await held())[0]).toMatchObject({ blocked: "unreadable", conflicts: [{ code: "stale" }] });
      await record(session.id, { type: "discard" });
      await sync();
      expect((await held())[0]).toMatchObject({ blocked: null, session: { status: "discarded" } });
    });

    it("another device learns its id, discards it and its own waiting start goes through", async () => {
      const { session: lost } = await begin();
      await sync();
      spoil();
      await pickUp("tablet");
      const { session } = await begin();
      await sync();
      expect((await held())[0].blocked).toBe("active_session");
      const { unreadable } = await openLiveTrainingSession(h, opts());
      expect(unreadable).toBe(lost.id);
      await discardUnreadableSession(h, unreadable!, opts());
      await sync();
      expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[session.id, "synced"]]);
      expect(db.sessions(USER_ID).map((r) => r.status)).toEqual(["discarded", "active"]);
    });
  });

  it("a session that ended and cannot be read keeps what was queued as conflicts and can be dismissed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { session } = await begin();
    await sync();
    clock(20);
    await record(session.id, { type: "pause" });
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    clock(40);
    await record(session.id, { type: "finish" });
    await sync();
    db.sessions(USER_ID)[0].sets = [{ from: "another version" }];

    await pickUp("phone");
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "conflict", blocked: "unreadable_ended",
      conflicts: [{ op: { type: "pause" }, code: "unreadable_ended" }] });
    const sent = net.requests.length;
    await sync();
    expect(net.requests).toHaveLength(sent);
    await dismissTrainingSession(h, session.id);
    await dismissTrainingSession(h, session.id);
    expect(await held()).toEqual([]);
    const next = await begin();
    await sync();
    expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[next.session.id, "synced"]]);
    expect(db.sessions(USER_ID).map((r) => r.status)).toEqual(["finished", "active"]);
    await expect(dismissTrainingSession(h, next.session.id)).rejects.toMatchObject({ code: "not_dismissible" });
  });

  it("a start whose answer was lost, ended by the other device meanwhile, never wedges this device", async () => {
    const { session } = await begin();
    net.signal = "lost";
    await sync();
    net.signal = "online";
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    await record(session.id, { type: "discard" });
    await sync();
    await pickUp("phone");
    await record(session.id, { type: "pause" });
    await sync();
    const [entry] = await held();
    expect(entry).toMatchObject({ blocked: null, sync: "conflict", session: { status: "discarded" } });
    expect(entry.conflicts.map((c) => [c.op.type, c.code])).toEqual([["pause", "session_closed"]]);
    expect((await begin()).session.status).toBe("active");
  });

  it("a session this device believed live and another one finished is dropped when the server says so", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    clock(30);
    await record(session.id, { type: "finish" });
    await sync();
    await pickUp("phone");
    const { live, recent } = await openLiveTrainingSession(h, opts());
    expect([live, recent.map((r) => r.id)]).toEqual([null, [session.id]]);
    expect(await held()).toEqual([]);
    expect((await openTrainingSession(h, session.id, opts())).session.status).toBe("finished");
  });
});
