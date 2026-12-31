import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { Workout } from "@/lib/health/workouts";
import { defaultStore, loadStore, resetStoreCache, saveStoreFor } from "@/lib/store";
import type { TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op } from "@/tests/fixtures/jados-health/training";
import type { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

export const ACCT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const ACCT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const OTHER_ACCT = "22222222-2222-4222-8222-222222222222";
export const TZ_NY = "America/New_York";
export const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const fetchStub = <T extends (...args: never[]) => unknown>(fn: T) =>
  vi.fn(fn) as unknown as ReturnType<typeof vi.fn<T>> & typeof fetch;
export const makeWorkoutRow = (over: Partial<Workout> = {}): Workout => ({
  id: "w1", modality: "strength", title: null, start: "2026-09-15T21:00:00.000Z", end: "2026-09-15T21:45:00.000Z",
  tz: TZ_NY, activeKcal: 310, distanceM: null, avgHrBpm: null, rpe: null, notes: null, source: "manual", rev: 1, ...over,
});
export const makeSet = (over: Partial<TrainingSet> = {}): TrainingSet => ({
  id: randomUUID(), exercise: "Squat", load: 100, unit: "kg", reps: 5, rpe: null, side: null, group: null,
  suggestion: null, bodyweight: false, done: true,
  doneAt: "2027-03-14T10:20:00.000Z", addedAt: "2027-03-14T10:15:00.000Z", removedAt: null, rev: 1, ...over,
});
export function makeLocalSession(
  over: Omit<Partial<TrainingSession>, "details"> & { details?: Partial<TrainingSession["details"]> } = {},
): LocalTrainingSession {
  const { details, ...rest } = over;
  const session: TrainingSession = {
    id: randomUUID(), kind: "lift", origin: "web", tz: TZ_NY, status: "finished",
    startedAt: "2027-03-14T10:00:00.000Z", endedAt: "2027-03-14T10:45:00.000Z", pauses: [],
    details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null, ...details },
    detailsRev: 1, sets: [], rest: null, history: [], rev: 1, ...rest,
  };
  return { session, sync: "pending", conflicts: [], blocked: null, recorded: session, landed: false };
}
export const makeSummary = (over: Partial<TrainingSummary> = {}): TrainingSummary => ({
  id: randomUUID(), kind: "run", title: "Run",
  startedAt: "2027-03-12T10:00:00.000Z", endedAt: "2027-03-12T10:30:00.000Z", tz: "UTC", ...over,
});
export const pOp = (m: number, t?: number) => op({ type: "pause" }, at(m, t));
export const rOp = (m: number, t?: number) => op({ type: "resume" }, at(m, t));
export const dOp = (m: number) => op({ type: "discard" }, at(m));
export const setAdd = (id: string, ex: string, when: Date, fields?: object) =>
  op({ type: "set_add", setId: id, exercise: ex, ...(fields ? { fields } : {}) }, when);
export const setDone = (id: string, rev: number, when: Date, actual?: object, restSeconds?: number) =>
  op({ type: "set_complete", setId: id, baseRev: rev, ...(actual ? { actual } : {}), ...(restSeconds ? { restSeconds } : {}) }, when);
export const setUpd = (id: string, rev: number, patch: object, when: Date) =>
  op({ type: "set_update", setId: id, baseRev: rev, patch }, when);
export const detOp = (rev: number, patch: object, when: Date) => op({ type: "details", baseRev: rev, patch }, when);
export const finOp = (when: Date, rev?: number, details?: object) =>
  op(rev !== undefined ? { type: "finish", baseRev: rev, details } : { type: "finish" }, when);
export const occupyWorkout = (db: TrainingDb, id: string) => db.insert("health_workouts", USER_ID, {
  user_id: USER_ID, modality: "strength", tz: "UTC", request_id: `training:${id}`,
  start_time: at(-200).toISOString(), end_time: at(-100).toISOString(),
});
export const mockStorageThrow = (method: "getItem" | "setItem", errorName: string) =>
  vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new DOMException(errorName, errorName); });
export function seedTargetsAndSchedule(h: AccountHandle, effectiveFrom: string, start: string, count: number) {
  const activeTargetProfile = {
    id: "rev-1", rev: 1, effectiveFrom, trainingDays: [1, 4],
    rest: { kcal: 2100, protein: 160, carbs: 210, fat: 65 },
    training: { kcal: 2400, protein: 160, carbs: 285, fat: 65 },
  };
  const base = defaultStore();
  saveStoreFor(h, { ...base, settings: { ...base.settings, activeTargetProfile } } as never);
  const scheduleJson = JSON.stringify({ start, count, name: "Strength" });
  writeAccountItem(h, SCHEDULE_KEY, scheduleJson);
  return { activeTargetProfile, scheduleJson, rawStore: readAccountItem(h, "store") };
}
export function expectTargetsAndScheduleUnchanged(h: AccountHandle, s: ReturnType<typeof seedTargetsAndSchedule>) {
  expect([readAccountItem(h, "store"), loadStore().settings.activeTargetProfile, readAccountItem(h, SCHEDULE_KEY)])
    .toEqual([s.rawStore, s.activeTargetProfile, s.scheduleJson]);
  resetStoreCache();
}
