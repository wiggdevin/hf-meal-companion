/**
 * Live-DB tests for first-class ride sessions on the isolated Craft prototype database
 * (scripts/readiness/craft-rides.sql + lib/server/training-sessions.ts + lib/server/prototype-day.ts).
 * Gated on HAS_BRANCH && CRAFT_PROTOTYPE_DB === "1" (and HAS_DB for the rolled-back SQL check).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { prototypeDay } from "@/lib/server/prototype-day";
import {
  applySessionOps, createSession, getSession, listSessions, sessionsOnDate,
} from "@/lib/server/training-sessions";
import { trainingOpSchema, type TrainingOp, type TrainingStart } from "@/lib/training/schema";
import { createTestUsers, HAS_BRANCH, HAS_DB, resetUser, runSql } from "../helpers/supabase";

const HAS_PROTOTYPE_DB = HAS_BRANCH && process.env.CRAFT_PROTOTYPE_DB === "1";
const HAS_PROTOTYPE_SQL = HAS_DB && process.env.CRAFT_PROTOTYPE_DB === "1";

const BASE = Date.parse("2027-03-10T16:00:00.000Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();
const NOW = new Date(BASE + 24 * 3_600_000);
const DAY = "2027-03-10";

const op = (type: string, minutes: number, rest: Record<string, unknown> = {}): TrainingOp =>
  trainingOpSchema.parse({ opId: randomUUID(), type, at: at(minutes), ...rest });

const start = (kind: TrainingStart["kind"], minutes = 0, title: string | null = null): TrainingStart => ({
  id: randomUUID(),
  kind,
  origin: "web",
  tz: "America/Los_Angeles",
  startedAt: at(minutes),
  ...(title === null ? {} : { title }),
});

function stubDemoEnv() {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:57321");
}

async function expectHttpError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  try {
    await promise;
    throw new Error(`expected HttpError(${status}, ${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(status);
    expect((err as HttpError).code).toBe(code);
  }
}

describe.skipIf(!HAS_PROTOTYPE_SQL)("craft-rides.sql idempotency and constraints (rolled back)", () => {
  const rawSql = readFileSync("scripts/readiness/craft-rides.sql", "utf8");
  const sqlBody = rawSql.replace(/^\s*begin;\s*$/gim, "").replace(/^\s*commit;\s*$/gim, "");
  const userA = "a0000000-0000-4000-8000-00000000c0de";
  const sid = (n: number) => `c1000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
  const endTs = "'2027-03-10T19:00:00Z'";

  const insertRow = (id: string, kind: string, distance = "null") =>
    `insert into public.training_sessions (user_id, id, kind, origin, tz, status, started_at, ended_at, distance_m)
     values ('${userA}', '${id}', '${kind}', 'web', 'America/Los_Angeles', 'finished', '2027-03-10T18:00:00Z', ${endTs}, ${distance});`;

  const attempt = (name: string, statement: string) => `
    begin
      ${statement}
      insert into r (v) values ('${name}:allowed');
    exception
      when check_violation then insert into r (v) values ('${name}:check');
    end;`;

  it("can run twice idempotently, permits ride with or without distance, and keeps lift distance and unknown kinds blocked", () => {
    const sql = [
      "begin;",
      sqlBody,
      sqlBody,
      `insert into auth.users (id, email) values ('${userA}', 'craft-rides-sql@meal-companion.test') on conflict (id) do nothing;`,
      "create temp table r (n serial, v text) on commit drop;",
      `do $$ begin
        ${attempt("ride with distance", insertRow(sid(1), "ride", "25000"))}
        ${attempt("ride without distance", insertRow(sid(2), "ride", "null"))}
        ${attempt("run with distance", insertRow(sid(3), "run", "5000"))}
        ${attempt("lift with distance", insertRow(sid(4), "lift", "5000"))}
        ${attempt("unknown kind", insertRow(sid(5), "swim", "1000"))}
      end $$;`,
      "select 'R:' || v from r order by n;",
      "rollback;",
    ].join("\n");

    const lines = runSql(sql).split("\n").filter((l) => l.startsWith("R:")).map((l) => l.slice(2));
    expect(lines).toEqual([
      "ride with distance:allowed",
      "ride without distance:allowed",
      "run with distance:allowed",
      "lift with distance:check",
      "unknown kind:check",
    ]);
  });
});

describe.skipIf(!HAS_PROTOTYPE_DB)("first-class rides on the live prototype database", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };

  beforeAll(async () => {
    ({ a, b } = await createTestUsers());
  });

  beforeEach(async () => {
    await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
  });

  async function workoutsOf(who = a) {
    const { data, error } = await who.client
      .from("health_workouts")
      .select("request_id, modality, title, start_time, end_time, tz, distance_m, active_kcal, rpe, rev, deleted_at")
      .eq("user_id", who.userId)
      .order("start_time");
    if (error) throw error;
    return data ?? [];
  }

  async function sessionRowsOf(who = a) {
    const { data, error } = await who.client
      .from("training_sessions")
      .select("id, kind, status, distance_m, sets, rev")
      .eq("user_id", who.userId)
      .order("started_at");
    if (error) throw error;
    return data ?? [];
  }

  it("refuses ride starts outside demo mode and writes nothing", async () => {
    await expectHttpError(createSession(a.client, a.userId, start("ride"), [], NOW), 400, "bad_request");
    expect(await sessionRowsOf()).toEqual([]);
    expect(await workoutsOf()).toEqual([]);
  });

  it("runs create, pause, resume, finish and retry as one ride session and endurance workout, with no sets and distinct from run", async () => {
    stubDemoEnv();

    const ride = start("ride", 0, "Morning ride");
    await createSession(a.client, a.userId, ride, [], NOW);

    // Sets are refused on a ride.
    await expectHttpError(
      applySessionOps(a.client, a.userId, ride.id, [op("set_add", 1, { setId: randomUUID(), exercise: "Squat" })], NOW),
      422,
      "invalid",
    );

    const ops = [
      op("pause", 10),
      op("resume", 15),
      op("finish", 45, { baseRev: 1, details: { distanceM: 18_500, rpe: 6 } }),
    ];
    const finished = await applySessionOps(a.client, a.userId, ride.id, ops, NOW);
    expect(finished).toMatchObject({
      applied: 3,
      session: {
        id: ride.id,
        kind: "ride",
        status: "finished",
        endedAt: at(45),
        sets: [],
        details: { title: "Morning ride", distanceM: 18_500, rpe: 6, activeKcal: null },
      },
    });

    // Full create+ops retry and ops retry leave one session and one endurance workout.
    const retriedStart = await createSession(a.client, a.userId, ride, ops, NOW);
    expect(retriedStart.session).toEqual(finished.session);
    const retriedOps = await applySessionOps(a.client, a.userId, ride.id, ops, NOW);
    expect(retriedOps.session).toEqual(finished.session);

    const sessions = await sessionRowsOf();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: ride.id, kind: "ride", status: "finished", sets: [] });
    expect(Number(sessions[0].distance_m)).toBe(18_500);

    const workouts = await workoutsOf();
    expect(workouts).toHaveLength(1);
    expect(workouts[0]).toMatchObject({
      request_id: `training:${ride.id}`,
      modality: "endurance",
      title: "Morning ride",
      tz: "America/Los_Angeles",
      active_kcal: null,
      rpe: 6,
      rev: 1,
      deleted_at: null,
    });
    expect(Number(workouts[0].distance_m)).toBe(18_500);
    // 45 elapsed minus 5 paused = 40 active minutes.
    expect(Date.parse(workouts[0].end_time) - Date.parse(workouts[0].start_time)).toBe(40 * 60_000);

    // Add a run on the same local day and verify ride vs run stay distinct across list, date and prototypeDay reads.
    const run = start("run", 90, "Evening run");
    await createSession(a.client, a.userId, run, [
      op("finish", 120, { baseRev: 1, details: { distanceM: 5000 } }),
    ], NOW);

    const listed = await listSessions(a.client, a.userId);
    expect(listed.active).toBeNull();
    expect(listed.recent.map((r) => [r.id, r.kind, r.title])).toEqual([
      [run.id, "run", "Evening run"],
      [ride.id, "ride", "Morning ride"],
    ]);

    const onDay = await sessionsOnDate(a.client, a.userId, DAY);
    expect(onDay.unreadable).toEqual([]);
    expect(onDay.sessions.map((s) => [s.id, s.kind, s.sets.length, s.details.distanceM])).toEqual([
      [ride.id, "ride", 0, 18_500],
      [run.id, "run", 0, 5000],
    ]);

    const day = await prototypeDay(a.client, a.userId, DAY);
    expect(day.training.sessions.map((s) => [s.id, s.kind, s.sets.length, s.distanceM])).toEqual([
      [ride.id, "ride", 0, 18_500],
      [run.id, "run", 0, 5000],
    ]);

    // Post-finish distance correction reaches only the ride's workout.
    await applySessionOps(
      a.client, a.userId, ride.id,
      [op("details", 130, { baseRev: finished.session.detailsRev, patch: { distanceM: 19_200 } })],
      NOW,
    );
    const afterFix = await workoutsOf();
    expect(afterFix).toHaveLength(2);
    expect(Number(afterFix[0].distance_m)).toBe(19_200);
    expect(afterFix[0].rev).toBe(2);
    expect(Number(afterFix[1].distance_m)).toBe(5000);
    expect(afterFix[1].rev).toBe(1);

    // Account B cannot read or mutate Account A's ride.
    await expectHttpError(getSession(b.client, b.userId, ride.id), 404, "session_not_found");
    await expectHttpError(
      applySessionOps(b.client, b.userId, ride.id, [op("details", 135, { baseRev: 3, patch: { rpe: 9 } })], NOW),
      404,
      "session_not_found",
    );
    expect((await listSessions(b.client, b.userId)).recent).toEqual([]);
    expect((await prototypeDay(b.client, b.userId, DAY)).training.sessions).toEqual([]);
  });
});
