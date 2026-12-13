/**
 * JADOS 05a: two devices, one account. The phone half (lib/training/sessions-client.ts) runs on a
 * real per-device IndexedDB and talks to the real route handlers; only sign-in, the rate limiter and
 * Postgres (`TrainingDb`) are replaced. Synthetic data only.
 */
import "fake-indexeddb/auto";
import { randomUUID } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getOne } from "@/app/api/training/sessions/[id]/route";
import { POST as postOps } from "@/app/api/training/sessions/[id]/ops/route";
import { GET as getPrior } from "@/app/api/training/prior/route";
import { GET as getList, POST as postStart } from "@/app/api/training/sessions/route";
import type { AccountHandle } from "@/lib/device/account";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { listWorkouts, updateWorkout } from "@/lib/server/workouts";
import { closeAllAccountDbs, getMeta, putMeta } from "@/lib/sync/idb";
import { trainingOpSchema } from "@/lib/training/schema";
import {
  discardUnreadableSession, dismissTrainingConflict, dismissTrainingSession, drainTrainingSessions, localTrainingSessions,
  openLiveTrainingSession, openTrainingSession, recordTrainingOp, startTrainingSession, TRAINING_SESSIONS_KEY,
} from "@/lib/training/sessions-client";
import { USER_ID, liquidInput } from "@/tests/fixtures/jados-health";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";
import { resetTestAccount } from "@/tests/helpers/account";

const ctx = vi.hoisted(() => ({ userId: "", client: null as unknown }));
vi.mock("@/lib/server/auth", async (original) => ({
  ...await original<typeof import("@/lib/server/auth")>(),
  requireUser: vi.fn(async () => ({ userId: ctx.userId, client: ctx.client })),
}));
vi.mock("@/lib/server/ratelimit", async (original) => ({
  ...await original<typeof import("@/lib/server/ratelimit")>(), enforceRateLimit: vi.fn(async () => undefined),
}));

const ZONE = "America/New_York";
const OTHER_USER = "00000000-0000-4000-8000-00000000e5a2";
const T0 = Date.parse("2027-03-10T18:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000);

let db: TrainingDb;
let h: AccountHandle;
/** `online`: requests arrive. `lost`: they arrive but the answer does not. `offline`: neither. */
let signal: "online" | "lost" | "offline";
let requests: string[];
/** The body size of each request, in bytes. */
let sizes: number[];
/** Runs once, when the next answer is on its way back to the device. */
let inTransit: (() => Promise<void>) | null;
const disks = { phone: new IDBFactory(), tablet: new IDBFactory() };

const opts = () => ({ now: () => new Date(), fetchImpl: network as typeof fetch });

async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input);
  if (signal === "offline") throw new TypeError("Failed to fetch");
  requests.push(`${init?.method ?? "GET"} ${path}`);
  sizes.push(Buffer.byteLength(String(init?.body ?? "")));
  const { signal: _abort, ...rest } = init ?? {};
  const req = new Request(`http://app.test${path}`, rest);
  const [, id, ops] = /^\/api\/training\/sessions(?:\/([^/]+)(\/ops)?)?$/.exec(path) ?? [];
  const route = { params: Promise.resolve({ id: id ?? "" }) };
  const res = !id ? await (req.method === "POST" ? postStart(req) : getList(req))
    : ops ? await postOps(req, route) : await getOne(req, route);
  if (signal === "lost") throw new TypeError("Failed to fetch");
  const meanwhile = inTransit;
  inTransit = null;
  await meanwhile?.();
  return res;
}

/** The person picks up a device. Its storage is as it was left, also when the app had been killed. */
async function use(device: keyof typeof disks, userId = USER_ID): Promise<void> {
  h = await resetTestAccount(userId);
  ctx.userId = userId;
  ctx.client = db.client(userId);
  globalThis.indexedDB = disks[device];
}
const clock = (minutes: number) => vi.setSystemTime(at(minutes));
const begin = () => startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE }, opts());
const record = (id: string, input: Parameters<typeof recordTrainingOp>[2]) => recordTrainingOp(h, id, input, opts());
const sync = () => drainTrainingSessions(h, opts());
const held = () => localTrainingSessions(h, opts());

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(0);
  await closeAllAccountDbs();
  db = new TrainingDb();
  signal = "online";
  requests = [];
  sizes = [];
  inTransit = null;
  disks.phone = new IDBFactory();
  disks.tablet = new IDBFactory();
  await use("phone");
  return () => { vi.useRealTimers(); };
});

