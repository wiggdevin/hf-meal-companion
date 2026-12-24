// @vitest-environment jsdom
// The exercises of a planned workout change on this phone, for every week or for one date, and come back with Undo.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { activeProgramProgress, PROGRAM_CHANGED, PROGRAM_DOC_KEY, programDayOn, readActiveProgram, routineNameForDay, workoutOn } from "@/lib/training/active-program";
import { changeExercises, changeWhatFits, parseDayExercises } from "@/lib/training/exercise-changes";
import { changeWorkout, undoWorkoutChange, type ExerciseAsk, type ExerciseReceipt, type ExerciseResult } from "@/lib/training/exercise-client";
import { moveWorkouts } from "@/lib/training/move-client";
import { buildProgram } from "@/lib/training/program-builder";
import type { Routine, RoutineSave, RoutineSaved, RoutinesRead } from "@/lib/training/routines-client";

const [USER_A, USER_B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
// 2027-03-08 is a Monday. The program trains on Monday (A), Wednesday (B) and Friday (C).
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", MON2 = "2027-03-15", OVER = "2027-04-05";
const program = () => buildProgram({ goal: "strength", level: "new", days: 3, equipment: "dumbbells", lengthMinutes: 35, weekdays: [0, 2, 4] }, { today: MON });
const [a, b] = program().days, A = a.name, SQUAT = "Goblet squat", LUNGE = "Dumbbell reverse lunge", PLANK = "Forearm plank";
const swapped = [LUNGE, ...a.exercises.slice(1)];
let h: ReturnType<typeof bindAccount>, server: ReturnType<typeof fakeServer>;
/** The account's saved routines, with the revision check of the real one. */
function fakeServer(list: Routine[]) {
  const held = new Map(list.map((r) => [r.id, r])), saves: RoutineSave[] = []; const fail: { read?: "offline" | "failed"; save?: "offline" | "failed"; lost?: boolean } = {};
  return { held, saves, fail,
    readRoutinesImpl: async (): Promise<RoutinesRead> => (fail.read ? { state: fail.read } : { state: "read", routines: [...held.values()] }),
    saveRoutineImpl: async (_: unknown, sent: RoutineSave): Promise<RoutineSaved> => {
      saves.push(sent); if (fail.save && !fail.lost) return { state: fail.save }; if ((held.get(sent.id)?.rev ?? 0) !== sent.baseRev) return { state: "conflict" };
      const routine = { id: sent.id, rev: sent.baseRev + 1, name: sent.name, exercises: [...sent.exercises] }; held.set(sent.id, routine); return fail.save ? { state: fail.save } : { state: "saved", routine };
    } };
}
const copyOf = () => server.held.get(a.routineId!)!;
const change = (ask: Partial<ExerciseAsk>, today = MON) => changeWorkout(h, { workout: A, changes: [{ remove: SQUAT, add: LUNGE }], ...ask }, today, server);
const undo = (receipt: ExerciseReceipt) => undoWorkoutChange(h, receipt, server);
const doc = () => readActiveProgram(h)!, on = (date: string) => workoutOn(doc(), null, date)?.exercises ?? null, raw = () => readAccountItem(h, PROGRAM_DOC_KEY);
const receiptOf = (r: ExerciseResult): ExerciseReceipt => { if (r.state !== "changed") throw new Error(r.reason); return r.receipt; };
beforeEach(() => {
  localStorage.clear(); unbindAccount(); h = bindAccount(USER_A); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program()));
  server = fakeServer(program().days.map((d) => ({ id: d.routineId!, rev: 1, name: routineNameForDay(program().name, d.name), exercises: d.exercises })));
});

