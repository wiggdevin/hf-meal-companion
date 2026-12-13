/**
 * The training session store (JADOS 05a) against a real PostgREST and Postgres, signed in as the
 * person: tests/health/training-server.test.ts runs the same code over a stand-in. Skips itself
 * without a test database.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applySessionOps, createSession, getSession, listSessions, priorPerformance } from "@/lib/server/training-sessions";
import { trainingOpSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

const BASE = Date.parse("2027-03-08T15:00:00.000Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();
const NOW = new Date(BASE + 24 * 3_600_000);
const op = (type: string, minutes: number, rest: Record<string, unknown> = {}): TrainingOp =>
  trainingOpSchema.parse({ opId: randomUUID(), type, at: at(minutes), ...rest });
const start = (minutes = 0): TrainingStart =>
  ({ id: randomUUID(), kind: "lift", origin: "web", tz: "America/New_York", startedAt: at(minutes) });

describe.skipIf(!HAS_BRANCH)("the training session store on a real database", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };

  beforeAll(async () => { ({ a, b } = await createTestUsers()); });
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });

  async function workouts(who = a) {
    const { data, error } = await who.client.from("health_workouts")
      .select("request_id, modality, start_time, end_time, tz, active_kcal, rpe, title, rev, deleted_at").eq("user_id", who.userId);
    if (error) throw error;
    return data;
  }

  it("lands one workout for start, pause, resume, finish and a full retry", async () => {
    const s = start();
    const setId = randomUUID();
    const ops = [
      op("set_add", 1, { setId, exercise: "Back squat", fields: { load: 60, unit: "kg", reps: 5 } }),
      op("set_complete", 3, { setId, baseRev: 1, restSeconds: 90 }),
      op("pause", 10), op("resume", 15), op("finish", 40),
    ];
    await createSession(a.client, a.userId, s, [], NOW);
    const first = await applySessionOps(a.client, a.userId, s.id, ops, NOW);
    expect(first).toMatchObject({ applied: 5, session: { status: "finished", endedAt: at(40) } });

    const again = await createSession(a.client, a.userId, s, ops, NOW);
    expect(again.session).toEqual(first.session);
    const rows = await workouts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ request_id: `training:${s.id}`, active_kcal: null, rpe: null, rev: 1 });
    expect(Date.parse(rows[0].start_time)).toBe(BASE);
    expect(await listSessions(a.client, a.userId)).toMatchObject({ active: null, recent: [{ id: s.id }] });
  });

  it("lets one of two simultaneous starts win and tells the other device", async () => {
    const results = await Promise.allSettled(
      [start(), start(1)].map((s) => createSession(a.client, a.userId, s, [], NOW)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { status: 409, code: "active_session" } });
  });

  it("keeps every set when two devices write at the same moment, and lands a double finish once", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [], NOW);
    await Promise.all(["Row", "Press", "Deadlift"].map((exercise, i) => applySessionOps(a.client, a.userId, s.id,
      [op("set_add", i + 1, { setId: randomUUID(), exercise })], NOW)));
    const merged = await getSession(a.client, a.userId, s.id);
    expect(merged.sets.map((x) => x.exercise).sort()).toEqual(["Deadlift", "Press", "Row"]);
    expect(merged.rev).toBe(4);

    const finish = op("finish", 30);
    await Promise.all([1, 2, 3].map(() => applySessionOps(a.client, a.userId, s.id, [finish], NOW)));
    expect(await workouts()).toHaveLength(1);
  });

  it("carries a correction of a finished session to its workout", async () => {
    const s = start();
    const { session } = await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    await applySessionOps(a.client, a.userId, s.id,
      [op("details", 60, { baseRev: session.detailsRev, patch: { rpe: 7, endedAt: at(45) } })], NOW);
    const rows = await workouts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rpe: 7, rev: 2, active_kcal: null });
    expect(Date.parse(rows[0].end_time)).toBe(BASE + 45 * 60_000);
  });

  it("a retried correction leaves a newer edit of the workout", async () => {
    const s = start();
    const { session } = await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    const fix = op("details", 60, { baseRev: session.detailsRev, patch: { rpe: 7, startedAt: at(5) } });
    const first = await applySessionOps(a.client, a.userId, s.id, [fix], NOW);
    expect(await workouts()).toMatchObject([{ rpe: 7, rev: 2 }]);
    const { error } = await a.client.from("health_workouts").update({ rpe: 9, rev: 3 })
      .eq("user_id", a.userId).eq("request_id", `training:${s.id}`);
    expect(error).toBeNull();
    const again = await applySessionOps(a.client, a.userId, s.id, [fix], NOW);
    expect(again.session).toEqual(first.session);
    expect(await workouts()).toMatchObject([{ rpe: 9, rev: 3 }]);
  });

  it("a correction the workout cannot take is refused for good and stores nothing; the ones before it stay", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    const { error } = await a.client.from("health_workouts").update({ start_time: at(25), rev: 2 })
      .eq("user_id", a.userId).eq("request_id", `training:${s.id}`);
    expect(error).toBeNull();
    const ops = [op("details", 60, { baseRev: 1, patch: { rpe: 7 } }),
      op("details", 61, { baseRev: 2, patch: { title: "Legs", endedAt: at(20) } })];
    expect(await applySessionOps(a.client, a.userId, s.id, ops, NOW)).toMatchObject({ applied: 1 });
    await expect(applySessionOps(a.client, a.userId, s.id, ops.slice(1), NOW))
      .rejects.toMatchObject({ status: 422, code: "workout_window" });
    expect(await getSession(a.client, a.userId, s.id))
      .toMatchObject({ endedAt: at(30), details: { rpe: 7, title: null }, rev: 3 });
    expect(await workouts()).toMatchObject([{ rpe: 7, title: null, rev: 3 }]);
  });

  it("corrections from several devices at the same moment leave the session and its workout agreed", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    for (let round = 1; round <= 5; round += 1) {
      const results = await Promise.allSettled([null, 7, 8].map((rpe) => applySessionOps(a.client, a.userId, s.id,
        [op("details", 60, { baseRev: round, patch: { rpe } })], NOW)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const { details, detailsRev } = await getSession(a.client, a.userId, s.id);
      expect(detailsRev).toBe(round + 1);
      expect(await workouts()).toMatchObject([{ rpe: details.rpe, rev: round + 1 }]);
    }
  });

  it("different corrections at the same moment all reach the session and the workout", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    const link = (n: number) => op("link_import", 60, { source: "apple_healthkit", externalId: `fixture-${n}`,
      modality: "hiit", startedAt: at(0), endedAt: at(20 + n), tz: "America/New_York" });
    await Promise.all([applySessionOps(a.client, a.userId, s.id, [link(1)], NOW),
      applySessionOps(a.client, a.userId, s.id, [link(2)], NOW),
      applySessionOps(a.client, a.userId, s.id, [op("details", 60, { baseRev: 1, patch: { rpe: 7 } })], NOW)]);
    expect((await getSession(a.client, a.userId, s.id)).imports).toHaveLength(2);
    const [row] = await workouts();
    expect([row.rpe, row.modality, Date.parse(row.end_time)]).toEqual([7, "hiit", Date.parse(at(22))]);
  });

  it("a workout that cannot be written takes the finish back with it", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [], NOW);
    /** The store's own call, with a workout the table refuses. */
    const spoiled = new Proxy(a.client, {
      get: (target, key) => key === "rpc"
        ? (name: string, args: Record<string, unknown>) => target.rpc(name, { ...args,
          p_workout: { ...args.p_workout as Record<string, unknown>, modality: "not a kind" } })
        : Reflect.get(target, key),
    });
    const finish = op("finish", 30);
    await expect(applySessionOps(spoiled, a.userId, s.id, [finish], NOW)).rejects.toThrow("training_sessions store");
    expect([(await getSession(a.client, a.userId, s.id)).status, await workouts()]).toEqual(["active", []]);
    await applySessionOps(a.client, a.userId, s.id, [finish], NOW);
    expect([(await getSession(a.client, a.userId, s.id)).status, (await workouts()).length]).toEqual(["finished", 1]);

    const offline = start(60);
    await expect(createSession(spoiled, a.userId, offline, [op("finish", 90)], NOW)).rejects.toThrow("training_sessions store");
    await expect(getSession(a.client, a.userId, offline.id)).rejects.toMatchObject({ status: 404 });
  });

  it("a linked import gives the landed workout its window, kind and zone", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    await applySessionOps(a.client, a.userId, s.id, [op("link_import", 60, { source: "apple_healthkit",
      externalId: "fixture-watch", modality: "hiit", startedAt: at(2), endedAt: at(29), tz: "America/Chicago" })], NOW);
    const [row] = await workouts();
    expect([row.modality, Date.parse(row.start_time), Date.parse(row.end_time), row.tz, row.rev])
      .toEqual(["hiit", Date.parse(at(2)), Date.parse(at(29)), "America/Chicago", 2]);
  });

  it("a live session with unreadable detail is named, can be discarded and frees the live slot", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [], NOW);
    const { error } = await a.client.from("training_sessions").update({ sets: [{ from: "another version" }] })
      .eq("user_id", a.userId).eq("id", s.id);
    expect(error).toBeNull();
    await expect(getSession(a.client, a.userId, s.id)).rejects.toMatchObject({ status: 409, code: "unreadable" });
    expect(await listSessions(a.client, a.userId)).toMatchObject({ active: null, unreadable: s.id });
    const discard = op("discard", 5);
    for (let i = 0; i < 2; i += 1) {
      expect(await applySessionOps(a.client, a.userId, s.id, [discard], NOW))
        .toMatchObject({ applied: 1, session: { status: "discarded", rev: 2 } });
    }
    expect((await createSession(a.client, a.userId, start(10), [], NOW)).session.status).toBe("active");
  });

  it.each(["Press, overhead", 'Row "strict"', "Curl {21s}", "Pull\\over"])(
    "finds the last performance of %s by its exact name", async (exercise) => {
      const setId = randomUUID();
      const s = start();
      await createSession(a.client, a.userId, s, [
        op("set_add", 1, { setId, exercise, fields: { load: 20, unit: "kg", reps: 8 } }),
        op("set_complete", 2, { setId, baseRev: 1 }), op("finish", 20),
      ], NOW);
      expect(await priorPerformance(a.client, a.userId, exercise, null))
        .toMatchObject({ sessionId: s.id, sets: [{ load: 20, reps: 8 }] });
      expect(await priorPerformance(a.client, a.userId, "Press", null)).toBeNull();
      expect(await priorPerformance(a.client, a.userId, exercise, s.id)).toBeNull();
    });

  it("hides one account's session from another, even when its id is asked for", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [], NOW);
    for (const owner of [b.userId, a.userId]) {
      await expect(getSession(b.client, owner, s.id)).rejects.toMatchObject({ status: 404 });
      await expect(applySessionOps(b.client, owner, s.id, [op("finish", 9)], NOW)).rejects.toMatchObject({ status: 404 });
    }
    expect((await getSession(a.client, a.userId, s.id)).status).toBe("active");
    expect(await workouts(b)).toEqual([]);
  });

  it("another account cannot write a session or a workout through the function", async () => {
    const s = start();
    await createSession(a.client, a.userId, s, [op("finish", 30)], NOW);
    const before = [await getSession(a.client, a.userId, s.id), await workouts()];
    const session = { user_id: a.userId, id: s.id, kind: "lift", origin: "web", tz: "America/New_York", status: "finished",
      started_at: at(0), ended_at: at(30), details_rev: 2, pauses: [], sets: [], imports: [], history: [],
      exercise_keys: [], rev: 2, updated_at: at(60) };
    const call = (args: Record<string, unknown>) => b.client.rpc("store_training_session", args);
    expect(await call({ p_session: session, p_base_rev: 1, p_correction: { rpe: 1 } })).toMatchObject({ data: false, error: null });
    expect(await call({ p_session: { ...session, user_id: b.userId }, p_base_rev: 1, p_correction: { rpe: 1 } }))
      .toMatchObject({ data: false, error: null });
    expect((await call({ p_session: { ...session, id: randomUUID() } })).error?.code).toBe("42501");
    expect([await getSession(a.client, a.userId, s.id), await workouts()]).toEqual(before);
    expect(await workouts(b)).toEqual([]);
  });
});