describe("the 05a outcome", () => {
  it("start a lift, record sets, pause, lose the connection, resume elsewhere, finish: one session, one energy figure", async () => {
    const { session } = await begin();
    const [first, second] = [randomUUID(), randomUUID()];
    await record(session.id, { type: "set_add", setId: first, exercise: "Squat" });
    clock(10);
    await record(session.id, { type: "set_complete", setId: first, baseRev: 1,
      actual: { load: 80, unit: "kg", reps: 5, rpe: 8 }, restSeconds: 120 });
    clock(20);
    await record(session.id, { type: "pause" });
    signal = "lost";
    await sync();
    expect(db.sessions(USER_ID)).toHaveLength(1);
    expect((await held())[0].sync).toBe("pending");

    signal = "online";
    await use("tablet");
    clock(60);
    const { live } = await openLiveTrainingSession(h, opts());
    expect(live).toMatchObject({ sync: "synced", session: { id: session.id, status: "paused" } });
    expect(live!.session.sets[0]).toMatchObject({ load: 80, unit: "kg", reps: 5, rpe: 8, done: true });
    await record(session.id, { type: "resume" });
    await record(session.id, { type: "set_add", setId: second, exercise: "Squat" });
    clock(90);
    await record(session.id, { type: "finish" });
    await sync();

    await use("phone");
    clock(95);
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "synced", session: { status: "finished" } });
    await sync();

    expect(db.sessions(USER_ID)).toHaveLength(1);
    const workouts = await listWorkouts(db.client(USER_ID), USER_ID, "2027-03-10", "2027-03-10");
    expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 50 });
    const { exercise } = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: workouts.map((w) => ({
      modality: w.modality, start: w.start, end: w.end, activeKcal: w.activeKcal, rpe: w.rpe, source: w.source })) }));
    expect(exercise).toMatchObject({ sessions: 1, minutes: 50 });
    expect(exercise.addedKcal).toBeGreaterThan(0);
  });
});