describe("a list of exercises", () => {
  it("swaps in place, adds at the end and takes one out, by name and not by how it is written", () => {
    expect(changeExercises(["Row", "Squat", "Press"], [{ remove: " squat ", add: "Split  squat" }, { add: "Plank" }, { remove: "ROW" }])).toEqual(["Split squat", "Press", "Plank"]);
    expect(changeExercises(["Row", "Squat", "Press"], [{ remove: "Row" }, { add: "Row" }]), "one after the other").toEqual(["Squat", "Press", "Row"]);
  });
  it("makes none of the changes when one cannot be made", () => {
    const full = Array.from({ length: 12 }, (_, i) => `Move ${i}`);
    for (const [list, changes, reason] of [[["Row"], [{ remove: "Squat" }], "Squat is not in"], [["Row", "Squat"], [{ add: "squat" }], "Squat is in that workout already"], [["Row", "Squat"], [{ remove: "Row", add: "SQUAT" }], "already"], [["Row"], [{ remove: "Row", add: "row" }], "already"],
      [["Row"], [{ remove: "Row" }], "one exercise at least"], [full, [{ add: "Plank" }], "12 exercises at most"], [["Row"], [{ add: "  " }], "not the name"], [["Row"], [{ add: "x".repeat(121) }], "not the name"]] as const) {
      const before = [...list]; expect(changeExercises(list, changes), reason).toEqual({ reason: expect.stringContaining(reason) }); expect(list).toEqual(before);
    }
    expect(changeExercises(full, [{ remove: "Move 3", add: "Plank" }]), "a full one can swap").toHaveLength(12);
    const list = ["Row", "Lunge"]; expect(changeWhatFits(list, [{ remove: "Squat", add: "Lunge" }, { remove: "Row" }, { add: "Plank" }, { add: "Lunge" }]), "those that fit").toEqual(["Lunge", "Plank"]); expect(list).toEqual(["Row", "Lunge"]);
    expect(changeWhatFits(["Squat", "Row", "Lunge"], [{ remove: "Squat", add: "lunge" }]), "the new one is there already").toEqual(["Row", "Lunge"]); expect(changeWhatFits(["Lunge"], [{ remove: "Squat", add: "Lunge" }])).toEqual(["Lunge"]);
  });
  it("reads damaged lists as no lists", () => {
    const good = { date: MON, exercises: ["Row"] }; expect(parseDayExercises([good])).toEqual([good]);
    for (const bad of [null, "x", {}, [good, 7], [good, null], [{ date: "soon", exercises: ["Row"] }], [{ date: MON, exercises: [] }], [{ date: MON, exercises: "Row" }], [{ date: MON, exercises: [1] }], [{ date: MON, exercises: [" "] }], [{ date: MON, exercises: ["x".repeat(121)] }], [{ date: MON, exercises: Array(13).fill("Row") }], [good, good]]) expect(parseDayExercises(bad), JSON.stringify(bad)).toEqual([]);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ ...program(), once: [good, 7] })); expect(on(MON)).toEqual(a.exercises);
  });
});

describe("changing a workout for every week", () => {
  it("changes what Start uses and its saved routine, and tells the screens once", async () => {
    const heard = vi.fn(); window.addEventListener(PROGRAM_CHANGED, heard);
    expect(await change({})).toMatchObject({ state: "changed", exercises: swapped, copyKept: false }); window.removeEventListener(PROGRAM_CHANGED, heard); expect(heard).toHaveBeenCalledTimes(1);
    expect([MON, MON2, WED].map(on)).toEqual([swapped, swapped, b.exercises]); expect(activeProgramProgress(doc(), MON).todayDay.exercises).toEqual(swapped);
    expect(copyOf()).toMatchObject({ rev: 2, name: routineNameForDay(program().name, A), exercises: swapped }); expect(server.saves).toHaveLength(1);
  });
  it("leaves a routine that the person changed, and says so also when the account cannot be reached", async () => {
    server.held.set(a.routineId!, { ...copyOf(), rev: 3, exercises: ["Theirs"] }); expect(await change({})).toMatchObject({ state: "changed", copyKept: true }); expect(server.saves).toEqual([]); expect(on(MON)).toEqual(swapped);
    for (const fail of [{ read: "offline" }, { read: "failed" }, { save: "failed" }] as const) {
      writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); server = fakeServer([{ id: a.routineId!, rev: 1, name: "Mine", exercises: a.exercises }]); Object.assign(server.fail, fail);
      const done = await change({}); expect(done, JSON.stringify(fail)).toMatchObject({ state: "changed", copyKept: true }); expect(on(MON)).toEqual(swapped); expect(receiptOf(done).copy).toBe("save" in fail ? a.routineId : undefined);
      Object.assign(server.fail, { read: undefined, save: undefined }); expect(await undo(receiptOf(done))).toEqual({ ok: true }); expect(copyOf(), "it never arrived").toMatchObject({ rev: 1, exercises: a.exercises });
    }
  });
  it("needs no saved routine", async () => {
    server.held.clear(); expect(await change({})).toMatchObject({ state: "changed", copyKept: false }); expect(server.saves).toEqual([]);
    server.held.set(a.routineId!, { id: a.routineId!, rev: 4, name: "Mine", exercises: [...swapped, PLANK] }); expect(await change({ changes: [{ add: PLANK }] }), "it has them already").toMatchObject({ copyKept: false }); expect(server.saves).toEqual([]);
  });
});

