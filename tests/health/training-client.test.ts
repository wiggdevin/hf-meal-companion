/**
 * JADOS 05a: one phone, offline and online, and the routes it talks to. What happens when two devices
 * disagree is in training-conflicts.test.ts. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { listWorkouts } from "@/lib/server/workouts";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { trainingOpSchema } from "@/lib/training/schema";
import {
  openLiveTrainingSession, openTrainingSession, TRAINING_SESSIONS_KEY,
} from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, liquid, OTHER_USER } from "@/tests/fixtures/jados-health/training";
import {
  begin, clock, db, h, held, net, opts, pickUp, record, routes, setUpDevices, sync,
} from "@/tests/fixtures/jados-health/training-devices";

const { getOne, getPrior, postOps, postStart } = routes;
setUpDevices();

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
    net.signal = "lost";
    await sync();
    expect(db.sessions(USER_ID)).toHaveLength(1);
    expect((await held())[0].sync).toBe("pending");

    net.signal = "online";
    await pickUp("tablet");
    clock(60);
    const { live } = await openLiveTrainingSession(h, opts());
    expect(live).toMatchObject({ sync: "synced", session: { id: session.id, status: "paused" } });
    expect(live!.session.sets[0]).toMatchObject({ load: 80, unit: "kg", reps: 5, rpe: 8, done: true });
    await record(session.id, { type: "resume" });
    await record(session.id, { type: "set_add", setId: second, exercise: "Squat" });
    clock(90);
    await record(session.id, { type: "finish" });
    await sync();

    await pickUp("phone");
    clock(95);
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "synced", session: { status: "finished" } });
    await sync();

    expect(db.sessions(USER_ID)).toHaveLength(1);
    const workouts = await listWorkouts(db.client(USER_ID), USER_ID, "2027-03-10", "2027-03-10");
    expect(summarizeWorkouts(workouts)).toMatchObject({ sessions: 1, minutes: 50 });
    const { exercise } = liquid(workouts);
    expect(exercise).toMatchObject({ sessions: 1, minutes: 50 });
    expect(exercise.addedKcal).toBeGreaterThan(0);
  });
});

describe("one device", () => {
  it("killed in the middle of a set, offline: the set, its unfinished state and the rest timer are still there", async () => {
    net.signal = "offline";
    const { session } = await begin();
    const [done, open] = [randomUUID(), randomUUID()];
    await record(session.id, { type: "set_add", setId: done, exercise: "Squat" });
    await record(session.id, { type: "set_complete", setId: done, baseRev: 1, restSeconds: 180 });
    await record(session.id, { type: "set_add", setId: open, exercise: "Squat", fields: { load: 80, unit: "kg" } });
    await sync();
    await pickUp("phone");
    clock(2);
    const [entry] = await held();
    expect(entry).toMatchObject({ sync: "pending", session: { status: "active" } });
    expect(entry.session.sets.map((s) => [s.done, s.load])).toEqual([[true, null], [false, 80]]);
    expect(Date.parse(entry.session.rest!.endsAt) - at(2).getTime()).toBe(60_000);
    net.signal = "online";
    await sync();
    expect((await held())[0].sync).toBe("synced");
    expect(db.sessions(USER_ID)[0].sets).toEqual(entry.session.sets);
  });

  it("sends nothing again once the server has answered, and a lost answer is sent again without effect", async () => {
    const { session } = await begin();
    net.signal = "lost";
    await sync();
    net.signal = "online";
    await sync();
    await sync();
    expect(net.requests).toEqual(["POST /api/training/sessions", "POST /api/training/sessions"]);
    clock(30);
    await record(session.id, { type: "finish" });
    net.signal = "lost";
    await sync();
    net.signal = "online";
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
    net.signal = "offline";
    await record(session.id, { type: "set_update", setId, baseRev: 2, patch: { reps: 6 } });
    net.signal = "online";
    await sync();
    expect((db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps).toBe(6);
    const next = await begin();
    expect((await held()).map((e) => e.session.id)).toEqual([next.session.id]);
  });

  it("a list that was asked for before a start does not remove the new session when it answers late", async () => {
    let id = "";
    net.inTransit = async () => { id = (await begin()).session.id; await sync(); };
    expect((await openLiveTrainingSession(h, opts())).live).toBeNull();
    expect((await held()).map((e) => [e.session.id, e.sync])).toEqual([[id, "synced"]]);
    expect(db.sessions(USER_ID).map((r) => r.id)).toEqual([id]);
  });

  it("700 long notes go up in requests the server accepts, each change once", async () => {
    net.signal = "offline";
    const { session } = await begin();
    // Three bytes a character: 700 of these are over the route's limit, and under it by string length.
    const ops = Array.from({ length: 700 }, (_, i) => trainingOpSchema.parse({ opId: randomUUID(),
      at: at(1).toISOString(), type: "details", baseRev: i + 1, patch: { notes: `${i} ${"重".repeat(490)}` } }));
    const [entry] = await getMeta(h, TRAINING_SESSIONS_KEY) as { queue: unknown[] }[];
    await putMeta(h, TRAINING_SESSIONS_KEY, [{ ...entry, queue: ops }]);
    net.signal = "online";
    await sync();
    expect((await held())[0]).toMatchObject({ sync: "synced", session: { id: session.id, detailsRev: 701 } });
    expect(net.requests).toEqual(["POST /api/training/sessions", `POST /api/training/sessions/${session.id}/ops`]);
    expect(Math.max(...net.sizes)).toBeLessThanOrEqual(1024 * 1024);
    expect(Math.max(...net.sizes)).toBeGreaterThan(1000 * 1024);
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

describe("accounts and the routes", () => {
  it("another account on the same phone sees none of it and cannot open the id", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("phone", OTHER_USER);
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

  it("JE-017: GET /api/training/prior refuses a NUL character in exercise with 400", async () => {
    const res = await getPrior(new Request("http://app.test/api/training/prior?exercise=Squat%00"));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });
});
