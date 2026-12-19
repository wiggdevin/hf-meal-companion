import { beforeEach, vi } from "vitest";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { getSessionImportLink, linkSessionImport, unlinkSessionImport } from "@/lib/server/training-import-links";
import {
  applySessionOps, createSession, getSession, listSessions, priorPerformance,
} from "@/lib/server/training-sessions";
import { listWorkouts } from "@/lib/server/workouts";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, liquid, op, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

export function trainingDb() {
  const ctx = { db: null as unknown as TrainingDb };
  beforeEach(() => { ctx.db = new TrainingDb(); });
  const mine = () => ctx.db.client(USER_ID);
  const send = (id: string, ops: TrainingOp[], now: Date) => applySessionOps(mine(), USER_ID, id, ops, now);
  const create = (s: TrainingStart, ops: TrainingOp[] = [], now = at(0)) => createSession(mine(), USER_ID, s, ops, now);
  const workoutsOn = (date = DAY) => listWorkouts(mine(), USER_ID, date, date);
  const exercise = (workouts: Workout[], date = DAY) => liquid(workouts, date).exercise;
  const finish = async (ops: TrainingOp[] = [op({ type: "finish" }, at(60))], over: Partial<TrainingStart> = {}, now = at(600)) => {
    const s = start(over);
    await create(s, ops, now);
    return s.id;
  };
  const dayOf = async (date = DAY) => {
    const workouts = await workoutsOn(date);
    const { sessions, minutes, kcal } = summarizeWorkouts(workouts);
    const ex = exercise(workouts, date);
    return { week: [sessions, minutes, kcal], liquid: [ex.sessions, ex.minutes, ex.addedKcal] };
  };
  const watch = (from: Date, to: Date, over: { vendorId?: string; activeKcal?: number | null; modality?: string; tz?: string } = {}) =>
    ctx.db.importWorkout(USER_ID, {
      vendorId: over.vendorId ?? "FIXTURE-WK-05A", modality: "strength", activeKcal: 320,
      start: from.toISOString(), end: to.toISOString(), ...over,
    });
  return {
    get db() { return ctx.db; },
    reset: () => { ctx.db = new TrainingDb(); },
    mine, send, create, workoutsOn, exercise, finish, dayOf, watch,
    get: (id: string) => getSession(mine(), USER_ID, id),
    list: () => listSessions(mine(), USER_ID),
    prior: (ex: string, excl: string | null = null) => priorPerformance(mine(), USER_ID, ex, excl),
    link: (sid: string, wid: string, req: string) => linkSessionImport(mine(), USER_ID, sid, wid, req),
    unlink: (sid: string, wid: string, req: string) => unlinkSessionImport(mine(), USER_ID, sid, wid, req),
    linkView: (sid: string) => getSessionImportLink(mine(), USER_ID, sid),
    finishedLift: () => finish([op({ type: "finish" }, at(60))], {}, at(60)),
    sess: () => ctx.db.sessions(USER_ID),
    wk: () => ctx.db.workouts(USER_ID),
    snap: () => JSON.stringify(ctx.db.tables),
    failNext: (table: string, code: string, message: string) => ctx.db.failNextWrite.push({ table, error: { code, message } }),
  };
}
export const quietErrors = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