describe("changing it for one date", () => {
  it("leaves the other weeks and the saved routine alone", async () => {
    expect(await change({ date: MON2 })).toMatchObject({ state: "changed", exercises: swapped, copyKept: false }); expect([MON, MON2, shiftCalendarDay(MON2, 7)].map(on)).toEqual([a.exercises, swapped, a.exercises]); expect(server.saves).toEqual([]);
    expect(activeProgramProgress(doc(), MON).todayDay.exercises).toEqual(a.exercises);
    for (const today of [MON2, shiftCalendarDay(MON2, -1)]) expect(activeProgramProgress(doc(), today), "Start, today or early").toMatchObject({ dayIndex: 0, todayDay: { name: A, exercises: swapped } });
    expect(activeProgramProgress(doc(), WED)).toMatchObject({ dayIndex: 1, todayDay: { exercises: b.exercises } });
  });
  it("goes along when the workout moves, before and after the change", async () => {
    await change({ date: MON }); moveWorkouts(h, { moves: [{ from: MON, to: TUE }] }, MON); expect([on(MON), on(TUE)]).toEqual([null, swapped]); expect(activeProgramProgress(doc(), TUE)).toMatchObject({ dayIndex: 0, todayDay: { name: A, exercises: swapped } });
    expect(await change({ date: TUE, changes: [{ add: PLANK }] })).toMatchObject({ exercises: [...swapped, PLANK] }); expect([on(TUE), on(MON2)]).toEqual([[...swapped, PLANK], a.exercises]); expect(doc().once).toHaveLength(1);
  });
  it("takes a later change for every week too, where its own list can", async () => {
    await change({ date: MON }); await change({ date: MON2, changes: [{ add: PLANK }] }); await change({ workout: b.name, date: WED, changes: [{ remove: b.exercises[0] }] });
    await change({ changes: [{ add: PLANK }] }); expect([on(MON), on(MON2), on(shiftCalendarDay(MON2, 7)), on(WED)]).toEqual([[...swapped, PLANK], [...a.exercises, PLANK], [...a.exercises, PLANK], b.exercises.slice(1)]);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); await change({ date: MON }); await change({ changes: [{ remove: SQUAT, add: LUNGE }, { remove: a.exercises[1] }] }); expect([on(MON), on(MON2)], "the swap was made there before").toEqual(Array(2).fill([LUNGE, ...a.exercises.slice(2)]));
  });
});

it("says why it changes nothing", async () => {
  const before = raw();
  for (const [ask, today, reason] of [[{ workout: "Leg day" }, MON, "Leg day is not in your program"], [{ date: TUE }, MON, "No workout"], [{ date: WED }, MON, "plan changed"], [{ date: MON }, TUE, "That day is over"], [{ date: "2027-03-01" }, "2027-03-01", "No workout"], [{ date: OVER }, MON, "Only a program"], [{}, OVER, "Only a program"],
    [{ changes: [{ remove: "Bench press" }] }, MON, "Bench press is not in"], [{ changes: [{ add: PLANK }, { add: SQUAT }] }, MON, "already"]] as const) expect(await change(ask, today), JSON.stringify(ask)).toEqual({ state: "refused", reason: expect.stringContaining(reason) });
  expect(raw()).toBe(before); expect(await change({ workout: ` ${A} `, date: MON })).toMatchObject({ state: "changed" });
  localStorage.clear(); expect(await change({})).toMatchObject({ state: "refused", reason: expect.stringContaining("Only a program") }); expect(server.saves).toEqual([]);
});

