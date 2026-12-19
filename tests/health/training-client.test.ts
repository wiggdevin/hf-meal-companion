/**
 * JADOS 05a: one phone, offline and online, and the routes it talks to. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { listWorkouts } from "@/lib/server/workouts";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { trainingOpSchema } from "@/lib/training/schema";
import { openLiveTrainingSession, openTrainingSession, TRAINING_SESSIONS_KEY } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, liquid, OTHER_USER } from "@/tests/fixtures/jados-health/training";
import {
  begin, clock, db, h, held, net, opts, pickUp, record, routes, setUpDevices, sync,
} from "@/tests/fixtures/jados-health/training-devices";
import { expectTop, sendSync, step, syncOn } from "./_training_devices_harness";

const { getOne, getPrior, postOps, postStart } = routes;
setUpDevices();
describe("training client and routes", () => {
  it("runs a full offline-resumed lift across devices producing one session and one energy figure", async () => {
    const [{ session }, first, second] = [await begin(), randomUUID(), randomUUID()];
    await step(session.id, [{ type: "set_add", setId: first, exercise: "Squat" }, 10,
      { type: "set_complete", setId: first, baseRev: 1, actual: { load: 80, unit: "kg", reps: 5, rpe: 8 }, restSeconds: 120 },
      20, { type: "pause" }]);
    net.signal = "lost"; await sync();
    expect([db.sessions(USER_ID).length, (await held())[0].sync]).toEqual([1, "pending"]);
    net.signal = "online"; await pickUp("tablet"); clock(60);
    const { live } = await openLiveTrainingSession(h, opts());
    expect(live).toMatchObject({ sync: "synced", session: { id: session.id, status: "paused",
      sets: [{ load: 80, unit: "kg", reps: 5, rpe: 8, done: true }] } });
    await sendSync(session.id, [{ type: "resume" }, { type: "set_add", setId: second, exercise: "Squat" }, 90, { type: "finish" }]);
    await pickUp("phone"); clock(95); await sync();
    await expectTop({ sync: "synced", session: { status: "finished" } }); await sync();
    const workouts = await listWorkouts(db.client(USER_ID), USER_ID, "2027-03-10", "2027-03-10");
    const { exercise } = liquid(workouts);
    expect([db.sessions(USER_ID).length, summarizeWorkouts(workouts), exercise, exercise.addedKcal > 0]).toEqual([
      1, expect.objectContaining({ sessions: 1, minutes: 50 }), expect.objectContaining({ sessions: 1, minutes: 50 }), true]);
  });
  it("survives offline kill mid-set with rest timer intact and syncs lost answers without duplicates", async () => {
    net.signal = "offline";
    const [{ session }, done, open] = [await begin(), randomUUID(), randomUUID()];
    await step(session.id, [{ type: "set_add", setId: done, exercise: "Squat" },
      { type: "set_complete", setId: done, baseRev: 1, restSeconds: 180 },
      { type: "set_add", setId: open, exercise: "Squat", fields: { load: 80, unit: "kg" } }]);
    await syncOn("phone"); clock(2);
    const [entry] = await held();
    expect([entry.sync, entry.session.status, entry.session.sets.map((s) => [s.done, s.load]),
      Date.parse(entry.session.rest!.endsAt) - at(2).getTime()])
      .toEqual(["pending", "active", [[true, null], [false, 80]], 60_000]);
    net.signal = "online"; await sync();
    expect([(await held())[0].sync, db.sessions(USER_ID)[0].sets]).toEqual(["synced", entry.session.sets]);
    net.requests.length = 0; await sync(); expect(net.requests).toEqual([]);
    await step(session.id, [30, { type: "finish" }]);
    net.signal = "lost"; await sync(); net.signal = "online"; await sync();
    expect([db.sessions(USER_ID).length, db.workouts(USER_ID).length]).toEqual([1, 1]);
  });
  it("replays lost start, queues post-finish edits offline, and ignores late live list after new start", async () => {
    const [{ session }, setId] = [await begin(), randomUUID()];
    net.signal = "lost"; await sync(); net.signal = "online"; await sync(); await sync();
    expect(net.requests).toEqual(["POST /api/training/sessions", "POST /api/training/sessions"]);
    await sendSync(session.id, [{ type: "set_add", setId, exercise: "Squat" }, 30, { type: "finish" }]);
    await sendSync(session.id, [{ type: "set_update", setId, baseRev: 1, patch: { reps: 5 } }]);
    net.signal = "offline"; await record(session.id, { type: "set_update", setId, baseRev: 2, patch: { reps: 6 } });
    net.signal = "online"; await sync();
    expect((db.sessions(USER_ID)[0].sets as { reps: number }[])[0].reps).toBe(6);
    let id = "";
    net.inTransit = async () => { id = (await begin()).session.id; await sync(); };
    expect([(await openLiveTrainingSession(h, opts())).live, (await held()).map((e) => [e.session.id, e.sync]),
      db.sessions(USER_ID).map((r) => r.id).includes(id)]).toEqual([null, [[id, "synced"]], true]);
  });
  it("chunks 700 long UTF-8 notes under 1 MiB and refuses oversized timestamps and bad ops", async () => {
    net.signal = "offline"; const { session } = await begin();
    const ops = Array.from({ length: 700 }, (_, i) => trainingOpSchema.parse({ opId: randomUUID(),
      at: at(1).toISOString(), type: "details", baseRev: i + 1, patch: { notes: `${i} ${"重".repeat(490)}` } }));
    const [entry] = await getMeta(h, TRAINING_SESSIONS_KEY) as { queue: unknown[] }[];
    await putMeta(h, TRAINING_SESSIONS_KEY, [{ ...entry, queue: ops }]);
    net.signal = "online"; await sync();
    expect([(await held())[0], net.requests, (db.sessions(USER_ID)[0].history as unknown[]).length]).toEqual([
      expect.objectContaining({ sync: "synced", session: expect.objectContaining({ id: session.id, detailsRev: 701 }) }),
      ["POST /api/training/sessions", `POST /api/training/sessions/${session.id}/ops`], 700]);
    expect(Math.max(...net.sizes)).toBeLessThanOrEqual(1024 * 1024);
    expect(Math.max(...net.sizes)).toBeGreaterThan(1000 * 1024);
    clock(60);
    await expect(record(session.id, { type: "details", baseRev: 701,
      patch: { startedAt: `2027-03-10T18:00:00.${"0".repeat(1024 * 1024)}Z` } })).rejects.toThrow();
    await sendSync(session.id, [{ type: "details", baseRev: 701, patch: { startedAt: "2027-03-10T13:00:00.123456789-05:00" } }]);
    await expectTop({ sync: "synced" });
    await expect(begin()).rejects.toMatchObject({ code: "active_session" });
    await expect(record(session.id, { type: "set_remove", setId: randomUUID(), baseRev: 1 })).rejects.toMatchObject({ code: "not_found" });
    await expect(record(randomUUID(), { type: "pause" })).rejects.toMatchObject({ code: "not_found" });
  }, 30_000);
  it("isolates another account on the same phone and rejects malformed bodies, ids, and NUL exercise (JE-017)", async () => {
    const { session } = await begin(); await sync(); await pickUp("phone", OTHER_USER);
    expect(await held()).toEqual([]);
    await expect(openTrainingSession(h, session.id, opts())).rejects.toMatchObject({ status: 404 });
    expect((await openLiveTrainingSession(h, opts())).live).toBeNull();
    const post = (url: string, body: unknown) => new Request(`http://app.test${url}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const route = (id: string) => ({ params: Promise.resolve({ id }) });
    const [res, ok] = [await postStart(post("/s", { start: { kind: "swim" } })),
      await getPrior(new Request("http://app.test/api/training/prior?exercise=Squat"))];
    const nul = await getPrior(new Request("http://app.test/api/training/prior?exercise=Squat%00"));
    expect([res.status, (await postOps(post("/o", { ops: [] }), route(randomUUID()))).status,
      (await postOps(post("/o", { ops: [{ type: "teleport" }] }), route(randomUUID()))).status,
      (await getOne(new Request("http://app.test/x"), route("not-a-uuid"))).status,
      (await getPrior(new Request("http://app.test/api/training/prior"))).status,
      ok.status, await ok.json(), nul.status, await nul.json(), db.tables.training_sessions.length])
      .toEqual([400, 400, 400, 400, 400, 200, { prior: null }, 400, expect.objectContaining({ error: "bad_request" }), 1]);
  });
});
