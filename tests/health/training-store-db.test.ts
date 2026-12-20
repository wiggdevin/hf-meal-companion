/** Training session store (JADOS 05a) against real PostgREST/Postgres, signed in as the user. */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applySessionOps, createSession, getSession, listSessions, priorPerformance } from "@/lib/server/training-sessions";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { trainingClock } from "./_migrations_harness";

const { BASE, NOW, at, op, start } = trainingClock("2027-03-08T15:00:00.000Z");

describe.skipIf(!HAS_BRANCH)("the training session store on a real database", () => {
  let a: { client: SupabaseClient; userId: string }, b: { client: SupabaseClient; userId: string };
  beforeAll(async () => { ({ a, b } = await createTestUsers()); });
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });
  const create = (s: TrainingStart, ops: TrainingOp[] = [], c = a.client) => createSession(c, a.userId, s, ops, NOW);
  const apply = (id: string, ops: TrainingOp[], c = a.client) => applySessionOps(c, a.userId, id, ops, NOW);
  const get = (id: string) => getSession(a.client, a.userId, id), list = () => listSessions(a.client, a.userId);
  const prior = (ex: string, exclude: string | null = null) => priorPerformance(a.client, a.userId, ex, exclude);
  const finished = async (endMin = 30) => { const s = start(); return { s, ...(await create(s, [op("finish", endMin)])) }; };
  const workouts = async (who = a) => {
    const { data, error } = await who.client.from("health_workouts")
      .select("request_id, modality, start_time, end_time, tz, active_kcal, rpe, title, rev, deleted_at").eq("user_id", who.userId);
    if (error) throw error; return data;
  };
  const patchW = async (id: string, patch: Record<string, unknown>) =>
    expect((await a.client.from("health_workouts").update(patch).eq("user_id", a.userId)
      .eq("request_id", `training:${id}`)).error).toBeNull();

  it("lands one workout for full lifecycle and arbitrates concurrent starts/sets/finishes", async () => {
    const [s, setId] = [start(), randomUUID()];
    const ops = [op("set_add", 1, { setId, exercise: "Back squat", fields: { load: 60, unit: "kg", reps: 5 } }),
      op("set_complete", 3, { setId, baseRev: 1, restSeconds: 90 }), op("pause", 10), op("resume", 15), op("finish", 40)];
    await create(s); const first = await apply(s.id, ops);
    expect([first.applied, first.session.status, first.session.endedAt, (await create(s, ops)).session])
      .toEqual([5, "finished", at(40), first.session]);
    const [w] = await workouts();
    expect([w, Date.parse(w.start_time)]).toEqual([
      expect.objectContaining({ request_id: `training:${s.id}`, active_kcal: null, rpe: null, rev: 1 }), BASE]);
    expect(await list()).toMatchObject({ active: null, recent: [{ id: s.id }] });
    await resetUser(a.userId);
    const starts = await Promise.allSettled([start(), start(1)].map((x) => create(x)));
    expect([starts.filter((r) => r.status === "fulfilled").length, starts.find((r) => r.status === "rejected")])
      .toEqual([1, expect.objectContaining({ reason: expect.objectContaining({ status: 409, code: "active_session" }) })]);
    await resetUser(a.userId);
    const s2 = start(); await create(s2);
    await Promise.all(["Row", "Press", "Deadlift"].map((exercise, i) =>
      apply(s2.id, [op("set_add", i + 1, { setId: randomUUID(), exercise })])));
    const merged = await get(s2.id);
    expect([merged.sets.map((x) => x.exercise).sort(), merged.rev]).toEqual([["Deadlift", "Press", "Row"], 4]);
    const finish = op("finish", 30); await Promise.all([1, 2, 3].map(() => apply(s2.id, [finish])));
    expect(await workouts()).toHaveLength(1);
  });
  it("handles corrections, retries, atomic bad windows, concurrent edits, and sequential batches", async () => {
    const { s, session } = await finished();
    const fix = op("details", 60, { baseRev: session.detailsRev, patch: { rpe: 7, endedAt: at(45), startedAt: at(5) } });
    const first = await apply(s.id, [fix]); const [row] = await workouts();
    expect([row, Date.parse(row.end_time)]).toEqual([expect.objectContaining({ rpe: 7, rev: 2, active_kcal: null }), BASE + 45 * 60_000]);
    await patchW(s.id, { rpe: 9, rev: 3 });
    expect([(await apply(s.id, [fix])).session, await workouts()]).toEqual([first.session, [expect.objectContaining({ rpe: 9, rev: 3 })]]);
    await resetUser(a.userId);
    const s2 = (await finished()).s; await patchW(s2.id, { start_time: at(25), rev: 2 });
    const ops = [op("details", 60, { baseRev: 1, patch: { rpe: 7 } }),
      op("details", 61, { baseRev: 2, patch: { title: "Legs", endedAt: at(20) } })];
    expect(await apply(s2.id, ops)).toMatchObject({ applied: 1 });
    await expect(apply(s2.id, ops.slice(1))).rejects.toMatchObject({ status: 422, code: "workout_window" });
    expect([await get(s2.id), await workouts()]).toMatchObject([
      { endedAt: at(30), details: { rpe: 7, title: null }, rev: 3 }, [{ rpe: 7, title: null, rev: 3 }]]);
    await resetUser(a.userId);
    const s3 = (await finished()).s;
    for (let r = 1; r <= 5; r += 1) {
      const res = await Promise.allSettled([null, 7, 8].map((rpe) =>
        apply(s3.id, [op("details", 60, { baseRev: r, patch: { rpe } })])));
      expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const { details, detailsRev } = await get(s3.id);
      expect([detailsRev, await workouts()]).toEqual([r + 1, [expect.objectContaining({ rpe: details.rpe, rev: r + 1 })]]);
    }
    await resetUser(a.userId);
    const s4 = (await finished(60)).s; await patchW(s4.id, { start_time: at(50), rev: 2 });
    const end = (min: number, baseRev: number) => op("details", 70, { baseRev, patch: { endedAt: at(min) } });
    await expect(apply(s4.id, [end(40, 1), end(60, 2)])).rejects.toMatchObject({ status: 422, code: "workout_window" });
    expect([await workouts(), await apply(s4.id, [end(55, 1), end(58, 2)])]).toMatchObject([[{ rev: 2 }], { applied: 2 }]);
    const [r4] = await workouts();
    expect([Date.parse(r4.start_time), Date.parse(r4.end_time), r4.rev]).toEqual([Date.parse(at(50)), Date.parse(at(58)), 4]);
  });
  it("rolls back failed writes, refuses colliding request ids, and discards unreadable sessions", async () => {
    const s = start(); await create(s);
    const spoiled = new Proxy(a.client, { get: (target, key) => key === "rpc"
      ? (n: string, args: Record<string, unknown>) => target.rpc(n,
        { ...args, p_workout: { ...(args.p_workout as Record<string, unknown>), modality: "not a kind" } })
      : Reflect.get(target, key) });
    const finish = op("finish", 30);
    await expect(apply(s.id, [finish], spoiled)).rejects.toThrow("training_sessions store");
    expect([(await get(s.id)).status, await workouts()]).toEqual(["active", []]);
    await apply(s.id, [finish]); expect([(await get(s.id)).status, (await workouts()).length]).toEqual(["finished", 1]);
    const offline = start(60);
    await expect(create(offline, [op("finish", 90)], spoiled)).rejects.toThrow("training_sessions store");
    await expect(get(offline.id)).rejects.toMatchObject({ status: 404 });
    await resetUser(a.userId);
    const s2 = start(); await create(s2);
    expect((await a.client.from("health_workouts").insert({ user_id: a.userId, request_id: `training:${s2.id}`,
      modality: "hiit", start_time: at(-200), end_time: at(-100), tz: "UTC" })).error).toBeNull();
    const ops = [op("set_add", 1, { setId: randomUUID(), exercise: "Row" }), op("finish", 30)];
    expect(await apply(s2.id, ops)).toMatchObject({ applied: 1 });
    await expect(apply(s2.id, ops.slice(1))).rejects.toMatchObject({ status: 409, code: "workout_taken" });
    expect([await get(s2.id), (await workouts()).find((w) => w.request_id === `training:${s2.id}`)])
      .toMatchObject([{ status: "active", rev: 2, sets: [{ exercise: "Row" }] }, { modality: "hiit", rev: 1 }]);
    await resetUser(a.userId);
    const s3 = start(); await create(s3);
    expect((await a.client.from("training_sessions").update({ sets: [{ from: "another version" }] })
      .eq("user_id", a.userId).eq("id", s3.id)).error).toBeNull();
    await expect(get(s3.id)).rejects.toMatchObject({ status: 409, code: "unreadable" });
    expect(await list()).toMatchObject({ active: null, unreadable: s3.id });
    for (let i = 0; i < 2; i += 1) {
      expect(await apply(s3.id, [op("discard", 5)])).toMatchObject({ applied: 1, session: { status: "discarded", rev: 2 } });
    }
    expect((await create(start(10))).session.status).toBe("active");
  });

  it("finds last exercise by exact name and hides sessions across accounts", async () => {
    for (const ex of ["Press, overhead", 'Row "strict"', "Curl {21s}", "Pull\\over"]) {
      const [s, setId] = [start(), randomUUID()];
      await create(s, [op("set_add", 1, { setId, exercise: ex, fields: { load: 20, unit: "kg", reps: 8 } }),
        op("set_complete", 2, { setId, baseRev: 1 }), op("finish", 20)]);
      expect(await prior(ex)).toMatchObject({ sessionId: s.id, sets: [{ load: 20, reps: 8 }] });
      expect([await prior("Press"), await prior(ex, s.id)]).toEqual([null, null]);
      await resetUser(a.userId);
    }
    const s = start();
    await create(s);
    for (const owner of [b.userId, a.userId]) {
      await expect(getSession(b.client, owner, s.id)).rejects.toMatchObject({ status: 404 });
      await expect(applySessionOps(b.client, owner, s.id, [op("finish", 9)], NOW)).rejects.toMatchObject({ status: 404 });
    }
    expect([(await get(s.id)).status, await workouts(b)]).toEqual(["active", []]);
  });

  it("another account cannot write a session or a workout through the function", async () => {
    const { s } = await finished();
    const { data: stored, error } = await a.client.from("training_sessions").select("*")
      .eq("user_id", a.userId).eq("id", s.id).single();
    expect(error).toBeNull();
    const before = [await get(s.id), await workouts()];
    const change = { p_session: { ...stored, rpe: 1, rev: stored.rev + 1 }, p_base_rev: stored.rev, p_correction: { rpe: 1 } };
    const workout = { modality: "strength", start_time: at(0), end_time: at(30), tz: "UTC" };
    const call = (who: SupabaseClient, args: Record<string, unknown>) => who.rpc("store_training_session", args);
    expect(await call(b.client, change)).toMatchObject({ data: false, error: null });
    expect(await call(b.client, { ...change, p_session: { ...change.p_session, user_id: b.userId } }))
      .toMatchObject({ data: false, error: null });
    expect((await call(b.client, { p_session: { ...stored, id: randomUUID() }, p_workout: workout })).error?.code).toBe("42501");
    expect([await get(s.id), await workouts(), await workouts(b)]).toEqual([...before, []]);
    expect(await call(a.client, change)).toMatchObject({ data: true, error: null });
    expect(await workouts()).toMatchObject([{ rpe: 1, rev: 2 }]);
  });
});
