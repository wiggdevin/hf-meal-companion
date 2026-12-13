import { describe, expect, it, vi } from "vitest";
import { createWorkout, updateWorkout } from "@/lib/server/workouts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKOUT_INPUT = {
  modality: "strength" as const,
  title: "Upper A",
  start: "2026-09-15T17:00:00Z",
  end: "2026-09-15T17:45:00Z",
  tz: "UTC",
  activeKcal: 280,
  rpe: 7,
  notes: "Felt solid",
  requestId: "req-workout-1",
};

const ROW = {
  id: "w-1",
  source_id: null,
  modality: "strength",
  title: "Upper A",
  start_time: "2026-09-15T17:00:00.000Z",
  end_time: "2026-09-15T17:45:00.000Z",
  tz: "UTC",
  active_kcal: 280,
  distance_m: null,
  avg_hr_bpm: null,
  rpe: 7,
  notes: "Felt solid",
  rev: 1,
  health_sources: null,
};

describe("createWorkout idempotency", () => {
  it("persists request_id and replays existing row on 23505", async () => {
    const inserted: unknown[] = [];
    let attempt = 0;
    const from = vi.fn(() => ({
      insert: (payload: unknown) => {
        inserted.push(payload);
        return {
          select: () => ({
            single: async () => {
              attempt += 1;
              if (attempt === 1) return { data: ROW, error: null };
              return { data: null, error: { code: "23505", message: "duplicate key value" } };
            },
          }),
        };
      },
      select: () => {
        const filters: Record<string, unknown> = {};
        const q = {
          eq: (col: string, val: unknown) => { filters[col] = val; return q; },
          maybeSingle: async () => {
            expect(filters).toEqual({ user_id: USER_ID, request_id: "req-workout-1" });
            return { data: ROW, error: null };
          },
        };
        return q;
      },
    }));

    const first = await createWorkout({ from } as never, USER_ID, WORKOUT_INPUT);
    const replay = await createWorkout({ from } as never, USER_ID, WORKOUT_INPUT);
    expect(inserted[0]).toMatchObject({ user_id: USER_ID, request_id: "req-workout-1" });
    expect(first).toEqual(replay);
    expect(first.id).toBe("w-1");
  });

  it("omits request_id when not provided and still inserts cleanly", async () => {
    const inserted: Record<string, unknown>[] = [];
    const from = vi.fn(() => ({
      insert: (payload: Record<string, unknown>) => {
        inserted.push(payload);
        return { select: () => ({ single: async () => ({ data: ROW, error: null }) }) };
      },
    }));
    const { requestId: _omit, ...withoutReqId } = WORKOUT_INPUT;
    const created = await createWorkout({ from } as never, USER_ID, withoutReqId);
    expect("request_id" in inserted[0]).toBe(false);
    expect(created.id).toBe("w-1");
  });
});

describe("JE-016: updateWorkout keeps the 1,440-minute limit", () => {
  function mockUpdateClient(stored: typeof ROW) {
    let updated: Record<string, unknown> | null = null;
    const from = vi.fn(() => ({
      select: () => {
        const q = {
          eq: () => q,
          is: () => q,
          maybeSingle: async () => ({ data: stored, error: null }),
        };
        return q;
      },
      update: (payload: Record<string, unknown>) => {
        updated = payload;
        const q = {
          eq: () => q,
          is: () => q,
          select: () => ({
            maybeSingle: async () => ({
              data: { ...stored, ...payload },
              error: null,
            }),
          }),
        };
        return q;
      },
    }));
    return { client: { from } as never, getUpdated: () => updated };
  }

  it("refuses an edit that makes the workout longer than 1,440 minutes and allows 1,440 minutes", async () => {
    const tooLong = mockUpdateClient(ROW);
    await expect(updateWorkout(tooLong.client, USER_ID, ROW.id, {
      rev: 1,
      end: "2026-09-16T17:01:00.000Z", // 1,441 minutes after 2026-09-15T17:00:00Z
    })).rejects.toMatchObject({ status: 422, code: "invalid" });
    expect(tooLong.getUpdated()).toBeNull();

    const exactDay = mockUpdateClient(ROW);
    const saved = await updateWorkout(exactDay.client, USER_ID, ROW.id, {
      rev: 1,
      end: "2026-09-16T17:00:00.000Z", // exactly 1,440 minutes
    });
    expect(saved.end).toBe("2026-09-16T17:00:00.000Z");
  });
});
