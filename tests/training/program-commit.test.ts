// @vitest-environment jsdom
/** Program commit partial-failure rollback, idempotent retry, and undo receipt verification. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { commitProgram, undoProgramCommit } from "@/lib/training/program-client";
import type { Routine, RoutineSave, RoutineSaved, RoutinesRead } from "@/lib/training/routines-client";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", TODAY = "2027-03-10";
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
afterEach(() => { vi.restoreAllMocks(); });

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

  it.each([PROGRAM_DOC_KEY, SCHEDULE_KEY])("says that nothing was undone when the phone can't store the earlier week (%s)", async (key) => {
    const h = bindAccount(USER_A), week = () => [readActiveProgram(h)?.name, parseSchedule(readAccountItem(h, SCHEDULE_KEY))?.name];
    const [before, after] = (["express-25", "strength-foundation"] as const).map((id) => buildProgramFromTemplate(id, { today: TODAY, days: 3 }));
    await commitProgram(h, before, fakeServer());
    const server = fakeServer([{ id: after.days[0].routineId!, rev: 2, name: "Mine", exercises: ["Squat"] }]), done = await commitProgram(h, after, server);
    if (done.state !== "committed") throw new Error(done.state);
    const write = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
      if (name.endsWith(`:${key}`) && !value.includes(after.name)) throw new DOMException("full", "QuotaExceededError"); write.call(this, name, value); });
    const saves = server.saves.length;
    expect(await undoProgramCommit(h, done.receipt, server)).toEqual({ ok: false, message: "Nothing was undone: this phone could not store your earlier week." });
    expect([week(), server.saves.length]).toEqual([[after.name, after.name], saves]);
    full.mockRestore(); expect(await undoProgramCommit(h, done.receipt, server)).toMatchObject({ ok: true }); expect(week()).toEqual([before.name, before.name]);
  });

  it("says that only a part of the earlier week is back when the phone stores nothing more after it", async () => {
    const h = bindAccount(USER_A), [before, after] = (["express-25", "strength-foundation"] as const).map((id) => buildProgramFromTemplate(id, { today: TODAY, days: 3 }));
    await commitProgram(h, before, fakeServer()); const server = fakeServer(), done = await commitProgram(h, after, server); if (done.state !== "committed") throw new Error(done.state);
    const write = Storage.prototype.setItem, told = vi.fn(); let room = 1; window.addEventListener(SCHEDULE_CHANGED, told);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
      if (room-- <= 0) throw new DOMException("full", "QuotaExceededError"); write.call(this, name, value); });
    expect(await undoProgramCommit(h, done.receipt, server)).toEqual({ ok: false, message: "This phone could store only a part of your earlier week. Free some space, then add the program you want again." });
    window.removeEventListener(SCHEDULE_CHANGED, told); expect(told).toHaveBeenCalledTimes(1);
    expect([readActiveProgram(h)?.name, parseSchedule(readAccountItem(h, SCHEDULE_KEY))?.name].sort()).toEqual([before.name, after.name].sort());
  });

  it.each(["a longer schedule", "a longer program"])("brings back a week with %s that just fits on a full phone", async (longer) => {
    const h = bindAccount(USER_A), week = JSON.stringify({ start: TODAY, count: 3, name: longer === "a longer schedule" ? "L".repeat(60) : "S" });
    const earlier = longer === "a longer program" ? JSON.stringify({ ...buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 }), name: "E".repeat(10) }) : null;
    writeAccountItem(h, SCHEDULE_KEY, week); if (earlier) writeAccountItem(h, PROGRAM_DOC_KEY, earlier);
    const server = fakeServer(), done = await commitProgram(h, { ...buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 }), name: "Express" }, server); if (done.state !== "committed") throw new Error(done.state);
    const held = () => Object.keys(localStorage).reduce((n, k) => n + k.length + localStorage.getItem(k)!.length, 0), write = Storage.prototype.setItem, limit = held();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
      if (held() + value.length - (this.getItem(name)?.length ?? 0) > limit) throw new DOMException("full", "QuotaExceededError"); write.call(this, name, value); });
    expect(await undoProgramCommit(h, done.receipt, server)).toMatchObject({ ok: true });
    expect([readAccountItem(h, SCHEDULE_KEY), readAccountItem(h, PROGRAM_DOC_KEY)]).toEqual([week, earlier]);
  });

  it("brings back a week that was changed while the program was still being saved", async () => {
    const h = bindAccount(USER_A), server = fakeServer(), save = server.saveRoutineImpl as unknown as (...a: unknown[]) => Promise<RoutineSaved>;
    const week = JSON.stringify({ start: TODAY, count: 4, name: "Changed meanwhile" });
    const done = await commitProgram(h, buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 }),
      { ...server, saveRoutineImpl: (async (...a: unknown[]) => { writeAccountItem(h, SCHEDULE_KEY, week); return save(...a); }) as never });
    if (done.state !== "committed") throw new Error(done.state);
    expect(await undoProgramCommit(h, done.receipt, server)).toMatchObject({ ok: true }); expect(readAccountItem(h, SCHEDULE_KEY)).toBe(week);
  });

  describe("undo after a try that did not finish", () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 }), ids = doc.days.map((d) => d.routineId!);
    const own = (i: number, exercises = ["Squat", "Push-up"]): Routine => ({ id: ids[i], rev: 2, name: `Mine ${i}`, exercises });
    const committed = async (h: ReturnType<typeof bindAccount>, server: ReturnType<typeof fakeServer>) => {
      const done = await commitProgram(h, doc, server); if (done.state !== "committed") throw new Error(done.state); return done.receipt;
    };
    it("brings back every routine the first try replaced, and counts the ones it made", async () => {
      const h = bindAccount(USER_A), server = fakeServer([own(0), own(2)]);
      server.failNextCall(3, "offline"); expect((await commitProgram(h, doc, server)).state).toBe("partial"); server.clearFailure();
      const receipt = await committed(bindAccount(USER_A), server); // The same sign-in, in a handle of its own, as Coach asks for one on every press.
      expect(await undoProgramCommit(h, receipt, server)).toEqual({ ok: true, message: "Schedule and program restored. The 1 new routine stays in Routines." });
      expect([server.store.get(ids[0]), server.store.get(ids[2])]).toEqual([{ ...own(0), rev: 4 }, { ...own(2), rev: 4 }]);
    });
    it("brings a routine back when the first try's answer was lost after it was saved", async () => {
      const h = bindAccount(USER_A), server = fakeServer([own(0)]), save = server.saveRoutineImpl as unknown as (...a: unknown[]) => Promise<RoutineSaved>;
      const lost = { ...server, saveRoutineImpl: (async (...a: unknown[]) => { await save(...a); return { state: "failed" }; }) as never };
      expect(await commitProgram(h, doc, lost)).toMatchObject({ state: "partial", savedCount: 0 });
      await undoProgramCommit(h, await committed(h, server), server); expect(server.store.get(ids[0])).toEqual({ ...own(0), rev: 4 });
    });
    it("brings back the days that the first try saved and the program no longer has", async () => {
      const four = buildProgramFromTemplate("hypertrophy-split", { today: TODAY, days: 4 }), two = buildProgramFromTemplate("hypertrophy-split", { today: TODAY, days: 2 });
      const third: Routine = { id: four.days[2].routineId!, rev: 2, name: "Mine", exercises: ["Squat"] }, server = fakeServer([third]);
      server.failNextCall(4); await commitProgram(bindAccount(USER_A), four, server); server.clearFailure();
      const h = bindAccount(USER_A), done = await commitProgram(h, two, server); if (done.state !== "committed") throw new Error(done.state);
      expect([done.savedCount, done.receipt.createdRoutineIds]).toEqual([2, two.days.map((d) => d.routineId)]);
      await undoProgramCommit(h, done.receipt, server); expect(server.store.get(third.id)).toEqual({ ...third, rev: 4 });
    });
    it("still knows what a half-saved program replaced after another one was added and kept", async () => {
      const h = bindAccount(USER_A), server = fakeServer([own(0)]);
      server.failNextCall(2); await commitProgram(h, doc, server); server.clearFailure();
      expect(await commitProgram(h, buildProgramFromTemplate("express-25", { today: TODAY, days: 3 }), server)).toMatchObject({ state: "committed" });
      await undoProgramCommit(h, await committed(h, server), server); expect(server.store.get(ids[0])).toEqual({ ...own(0), rev: 4 });
    });
    it("brings a routine back when the answer was lost and the program was changed before the next try", async () => {
      const shorter = { ...doc, days: doc.days.map((d) => ({ ...d, exercises: d.exercises.slice(0, 2) })) };
      const h = bindAccount(USER_A), server = fakeServer([own(0)]), save = server.saveRoutineImpl as unknown as (...a: unknown[]) => Promise<RoutineSaved>;
      await commitProgram(h, doc, { ...server, saveRoutineImpl: (async (...a: unknown[]) => { await save(...a); return { state: "failed" }; }) as never });
      const done = await commitProgram(h, shorter, server); if (done.state !== "committed") throw new Error(done.state);
      await undoProgramCommit(h, done.receipt, server); expect(server.store.get(ids[0])).toEqual({ ...own(0), rev: 5 });
    });
    it("keeps an edit made between the tries", async () => {
      const a = bindAccount(USER_A), server = fakeServer([own(0)]);
      server.failNextCall(2); await commitProgram(a, doc, server); server.clearFailure();
      const edited = { ...own(0, ["Plank"]), rev: 4 }; server.store.set(ids[0], edited);
      await undoProgramCommit(a, await committed(a, server), server); expect(server.store.get(ids[0])).toEqual({ ...edited, rev: 6 });
    });
    it("never brings back what an unfinished try of another account replaced", async () => {
      const a = bindAccount(USER_A), server = fakeServer([own(0)]);
      server.failNextCall(2); expect(await commitProgram(a, doc, server)).toMatchObject({ state: "partial", savedCount: 1 });
      // The same day of the same program, on the very revision that the first account's try left behind.
      unbindAccount(); const b = bindAccount(USER_B), theirs = fakeServer([{ ...own(0, ["Row"]), rev: 3 }]);
      const receipt = await committed(b, theirs); expect(receipt.replacedRoutines).toEqual([{ before: { ...own(0, ["Row"]), rev: 3 }, afterRev: 4 }]);
      expect(receipt.createdRoutineIds).toEqual([ids[1], ids[2]]);
    });
  });

  describe("a save given up halfway", () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 }), ids = doc.days.map((d) => d.routineId!);
    const mine: Routine = { id: ids[0], rev: 2, name: "Mine", exercises: ["Squat", "Push-up"] };
    /** The modules as the next page load has them. */
    const reload = async () => {
      vi.resetModules();
      const [account, client] = [await import("@/lib/device/account"), await import("@/lib/training/program-client")];
      return { bind: account.bindAccount, unbind: account.unbindAccount, ...client };
    };

    it("answers with what to take back", async () => {
      const h = bindAccount(USER_A), server = fakeServer([mine]);
      server.failNextCall(2);
      const res = await commitProgram(h, doc, server);
      if (res.state !== "partial" || !res.receipt) throw new Error(`no receipt: ${res.state}`);
      server.clearFailure();
      expect(await undoProgramCommit(h, res.receipt, server)).toMatchObject({ ok: true });
      expect(server.store.get(mine.id)).toEqual({ ...mine, rev: 4 });
    });

    it("still knows what it replaced after a reload, and only for its own account", async () => {
      const server = fakeServer([mine]);
      server.failNextCall(2, "offline");
      expect((await commitProgram(bindAccount(USER_A), doc, server)).state).toBe("partial");
      server.clearFailure();
      const other = await reload(), theirs = fakeServer([{ ...mine, rev: 3, name: "Theirs" }]);
      const b = await other.commitProgram(other.bind(USER_B), doc, theirs);
      if (b.state !== "committed") throw new Error(b.state);
      expect(b.receipt.replacedRoutines.map((r) => r.before.name)).toEqual(["Theirs"]);
      const page = await reload(), h = page.bind(USER_A), done = await page.commitProgram(h, doc, server);
      if (done.state !== "committed") throw new Error(done.state);
      expect(done.receipt.replacedRoutines.map((r) => r.before)).toEqual([mine]);
      await page.undoProgramCommit(h, done.receipt, server);
      expect(server.store.get(mine.id)).toEqual({ ...mine, rev: 4 });
    });

    it("says that the week is half saved when it can't be put back, and still knows the earlier one on the next try", async () => {
      const h = bindAccount(USER_A), week = JSON.stringify({ start: "2027-03-01", count: 2, name: "Prior plan" });
      writeAccountItem(h, SCHEDULE_KEY, week);
      const write = Storage.prototype.setItem;
      const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
        if (name.endsWith(`:${PROGRAM_DOC_KEY}`) || value === week) throw new DOMException("full", "QuotaExceededError");
        write.call(this, name, value);
      });
      const res = await commitProgram(h, doc, fakeServer());
      expect(res).toMatchObject({ state: "partial", failedReason: "storage",
        message: "Only half of your week is saved on this phone. Free some space, then retry." });
      if (res.state !== "partial" || !res.receipt) throw new Error("no receipt");
      expect(res.receipt.previousScheduleRaw).toBe(week);
      full.mockRestore();
      const page = await reload(), again = page.bind(USER_A), done = await page.commitProgram(again, doc, fakeServer());
      if (done.state !== "committed") throw new Error(done.state);
      expect(done.receipt.previousScheduleRaw).toBe(week);
    });
  });
});