describe("one device", () => {
  it("killed in the middle of a set, offline: the set, its unfinished state and the rest timer are still there", async () => {
    signal = "offline";
    const { session } = await begin();
    const [done, open] = [randomUUID(), randomUUID()];
    await record(session.id, { type: "set_add", setId: done, exercise: "Squat" });
    await record(session.id, { type: "set_complete", setId: done, baseRev: 1, restSeconds: 180 });
    await record(session.id, { type: "set_add", setId: open, exercise: "Squat", fields: { load: 80, unit: "kg" } });
    await sync();
    await use("phone");
    clock(2);
    const [entry] = await held();
    expect(entry).toMatchObject({ sync: "pending", session: { status: "active" } });
    expect(entry.session.sets.map((s) => [s.done, s.load])).toEqual([[true, null], [false, 80]]);
    expect(Date.parse(entry.session.rest!.endsAt) - at(2).getTime()).toBe(60_000);
    signal = "online";
    await sync();
    expect((await held())[0].sync).toBe("synced");
    expect(db.sessions(USER_ID)[0].sets).toEqual(entry.session.sets);
  });

  it("sends nothing again once the server has answered, and a lost answer is sent again without effect", async () => {
    const { session } = await begin();
    signal = "lost";
    await sync();
    signal = "online";
    await sync();
    await sync();
    expect(requests).toEqual(["POST /api/training/sessions", "POST /api/training/sessions"]);
    clock(30);
    await record(session.id, { type: "finish" });
    signal = "lost";
    await sync();
    signal = "online";
    await sync();
    expect([db.sessions(USER_ID).length, db.workouts(USER_ID).length]).toEqual([1, 1]);
  });

  it("a finished session takes several corrections in a row, offline too, and the next start clears it", async () => {
    const { session } = await begin();
    const setId = randomUUID();
    await record(session.id, { type: "set_add", setId, exercise: "Squat" });
    clock(30);
    await record(session.id, { type: "finish" });
    await sync();
    await record(session.id, { type: "set_update", setId, baseRev: 1, patch: { reps: 5 } });
    await sync();
    signal = "offline";
    await record(session.id, { type: "set_update", setId, baseRev: 2, patch: { reps: 6 } });
    signal = "online";
    await sync();
    expect((db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps).toBe(6);
    const next = await begin();
    expect((await held()).map((e) => e.session.id)).toEqual([next.session.id]);
  });

  it("a list that was asked for before a start does not remove the new session when it answers late", async () => {
    let id = "";
    inTransit = async () => { id = (await begin()).session.id; await sync(); };
    expect((await openLiveTrainingSession(h, opts())).live).toBeNull();
    expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[id, "synced"]]);
    expect(db.sessions(USER_ID).map((r) => r.id)).toEqual([id]);
  });

  it("700 long notes go up in requests the server accepts, each change once", async () => {
    signal = "offline";
    const { session } = await begin();
    // Three bytes a character: 700 of these are over the route's limit, and under it by string length.
    const ops = Array.from({ length: 700 }, (_, i) => trainingOpSchema.parse({ opId: randomUUID(),
      at: at(1).toISOString(), type: "details", baseRev: i + 1, patch: { notes: `${i} ${"重".repeat(490)}` } }));
    const [entry] = await getMeta(h, TRAINING_SESSIONS_KEY) as { queue: unknown[] }[];
    await putMeta(h, TRAINING_SESSIONS_KEY, [{ ...entry, queue: ops }]);
    signal = "online";
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "synced", session: { id: session.id, detailsRev: 701 } });
    expect(requests).toEqual(["POST /api/training/sessions", `POST /api/training/sessions/${session.id}/ops`]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024);
    expect(Math.max(...sizes)).toBeGreaterThan(1000 * 1024);
    expect((db.sessions(USER_ID)[0].history as unknown[])).toHaveLength(700);
  }, 30_000);

  it("a timestamp too long to send is refused when it is recorded", async () => {
    const { session } = await begin();
    clock(60);
    const startedAt = `2027-03-10T18:00:00.${"0".repeat(1024 * 1024)}Z`;
    await expect(record(session.id, { type: "details", baseRev: 1, patch: { startedAt } })).rejects.toThrow();
    await record(session.id, { type: "details", baseRev: 1, patch: { startedAt: "2027-03-10T13:00:00.123456789-05:00" } });
    await sync();
    expect((await held())[0].sync).toBe("synced");
  });

  it("refuses a second start, a change that is not possible, and stores neither", async () => {
    const { session } = await begin();
    await expect(begin()).rejects.toMatchObject({ code: "active_session" });
    await expect(record(session.id, { type: "set_remove", setId: randomUUID(), baseRev: 1 }))
      .rejects.toMatchObject({ code: "not_found" });
    await expect(record(randomUUID(), { type: "pause" })).rejects.toMatchObject({ code: "not_found" });
    expect((await held())[0].session.history).toEqual([]);
  });
});

