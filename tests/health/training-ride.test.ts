/**
 * First-class ride sessions: shared schema, figures, state machine,
 * POST /api/training/sessions boundary, and production migration up/down SQL checks. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/training/sessions/route";
import {
  applySessionOps, createSession, getSession, listSessions, priorPerformance,
} from "@/lib/server/training-sessions";
import { kindText, recordedLines, titleText } from "@/lib/training/figures";
import {
  SESSION_KINDS, trainingSessionSchema, trainingStartSchema, type TrainingOp,
} from "@/lib/training/schema";
import { activeMs, applyOp, applyOps, landedWorkout, startSession } from "@/lib/training/session";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, refusal, start, ZONE } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

const authState = vi.hoisted(() => ({ userId: "", client: null as unknown }));
vi.mock("@/lib/server/auth", async (original) => ({
  ...await original<typeof import("@/lib/server/auth")>(),
  requireUser: vi.fn(async () => ({ userId: authState.userId, client: authState.client })),
}));
vi.mock("@/lib/server/ratelimit", async (original) => ({
  ...await original<typeof import("@/lib/server/ratelimit")>(),
  enforceRateLimit: vi.fn(async () => undefined),
}));

describe("ride schema, figures and state machine", () => {
  it("recognizes ride in SESSION_KINDS and formats kind/title/recorded lines without run confusion", () => {
    expect(SESSION_KINDS).toEqual(["lift", "run", "ride"]);
    const s = start({ kind: "ride" });
    expect(trainingStartSchema.parse(s).kind).toBe("ride");
    expect(kindText("ride")).toBe("Ride");
    expect(titleText({ kind: "ride", title: null })).toBe("Ride");
    expect(titleText({ kind: "ride", title: "Tempo spin" })).toBe("Tempo spin");

    const done = applyOps(startSession(s, at(0)), [
      op({ type: "finish", baseRev: 1, details: { distanceM: 25_000, rpe: 6 } }, at(60)),
    ], at(60)).session;
    expect(trainingSessionSchema.parse(done)).toEqual(done);
    expect(recordedLines(done, "km")).toEqual([
      expect.stringMatching(/^Time: /),
      "Distance: 25 km",
      "Effort: 6 of 10",
    ]);
  });

  it("supports create, pause, resume, finish, retry and lands one endurance workout with no sets", () => {
    const base = startSession(start({ kind: "ride", title: "Canal loop" }), at(0));
    expect(applyOp(base, op({ type: "set_add", setId: randomUUID(), exercise: "Squat" }, at(1)), at(1)).rejection)
      .toMatchObject({ code: "invalid" });

    const ops: TrainingOp[] = [
      op({ type: "pause" }, at(15)),
      op({ type: "resume" }, at(25)),
      op({ type: "finish", baseRev: 1, details: { distanceM: 18_500, rpe: 7 } }, at(55)),
    ];
    const first = applyOps(base, ops, at(55));
    expect(first).toMatchObject({ applied: 3, rejection: null });
    expect(first.session).toMatchObject({
      kind: "ride",
      status: "finished",
      sets: [],
      details: { title: "Canal loop", distanceM: 18_500, rpe: 7, activeKcal: null },
    });
    expect(activeMs(first.session, at(99))).toBe(45 * 60_000);

    // Retrying every op is a no-op.
    for (const o of ops) {
      expect(applyOp(first.session, o, at(90)).session).toBe(first.session);
    }

    // Landed workout is endurance, active minutes only, with distance preserved and null active_kcal.
    expect(landedWorkout(first.session)).toEqual({
      modality: "endurance",
      title: "Canal loop",
      start_time: at(0).toISOString(),
      end_time: at(45).toISOString(),
      tz: ZONE,
      active_kcal: null,
      distance_m: 18_500,
      rpe: 7,
      notes: null,
    });

    // Ride with unknown distance keeps distance_m null.
    const noDist = applyOps(startSession(start({ kind: "ride" }), at(0)), [op({ type: "finish" }, at(30))], at(30)).session;
    expect(landedWorkout(noDist).distance_m).toBeNull();
  });
});

describe("server store lifecycle for ride sessions", () => {
  let db: TrainingDb;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(200));
    db = new TrainingDb();
    authState.userId = USER_ID;
    authState.client = db.client(USER_ID);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const postStart = (body: unknown) => POST(new Request("http://app.test/api/training/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));

  it("runs create, pause, resume, finish and retry as one ride session and endurance workout distinct from run", async () => {
    const client = db.client(USER_ID);
    const ride = start({ kind: "ride", title: "River ride" });
    const ops: TrainingOp[] = [
      op({ type: "pause" }, at(10)),
      op({ type: "resume" }, at(15)),
      op({ type: "finish", baseRev: 1, details: { distanceM: 22_000, rpe: 6 } }, at(50)),
    ];

    const started = await postStart({ start: ride, ops: [] });
    expect(started.status).toBe(201);
    expect(await refusal(applySessionOps(client, USER_ID, ride.id, [
      op({ type: "set_add", setId: randomUUID(), exercise: "Row" }, at(1)),
    ], at(1)))).toEqual([422, "invalid"]);

    const finished = await applySessionOps(client, USER_ID, ride.id, ops, at(50));
    expect(finished).toMatchObject({ applied: 3, session: { id: ride.id, kind: "ride", status: "finished", sets: [] } });

    // Full start+ops retry and ops retry leave one session and one endurance workout.
    const retriedStart = await createSession(client, USER_ID, ride, ops, at(55));
    expect(retriedStart.session).toEqual(finished.session);
    const retriedOps = await applySessionOps(client, USER_ID, ride.id, ops, at(56));
    expect(retriedOps.session).toEqual(finished.session);
    expect(db.sessions(USER_ID)).toHaveLength(1);
    expect(db.workouts(USER_ID)).toHaveLength(1);
    expect(db.workouts(USER_ID)[0]).toMatchObject({
      request_id: `training:${ride.id}`,
      modality: "endurance",
      title: "River ride",
      distance_m: 22_000,
      rpe: 6,
      active_kcal: null,
      start_time: at(0).toISOString(),
      end_time: at(45).toISOString(),
    });

    // Distinguish ride from a run on the same day.
    const run = start({ kind: "run", startedAt: at(120).toISOString(), title: "Evening run" });
    await createSession(client, USER_ID, run, [
      op({ type: "finish", baseRev: 1, details: { distanceM: 5000 } }, at(150)),
    ], at(150));

    const listed = await listSessions(client, USER_ID);
    expect(listed.active).toBeNull();
    expect(listed.recent.map((r) => [r.id, r.kind])).toEqual([
      [run.id, "run"],
      [ride.id, "ride"],
    ]);

    expect((await getSession(client, USER_ID, ride.id)).kind).toBe("ride");
    expect(await priorPerformance(client, USER_ID, "Row", null)).toBeNull();
  });
});

describe("production migration 20270121090000_jados_training_rides.sql and down script", () => {
  const up = readFileSync("supabase/migrations/20270121090000_jados_training_rides.sql", "utf8").replace(/--.*$/gm, "");
  const down = readFileSync("supabase/migrations/down/20270121090000_jados_training_rides.down.sql", "utf8").replace(/--.*$/gm, "");

  it("idempotently widens only training_sessions kind and distance constraints", () => {
    expect(up).toMatch(/alter table public\.training_sessions drop constraint if exists training_sessions_kind_check;/i);
    expect(up).toMatch(/add constraint training_sessions_kind_check\s+check \(kind in \('lift', 'run', 'ride'\)\)/i);
    expect(up).toMatch(/alter table public\.training_sessions drop constraint if exists training_sessions_lift_distance;/i);
    expect(up).toMatch(/add constraint training_sessions_lift_distance\s+check \(kind in \('run', 'ride'\) or distance_m is null\)/i);
    expect(up).not.toMatch(/create table|drop table|grant |revoke |create policy/i);
  });

  it("down narrows existing ride rows before restoring two-kind constraints", () => {
    expect(down).toMatch(/update public\.training_sessions set kind = 'run' where kind = 'ride';/i);
    expect(down).toMatch(/add constraint training_sessions_kind_check\s+check \(kind in \('lift', 'run'\)\)/i);
    expect(down).toMatch(/add constraint training_sessions_lift_distance\s+check \(kind = 'run' or distance_m is null\)/i);
    expect(down.indexOf("update public.training_sessions")).toBeLessThan(down.indexOf("add constraint training_sessions_kind_check"));
    expect(down).not.toMatch(/drop table|grant |revoke |drop policy/i);
  });
});
