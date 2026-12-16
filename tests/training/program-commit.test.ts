// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import {
  commitProgram, readActiveProgram, undoProgramCommit,
} from "@/lib/training/program-client";
import type { Routine, RoutineSave, RoutineSaved, RoutinesRead } from "@/lib/training/routines-client";
import { parseSchedule, SCHEDULE_KEY } from "@/lib/training/schedule";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TODAY = "2027-03-10";

function createFakeRoutinesServer(initial: Routine[] = []) {
  const store = new Map<string, Routine>(initial.map((r) => [r.id, { ...r, exercises: [...r.exercises] }]));
  const saves: RoutineSave[] = [];
  let failAtCall: number | null = null;
  let failState: "failed" | "offline" | "conflict" = "failed";

  const readRoutinesImpl = async (): Promise<RoutinesRead> => ({
    state: "read",
    routines: [...store.values()].map((r) => ({ ...r, exercises: [...r.exercises] })),
  });

  const saveRoutineImpl = async (_h: unknown, input: RoutineSave): Promise<RoutineSaved> => {
    saves.push(input);
    if (failAtCall !== null && saves.length === failAtCall) {
      return { state: failState };
    }
    const existing = store.get(input.id);
    if ((existing?.rev ?? 0) !== input.baseRev) {
      return { state: "conflict" };
    }
    const next: Routine = {
      id: input.id,
      rev: input.baseRev + 1,
      name: input.name.trim(),
      exercises: input.exercises.map((e) => e.trim()),
    };
    store.set(next.id, next);
    return { state: "saved", routine: next };
  };

  return {
    store,
    saves,
    failNextCall(atCall: number, state: "failed" | "offline" | "conflict" = "failed") {
      failAtCall = atCall;
      failState = state;
    },
    clearFailure() {
      failAtCall = null;
    },
    readRoutinesImpl: readRoutinesImpl as never,
    saveRoutineImpl: saveRoutineImpl as never,
  };
}

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
});

describe("commitProgram partial failure, idempotent retry, and undo", () => {
  it("stops before writing schedule or active program on partial routine save, and retry reuses IDs without duplicating", async () => {
    const h = bindAccount(USER_A);
    const doc = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 });
    const server = createFakeRoutinesServer();

    // Fail on the 3rd routine save ("2 of 3 days saved, retry").
    server.failNextCall(3, "failed");
    const first = await commitProgram(h, doc, server);

    expect(first).toEqual({
      state: "partial",
      savedCount: 2,
      totalRoutines: 3,
      completedIds: [doc.days[0].routineId, doc.days[1].routineId],
      failedReason: "failed",
      message: "2 of 3 days saved, retry",
    });
    // Half-saved program must NEVER show as active or overwrite the schedule.
    expect(readActiveProgram(h)).toBeNull();
    expect(readAccountItem(h, SCHEDULE_KEY)).toBeNull();
    expect(server.store.size).toBe(2);

    // Retry: already-saved routines are skipped; only day 3 is saved using the same routineId.
    server.clearFailure();
    const retry = await commitProgram(h, doc, server);

    expect(retry.state).toBe("committed");
    expect(server.store.size).toBe(3);
    expect(server.saves).toHaveLength(4); // 2 succeeded + 1 failed + 1 retry of day 3
    expect(server.saves[3].id).toBe(doc.days[2].routineId);
    expect(readActiveProgram(h)).toEqual(doc);
    expect(parseSchedule(readAccountItem(h, SCHEDULE_KEY))).toEqual({
      start: TODAY,
      count: 3,
      name: doc.name,
    });
  });

  it("undoes schedule and active program, reverts replaced routines, and reports newly created routines honestly", async () => {
    const h = bindAccount(USER_A);
    const oldSchedule = JSON.stringify({ start: "2027-03-01", count: 2, name: "Prior plan" });
    writeAccountItem(h, SCHEDULE_KEY, oldSchedule);

    const doc = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 });
    // Pre-seed day 1's routine ID with older exercises to verify replacement + revert on undo.
    const originalDay1: Routine = {
      id: doc.days[0].routineId!,
      rev: 2,
      name: "Old Day 1",
      exercises: ["Squat", "Push-up"],
    };
    const server = createFakeRoutinesServer([originalDay1]);

    const committed = await commitProgram(h, doc, server);
    expect(committed.state).toBe("committed");
    if (committed.state !== "committed") return;

    expect(server.store.get(originalDay1.id)?.rev).toBe(3);
    expect(server.store.get(originalDay1.id)?.exercises).toEqual(doc.days[0].exercises);
    expect(readActiveProgram(h)).toEqual(doc);

    const undone = await undoProgramCommit(h, committed.receipt, server);
    expect(undone.ok).toBe(true);
    expect(undone.message).toBe("Schedule and program restored. The 2 new routines stay in Routines.");

    // Device state restored
    expect(readActiveProgram(h)).toBeNull();
    expect(readAccountItem(h, SCHEDULE_KEY)).toBe(oldSchedule);

    // Replaced routine reverted to old exercises on new rev 4
    expect(server.store.get(originalDay1.id)).toEqual({
      id: originalDay1.id,
      rev: 4,
      name: "Old Day 1",
      exercises: ["Squat", "Push-up"],
    });
  });
});
