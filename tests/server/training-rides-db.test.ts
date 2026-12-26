/** Live-DB tests for first-class ride sessions (20270121090000_jados_training_rides.sql). */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applySessionOps, createSession, getSession, listSessions } from "@/lib/server/training-sessions";
import { trainingOpSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { createTestUsers, HAS_BRANCH, HAS_DB, resetUser, runSql } from "../helpers/supabase";
import { expectHttpError } from "./_helpers";

const UP_SQL = readFileSync("supabase/migrations/20270121090000_jados_training_rides.sql", "utf8");
const DOWN_SQL = readFileSync("supabase/migrations/down/20270121090000_jados_training_rides.down.sql", "utf8");
const BASE = Date.parse("2027-03-10T16:00:00.000Z");
const at = (m: number) => new Date(BASE + m * 60_000).toISOString();
const NOW = new Date(BASE + 24 * 3_600_000);
const op = (type: string, m: number, rest: Record<string, unknown> = {}): TrainingOp =>
  trainingOpSchema.parse({ opId: randomUUID(), type, at: at(m), ...rest });
const start = (kind: TrainingStart["kind"], m = 0, title: string | null = null): TrainingStart => ({
  id: randomUUID(), kind, origin: "web", tz: "America/Los_Angeles", startedAt: at(m), ...(title === null ? {} : { title }),
});

describe.skipIf(!HAS_DB)("20270121090000_jados_training_rides.sql up/down constraints (rolled back)", () => {
  const userA = "a0000000-0000-4000-8000-00000000c0de";
  const sid = (n: number) => `c1000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
  const attempt = (name: string, id: string, kind: string, dist = "null") =>
    `begin insert into public.training_sessions (user_id, id, kind, origin, tz, status, started_at, ended_at, distance_m)` +
    ` values ('${userA}', '${id}', '${kind}', 'web', 'America/Los_Angeles', 'finished', '2027-03-10T18:00:00Z',` +
    ` '2027-03-10T19:00:00Z', ${dist}); insert into r (v) values ('${name}:allowed');` +
    ` exception when check_violation then insert into r (v) values ('${name}:check'); end;`;
  it("runs up twice idempotently, allows ride with/without distance, blocks lift distance/unknown kinds, and reverses", () => {
    const sql = [
      "begin;", UP_SQL, UP_SQL,
      `insert into auth.users (id, email) values ('${userA}', 'training-rides-sql@meal-companion.test') on conflict (id) do nothing;`,
      "create temp table r (n serial, v text) on commit drop;",
      `do $$ begin ${attempt("ride with distance", sid(1), "ride", "25000")} ${attempt("ride without distance", sid(2), "ride")}` +
        ` ${attempt("run with distance", sid(3), "run", "5000")} ${attempt("lift with distance", sid(4), "lift", "5000")}` +
        ` ${attempt("unknown kind", sid(5), "swim", "1000")} end $$;`,
      DOWN_SQL, `do $$ begin ${attempt("ride after down", sid(6), "ride", "10000")} end $$;`,
      "select 'R:' || v from r order by n;",
      `select 'LEFT:' || count(*) || ':' || count(*) filter (where kind = 'run')` +
        ` from public.training_sessions where user_id = '${userA}';`, "rollback;",
    ].join("\n");
    const out = runSql(sql).split("\n");
    expect(out.filter((l) => l.startsWith("R:")).map((l) => l.slice(2))).toEqual([
      "ride with distance:allowed", "ride without distance:allowed", "run with distance:allowed",
      "lift with distance:check", "unknown kind:check", "ride after down:check",
    ]);
    expect(out.find((l) => l.startsWith("LEFT:"))).toBe("LEFT:3:3");
  });
});

describe.skipIf(!HAS_BRANCH)("first-class rides on Postgres", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };
  beforeAll(async () => ({ a, b } = await createTestUsers()));
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });
  const selectOf = async (t: string, cols: string, order: string) => {
    const { data, error } = await a.client.from(t).select(cols).eq("user_id", a.userId).order(order);
    if (error) throw error; return (data ?? []) as unknown as Record<string, unknown>[];
  };
  const workoutsOf = () => selectOf("health_workouts",
    "id, request_id, modality, title, start_time, end_time, tz, active_kcal, distance_m, rpe, rev, deleted_at", "start_time");
  const sessionRowsOf = () => selectOf("training_sessions", "id, kind, status, distance_m, sets, rev", "started_at");
  it("runs create, pause, resume, finish and retry as one ride session and endurance workout, distinct from run", async () => {
    const ride = start("ride", 0, "Morning ride");
    await createSession(a.client, a.userId, ride, [], NOW);
    const bad = [op("set_add", 1, { setId: randomUUID(), exercise: "Squat" })];
    await expectHttpError(applySessionOps(a.client, a.userId, ride.id, bad, NOW), 422, "invalid");
    const ops = [op("pause", 10), op("resume", 15), op("finish", 45, { baseRev: 1, details: { distanceM: 18_500, rpe: 6 } })];
    const finished = await applySessionOps(a.client, a.userId, ride.id, ops, NOW);
    expect(finished).toMatchObject({ applied: 3, session: { id: ride.id, kind: "ride", status: "finished", endedAt: at(45),
      sets: [], details: { title: "Morning ride", distanceM: 18_500, rpe: 6, activeKcal: null } } });
    expect((await createSession(a.client, a.userId, ride, ops, NOW)).session).toEqual(finished.session);
    expect((await applySessionOps(a.client, a.userId, ride.id, ops, NOW)).session).toEqual(finished.session);
    const [sessions, workouts] = [await sessionRowsOf(), await workoutsOf()];
    expect([sessions.length, workouts.length]).toEqual([1, 1]);
    expect(sessions[0]).toMatchObject({ id: ride.id, kind: "ride", status: "finished", sets: [] });
    expect(workouts[0]).toMatchObject({ request_id: `training:${ride.id}`, modality: "endurance", title: "Morning ride",
      tz: "America/Los_Angeles", active_kcal: null, rpe: 6, rev: 1, deleted_at: null });
    expect([Number(sessions[0].distance_m), Number(workouts[0].distance_m)]).toEqual([18_500, 18_500]);
    expect(Date.parse(String(workouts[0].end_time)) - Date.parse(String(workouts[0].start_time))).toBe(40 * 60_000);
    const run = start("run", 90, "Evening run");
    await createSession(a.client, a.userId, run, [op("finish", 120, { baseRev: 1, details: { distanceM: 5000 } })], NOW);
    const listed = await listSessions(a.client, a.userId);
    expect([listed.active, listed.recent.map((r) => [r.id, r.kind, r.title])])
      .toEqual([null, [[run.id, "run", "Evening run"], [ride.id, "ride", "Morning ride"]]]);
    const detailed = await listSessions(a.client, a.userId, { detail: true });
    expect(detailed.recent.map((r) => [r.kind, r.minutes, r.distanceM, r.lifts])).toEqual([["run", 30, 5000, []], ["ride", 40, 18_500, []]]);
    const fix = [op("details", 130, { baseRev: finished.session.detailsRev, patch: { distanceM: 19_200 } })];
    await applySessionOps(a.client, a.userId, ride.id, fix, NOW);
    const afterFix = await workoutsOf();
    expect([afterFix.length, Number(afterFix[0].distance_m), afterFix[0].rev, Number(afterFix[1].distance_m), afterFix[1].rev])
      .toEqual([2, 19_200, 2, 5000, 1]);
    await expectHttpError(getSession(b.client, b.userId, ride.id), 404, "session_not_found");
    await expectHttpError(applySessionOps(b.client, b.userId, ride.id,
      [op("details", 135, { baseRev: 3, patch: { rpe: 9 } })], NOW), 404, "session_not_found");
    expect((await listSessions(b.client, b.userId)).recent).toEqual([]);
  });
});