describe("two devices", () => {
  it("a start while another device has a live session is kept, marked blocked, and goes through once that one ends", async () => {
    const { session: first } = await begin();
    await sync();
    await use("tablet");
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

    await use("tablet");
    await openLiveTrainingSession(h, opts());
    signal = "offline";
    await record(session.id, { type: "set_update", setId: shared, baseRev: 1, patch: { reps: 6 } });
    await record(session.id, { type: "set_update", setId: shared, baseRev: 2, patch: { rpe: 9 } });
    await record(session.id, { type: "set_add", setId: own, exercise: "Row" });

    signal = "online";
    await use("phone");
    await record(session.id, { type: "set_update", setId: shared, baseRev: 1, patch: { reps: 5 } });
    await sync();

    await use("tablet");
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
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    signal = "offline";
    clock(49);
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 7 } });
    await record(session.id, { type: "details", baseRev: 2, patch: { title: "Legs" } });
    signal = "online";
    await use("phone");
    clock(50);
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
    await sync();

    await use("tablet");
    clock(55);
    signal = "lost";
    await sync();
    signal = "online";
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
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    signal = "offline";
    clock(48);
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 6 } });
    clock(49);
    await record(session.id, { type: "finish", baseRev: 2, details: { rpe: 7 } });
    signal = "online";
    await use("phone");
    clock(50);
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
    await sync();

    await use("tablet");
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
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    signal = "offline";
    clock(40);
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 7 } });
    await record(session.id, { type: "details", baseRev: 2, patch: { title: "Legs" } });
    signal = "online";
    await use("phone");
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 9 } });
    await sync();
    await use("tablet");
    await sync();
    const [entry] = await held();
    expect(entry.conflicts.map((c) => [c.op.type, c.code]))
      .toEqual([["finish", "already_finished"], ["details", "already_finished"]]);
    expect(entry.session.details).toMatchObject({ rpe: 9, title: null });
    expect(db.workouts(USER_ID)).toMatchObject([{ rpe: 9, title: null }]);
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
    const sent = requests.length;
    await sync();
    expect(requests).toHaveLength(sent);
  });

  it("a start that finished offline with details another device replaced reports them too", async () => {
    const { session } = await begin();
    signal = "lost";
    await sync();
    signal = "online";
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
    await sync();
    await use("phone");
    clock(30);
    await record(session.id, { type: "finish", baseRev: 1, details: { rpe: 7 } });
    await sync();
    expect(requests.at(-1)).toBe("POST /api/training/sessions");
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
      await use("tablet");
      await openLiveTrainingSession(h, opts());
      await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 9 } });
      await sync();
      await use("phone");
      await record(session.id, { type: "details", baseRev: 1, patch: { rpe: 7 } });
      inTransit = async () => spoil();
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
      await use("tablet");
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
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    clock(40);
    await record(session.id, { type: "finish" });
    await sync();
    db.sessions(USER_ID)[0].sets = [{ from: "another version" }];

    await use("phone");
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "conflict", blocked: "unreadable_ended",
      conflicts: [{ op: { type: "pause" }, code: "unreadable_ended" }] });
    const sent = requests.length;
    await sync();
    expect(requests).toHaveLength(sent);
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
    signal = "lost";
    await sync();
    signal = "online";
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    await record(session.id, { type: "discard" });
    await sync();
    await use("phone");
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
    await use("tablet");
    await openLiveTrainingSession(h, opts());
    clock(30);
    await record(session.id, { type: "finish" });
    await sync();
    await use("phone");
    const { live, recent } = await openLiveTrainingSession(h, opts());
    expect([live, recent.map((r) => r.id)]).toEqual([null, [session.id]]);
    expect(await held()).toEqual([]);
    expect((await openTrainingSession(h, session.id, opts())).session.status).toBe("finished");
  });
});

describe("accounts and the routes", () => {
  it("another account on the same phone sees none of it and cannot open the id", async () => {
    const { session } = await begin();
    await sync();
    await use("phone", OTHER_USER);
    expect(await held()).toEqual([]);
    await expect(openTrainingSession(h, session.id, opts())).rejects.toMatchObject({ status: 404 });
    expect((await openLiveTrainingSession(h, opts())).live).toBeNull();
  });

  it("refuses a malformed body, an unknown operation and a bad id at the boundary", async () => {
    const post = (url: string, body: unknown) => new Request(`http://app.test${url}`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const route = (id: string) => ({ params: Promise.resolve({ id }) });
    expect((await postStart(post("/s", { start: { kind: "swim" } }))).status).toBe(400);
    expect((await postOps(post("/o", { ops: [] }), route(randomUUID()))).status).toBe(400);
    expect((await postOps(post("/o", { ops: [{ type: "teleport" }] }), route(randomUUID()))).status).toBe(400);
    expect((await getOne(new Request("http://app.test/x"), route("not-a-uuid"))).status).toBe(400);
    expect((await getPrior(new Request("http://app.test/api/training/prior"))).status).toBe(400);
    const ok = await getPrior(new Request("http://app.test/api/training/prior?exercise=Squat"));
    expect([ok.status, await ok.json()]).toEqual([200, { prior: null }]);
    expect(db.tables.training_sessions).toEqual([]);
  });
});