describe("taking it back", () => {
  it("restores the workout and its saved routine, and leaves other changes", async () => {
    const one = receiptOf(await change({})), other = receiptOf(await change({ workout: b.name, date: WED, changes: [{ add: PLANK }] })); moveWorkouts(h, { moves: [{ from: MON, to: TUE }] }, MON);
    expect(await undo(one)).toEqual({ ok: true }); expect([on(TUE), on(MON2), on(WED)]).toEqual([a.exercises, a.exercises, [...b.exercises, PLANK]]); expect(copyOf()).toMatchObject({ rev: 3, exercises: a.exercises });
    expect(await undo(other)).toEqual({ ok: true }); expect(doc()).toEqual({ ...program(), moves: [{ from: MON, to: TUE }] });
    const again = receiptOf(await change({})); await change({ changes: [{ add: PLANK }] }); expect(await undo(again), "a later change stands on it").toMatchObject({ ok: false, reason: expect.stringContaining("changed since then") }); expect(on(TUE)).toEqual([...swapped, PLANK]);
  });
  it("restores the lists of single dates too", async () => {
    await change({ date: MON2, changes: [{ remove: a.exercises[1] }] }); const before = doc(), receipt = receiptOf(await change({})); expect(on(MON2)).toEqual(swapped.filter((x) => x !== a.exercises[1]));
    expect(await undo(receipt)).toEqual({ ok: true }); expect(doc()).toEqual(before);
  });
  it("goes on with the saved routine at the next try, and leaves one that was changed since", async () => {
    const receipt = receiptOf(await change({})); server.fail.save = "offline"; expect(await undo(receipt)).toEqual({ ok: false, reason: expect.stringContaining("Tap Undo again") }); expect([on(MON), copyOf().exercises]).toEqual([a.exercises, swapped]);
    server.fail.save = undefined; expect(await undo(receipt)).toEqual({ ok: true }); expect(copyOf().exercises).toEqual(a.exercises);
    const next = receiptOf(await change({})); Object.assign(server.fail, { save: "failed", lost: true }); expect((await undo(next)).ok, "only the answer got lost").toBe(false); server.fail.save = undefined; expect(await undo(next)).toEqual({ ok: true }); expect(copyOf().exercises).toEqual(a.exercises);
    const last = receiptOf(await change({})); server.held.set(a.routineId!, { ...copyOf(), rev: 99, exercises: ["Theirs"] }); expect(await undo(last)).toEqual({ ok: true }); expect(copyOf().exercises).toEqual(["Theirs"]);
  });
  it("finds a routine whose answer got lost, and one that got another name", async () => {
    Object.assign(server.fail, { save: "failed", lost: true }); const done = await change({}); expect(done).toMatchObject({ copyKept: true }); expect(copyOf().exercises, "it did arrive").toEqual(swapped);
    server.fail.save = undefined; server.held.set(a.routineId!, { ...copyOf(), rev: 3, name: "Leg day" }); server.fail.read = "offline"; expect(await undo(receiptOf(done))).toEqual({ ok: false, reason: expect.stringContaining("Tap Undo again") });
    server.fail.read = undefined; expect(await undo(receiptOf(done))).toEqual({ ok: true }); expect(copyOf()).toMatchObject({ rev: 4, name: "Leg day", exercises: a.exercises });
    const none = receiptOf(await change({})); server.held.clear(); expect(await undo(none)).toEqual({ ok: true }); expect(server.held.size).toBe(0);
    server.fail.read = "offline"; expect(await undo(receiptOf(await change({ date: MON }))), "one date needs no connection").toEqual({ ok: true });
  });
  it("never writes into another program, another account or an account that closes", async () => {
    const receipt = receiptOf(await change({})), changed = raw()!, other = JSON.stringify({ ...JSON.parse(changed), createdAt: "2027-03-09T00:00:00.000Z" }); writeAccountItem(h, PROGRAM_DOC_KEY, other);
    expect((await undo(receipt)).ok).toBe(false); expect(raw()).toBe(other); writeAccountItem(h, PROGRAM_DOC_KEY, changed); const first = h;
    for (const theirs of [changed, JSON.stringify(program())]) {
      unbindAccount(); h = bindAccount(USER_B); writeAccountItem(h, PROGRAM_DOC_KEY, theirs); const before = raw();
      expect([(await undo(receipt)).ok, (await undoWorkoutChange(first, receipt, server)).ok, (await changeWorkout(first, { workout: A, changes: [{ add: PLANK }] }, MON, server)).state, raw()]).toEqual([false, false, "refused", before]);
    }
    closeAccount(); expect((await change({})).state).toBe("refused"); expect(server.saves).toHaveLength(1);
  });
  it("says so when the phone has no room, and leaves the program alone", async () => {
    const receipt = receiptOf(await change({})), before = raw(), saves = server.saves.length, full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(await change({ changes: [{ add: PLANK }] })).toMatchObject({ state: "refused", reason: expect.stringContaining("Free some space") }); expect(await undo(receipt)).toMatchObject({ ok: false, reason: expect.stringContaining("Free some space") });
    full.mockRestore(); expect(raw()).toBe(before); expect(server.saves).toHaveLength(saves); expect(programDayOn(doc(), MON)!.exercises).toEqual(swapped);
  });
});
