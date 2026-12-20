/**
 * First-class ride sessions: schema, figures, state machine, POST route, and migration SQL checks.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/training/sessions/route";
import { applySessionOps, createSession, getSession, listSessions, priorPerformance } from "@/lib/server/training-sessions";
import { kindText, recordedLines, titleText } from "@/lib/training/figures";
import { SESSION_KINDS, trainingSessionSchema, trainingStartSchema } from "@/lib/training/schema";
import { activeMs, applyOp, applyOps, landedWorkout, startSession } from "@/lib/training/session";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, refusal, start, ZONE } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";
import { finOp, pOp, rOp, setAdd } from "./_training_fixtures";

const authState = vi.hoisted(() => ({ userId: "", client: null as unknown }));
vi.mock("@/lib/server/auth", async (original) => ({
  ...await original<typeof import("@/lib/server/auth")>(),
  requireUser: vi.fn(async () => ({ userId: authState.userId, client: authState.client })),
}));
vi.mock("@/lib/server/ratelimit", async (original) => ({
  ...await original<typeof import("@/lib/server/ratelimit")>(),
  enforceRateLimit: vi.fn(async () => undefined),
}));

describe("ride sessions and migration", () => {
  let db: TrainingDb;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at(200));
    db = new TrainingDb(); authState.userId = USER_ID; authState.client = db.client(USER_ID);
  });
  afterEach(() => { vi.useRealTimers(); });

  it("handles ride schema, figures, state machine, idempotent retries, and endurance workout landing", () => {
    const s = start({ kind: "ride" });
    expect([SESSION_KINDS, trainingStartSchema.parse(s).kind, kindText("ride"),
      titleText({ kind: "ride", title: null }), titleText({ kind: "ride", title: "Tempo spin" })])
      .toEqual([["lift", "run", "ride"], "ride", "Ride", "Ride", "Tempo spin"]);
    const done = applyOps(startSession(s, at(0)), [finOp(at(60), 1, { distanceM: 25_000, rpe: 6 })], at(60)).session;
    expect([trainingSessionSchema.parse(done), recordedLines(done, "km")])
      .toEqual([done, [expect.stringMatching(/^Time: /), "Distance: 25 km", "Effort: 6 of 10"]]);
    const base = startSession(start({ kind: "ride", title: "Canal loop" }), at(0));
    expect(applyOp(base, setAdd(randomUUID(), "Squat", at(1)), at(1)).rejection).toMatchObject({ code: "invalid" });
    const ops = [pOp(15), rOp(25), finOp(at(55), 1, { distanceM: 18_500, rpe: 7 })];
    const first = applyOps(base, ops, at(55));
    expect([first.applied, first.rejection, first.session, activeMs(first.session, at(99))]).toEqual([3, null,
      expect.objectContaining({ kind: "ride", status: "finished", sets: [],
        details: expect.objectContaining({ title: "Canal loop", distanceM: 18_500, rpe: 7, activeKcal: null }) }), 45 * 60_000]);
    for (const o of ops) expect(applyOp(first.session, o, at(90)).session).toBe(first.session);
    expect(landedWorkout(first.session)).toEqual({ modality: "endurance", title: "Canal loop", tz: ZONE,
      start_time: at(0).toISOString(), end_time: at(45).toISOString(), active_kcal: null,
      distance_m: 18_500, rpe: 7, notes: null });
    const noDist = applyOps(startSession(start({ kind: "ride" }), at(0)), [finOp(at(30))], at(30)).session;
    expect(landedWorkout(noDist).distance_m).toBeNull();
  });

  it("persists ride lifecycle via POST/server store distinct from run", async () => {
    const [client, ride] = [db.client(USER_ID), start({ kind: "ride", title: "River ride" })];
    const ops = [pOp(10), rOp(15), finOp(at(50), 1, { distanceM: 22_000, rpe: 6 })];
    const res = await POST(new Request("http://app.test/api/training/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ start: ride, ops: [] }),
    }));
    expect([res.status, await refusal(applySessionOps(client, USER_ID, ride.id, [setAdd(randomUUID(), "Row", at(1))], at(1)))])
      .toEqual([201, [422, "invalid"]]);
    const fin = await applySessionOps(client, USER_ID, ride.id, ops, at(50));
    expect([fin.applied, fin.session.kind, fin.session.status, fin.session.sets,
      (await createSession(client, USER_ID, ride, ops, at(55))).session,
      (await applySessionOps(client, USER_ID, ride.id, ops, at(56))).session, db.sessions(USER_ID).length, db.workouts(USER_ID).length])
      .toEqual([3, "ride", "finished", [], fin.session, fin.session, 1, 1]);
    expect(db.workouts(USER_ID)[0]).toMatchObject({ request_id: `training:${ride.id}`, modality: "endurance", title: "River ride",
      distance_m: 22_000, rpe: 6, active_kcal: null, start_time: at(0).toISOString(), end_time: at(45).toISOString() });
    const run = start({ kind: "run", startedAt: at(120).toISOString(), title: "Evening run" });
    await createSession(client, USER_ID, run, [finOp(at(150), 1, { distanceM: 5000 })], at(150));
    const listed = await listSessions(client, USER_ID);
    expect([listed.active, listed.recent.map((r) => [r.id, r.kind]), (await getSession(client, USER_ID, ride.id)).kind,
      await priorPerformance(client, USER_ID, "Row", null)]).toEqual([null, [[run.id, "run"], [ride.id, "ride"]], "ride", null]);
  });
  it("widens constraints idempotently up and narrows ride rows first down", () => {
    const [up, down] = ["20270121090000_jados_training_rides.sql", "down/20270121090000_jados_training_rides.down.sql"]
      .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8").replace(/--.*$/gm, ""));
    for (const re of [/alter table public\.training_sessions drop constraint if exists training_sessions_kind_check;/i,
      /add constraint training_sessions_kind_check\s+check \(kind in \('lift', 'run', 'ride'\)\)/i,
      /alter table public\.training_sessions drop constraint if exists training_sessions_lift_distance;/i,
      /add constraint training_sessions_lift_distance\s+check \(kind in \('run', 'ride'\) or distance_m is null\)/i]) {
      expect(up).toMatch(re);
    }
    for (const re of [/update public\.training_sessions set kind = 'run' where kind = 'ride';/i,
      /add constraint training_sessions_kind_check\s+check \(kind in \('lift', 'run'\)\)/i,
      /add constraint training_sessions_lift_distance\s+check \(kind = 'run' or distance_m is null\)/i]) expect(down).toMatch(re);
    expect(up).not.toMatch(/create table|drop table|grant |revoke |create policy/i);
    expect(down).not.toMatch(/drop table|grant |revoke |drop policy/i);
    expect(down.indexOf("update public.training_sessions")).toBeLessThan(down.indexOf("add constraint training_sessions_kind_check"));
  });
});
