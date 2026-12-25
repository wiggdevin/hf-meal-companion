import { describe, expect, it, vi } from "vitest";
import { workoutCreateSchema } from "@/lib/health/workouts";
import { createWorkout, updateWorkout } from "@/lib/server/workouts";
import { ACCT_A as USER_ID } from "./_training_fixtures";

const INPUT = {
  modality: "strength" as const, title: "Upper A", start: "2026-09-15T17:00:00Z", end: "2026-09-15T17:45:00Z",
  tz: "UTC", activeKcal: 280, rpe: 7, notes: "Felt solid", requestId: "req-workout-1",
};
const ROW = {
  id: "w-1", source_id: null, modality: "strength", title: "Upper A",
  start_time: "2026-09-15T17:00:00.000Z", end_time: "2026-09-15T17:45:00.000Z",
  tz: "UTC", active_kcal: 280, distance_m: null, avg_hr_bpm: null, rpe: 7, notes: "Felt solid", rev: 1, health_sources: null,
};
function mockFrom(stored: typeof ROW, failAt?: number) {
  const inserted: Record<string, unknown>[] = [];
  let [updated, attempt] = [null as Record<string, unknown> | null, 0];
  const from = vi.fn(() => ({
    insert: (p: Record<string, unknown>) => {
      inserted.push(p);
      return { select: () => ({ single: async () => (++attempt === failAt
        ? { data: null, error: { code: "23505", message: "duplicate key value" } } : { data: stored, error: null }) }) };
    },
    select: (cols: string) => {
      const row = Object.fromEntries(Object.entries(stored).filter(([c]) => cols.replace(/\(.*?\)/g, "").split(", ").includes(c)));
      const f: Record<string, unknown> = {};
      const q = { eq: (c: string, v: unknown) => { f[c] = v; return q; }, is: () => q,
        maybeSingle: async () => {
          if (failAt) expect(f).toEqual({ user_id: USER_ID, request_id: "req-workout-1" });
          return { data: row, error: null };
        } };
      return q;
    },
    update: (p: Record<string, unknown>) => {
      updated = p;
      const q = { eq: () => q, is: () => q, select: () => ({ maybeSingle: async () => ({ data: { ...stored, ...p }, error: null }) }) };
      return q;
    },
  }));
  return { client: { from } as never, inserted, getUpdated: () => updated };
}

describe("workouts server", () => {
  it("persists request_id, replays on 23505, omits when absent, and enforces 1,440-minute update limit (JE-016)", async () => {
    const db = mockFrom(ROW, 2);
    const [first, replay] = [await createWorkout(db.client, USER_ID, INPUT), await createWorkout(db.client, USER_ID, INPUT)];
    const { requestId: _omit, ...withoutReqId } = INPUT;
    const db2 = mockFrom(ROW);
    const created2 = await createWorkout(db2.client, USER_ID, withoutReqId);
    expect([db.inserted[0], first, first.id, created2.id, "request_id" in db2.inserted[0]])
      .toEqual([expect.objectContaining({ user_id: USER_ID, request_id: "req-workout-1" }), replay, "w-1", "w-1", false]);
    expect([db.inserted[0].distance_m, workoutCreateSchema.parse({ ...INPUT, distanceM: 5000 }).distanceM, workoutCreateSchema.safeParse({ ...INPUT, distanceM: -1 }).success]).toEqual([null, 5000, false]);
    const run = mockFrom({ ...ROW, distance_m: 5000 } as never); expect((await createWorkout(run.client, USER_ID, { ...INPUT, distanceM: 5000 })).distanceM).toBe(5000); expect(run.inserted[0].distance_m).toBe(5000);
    const again = await createWorkout(mockFrom({ ...ROW, rev: 2, deleted_at: "2026-09-15T18:00:00Z" } as typeof ROW, 1).client, USER_ID, INPUT);
    expect([replay.removed, again]).toEqual([undefined, { ...replay, rev: 2, removed: true }]); // Saved, and removed since.
    const tooLong = mockFrom(ROW);
    await expect(updateWorkout(tooLong.client, USER_ID, ROW.id, { rev: 1, end: "2026-09-16T17:01:00.000Z" }))
      .rejects.toMatchObject({ status: 422, code: "invalid" });
    const exact = await updateWorkout(mockFrom(ROW).client, USER_ID, ROW.id, { rev: 1, end: "2026-09-16T17:00:00.000Z" });
    expect([tooLong.getUpdated(), exact.end]).toEqual([null, "2026-09-16T17:00:00.000Z"]);
  });
});
