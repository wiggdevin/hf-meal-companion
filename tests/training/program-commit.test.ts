// @vitest-environment jsdom
/** Program commit partial-failure rollback, idempotent retry, and undo receipt verification. */
import { beforeEach, describe, expect, it } from "vitest";
import { readActiveProgram } from "@/lib/training/active-program";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { commitProgram, undoProgramCommit } from "@/lib/training/program-client";
import type { Routine, RoutineSave, RoutineSaved, RoutinesRead } from "@/lib/training/routines-client";
import { parseSchedule, SCHEDULE_KEY } from "@/lib/training/schedule";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", TODAY = "2027-03-10";
function fakeServer(initial: Routine[] = []) {
  const store = new Map(initial.map((r) => [r.id, { ...r, exercises: [...r.exercises] }]));
  const saves: RoutineSave[] = [];
  let failAt: number | null = null, failState: "failed" | "offline" | "conflict" = "failed";
  return {
    store, saves,
    failNextCall: (atCall: number, state: "failed" | "offline" | "conflict" = "failed") => { failAt = atCall; failState = state; },
    clearFailure: () => { failAt = null; },
    readRoutinesImpl: (async (): Promise<RoutinesRead> => ({
      state: "read", routines: [...store.values()].map((r) => ({ ...r, exercises: [...r.exercises] })),
    })) as never,
    saveRoutineImpl: (async (_h: unknown, input: RoutineSave): Promise<RoutineSaved> => {
      saves.push(input);
      if (failAt !== null && saves.length === failAt) return { state: failState };
      if ((store.get(input.id)?.rev ?? 0) !== input.baseRev) return { state: "conflict" };
      const next: Routine = { id: input.id, rev: input.baseRev + 1, name: input.name.trim(),
        exercises: input.exercises.map((e) => e.trim()) };
      store.set(next.id, next);
      return { state: "saved", routine: next };
    }) as never,
  };
}
beforeEach(() => { localStorage.clear(); unbindAccount(); });

describe("commitProgram", () => {
  it("guards partial failure and retries idempotently", async () => {
    const h = bindAccount(USER_A);
    const doc = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 });
    const server = fakeServer();
    server.failNextCall(3, "failed");
    expect(await commitProgram(h, doc, server)).toEqual({
      state: "partial", savedCount: 2, totalRoutines: 3, completedIds: [doc.days[0].routineId, doc.days[1].routineId],
      failedReason: "failed", message: "2 of 3 days saved, retry",
    });
    expect([readActiveProgram(h), readAccountItem(h, SCHEDULE_KEY), server.store.size]).toEqual([null, null, 2]);
    server.clearFailure();
    expect((await commitProgram(h, doc, server)).state).toBe("committed");
    expect([server.store.size, server.saves.length, server.saves[3].id]).toEqual([3, 4, doc.days[2].routineId]);
    expect(readActiveProgram(h)).toEqual(doc);
    expect(parseSchedule(readAccountItem(h, SCHEDULE_KEY))).toEqual({ start: TODAY, count: 3, name: doc.name });
  });

  it("undoes schedule, active program, and replaced routines", async () => {
    const h = bindAccount(USER_A);
    const doc = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 });
    const oldSchedule = JSON.stringify({ start: "2027-03-01", count: 2, name: "Prior plan" });
    writeAccountItem(h, SCHEDULE_KEY, oldSchedule);
    const day1: Routine = { id: doc.days[0].routineId!, rev: 2, name: "Old Day 1", exercises: ["Squat", "Push-up"] };
    const undoServer = fakeServer([day1]);
    const committed = await commitProgram(h, doc, undoServer);
    expect(committed.state).toBe("committed");
    if (committed.state !== "committed") return;
    expect(undoServer.store.get(day1.id)).toMatchObject({ rev: 3, exercises: doc.days[0].exercises });
    expect(await undoProgramCommit(h, committed.receipt, undoServer))
      .toMatchObject({ ok: true, message: "Schedule and program restored. The 2 new routines stay in Routines." });
    expect([readActiveProgram(h), readAccountItem(h, SCHEDULE_KEY)]).toEqual([null, oldSchedule]);
    expect(undoServer.store.get(day1.id)).toEqual({ ...day1, rev: 4 });
  });
});
