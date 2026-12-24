// @vitest-environment jsdom
// A planned workout moves to another day of the plan on this phone, and comes back with Undo.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { activeProgramProgress, PROGRAM_CHANGED, PROGRAM_DOC_KEY, programDayOn, readActiveProgram, workoutAfter, workoutOn } from "@/lib/training/active-program";
import { moveWorkout, undoWorkoutMove, type MoveReceipt } from "@/lib/training/move-client";
import { parseMoves } from "@/lib/training/moves";
import { buildProgram } from "@/lib/training/program-builder";
import { parseSchedule, plannedOn, SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";

const [USER_A, USER_B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
// 2027-03-08 is a Monday. The program trains on Monday (A), Wednesday (B) and Friday (C).
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", THU = "2027-03-11", FRI = "2027-03-12", LAST = "2027-04-04";
const program = (start = MON) => ({ ...buildProgram({ goal: "strength", level: "some", days: 3, equipment: "dumbbells", lengthMinutes: 35, weekdays: [0, 2, 4] }, { today: start }) });
const named = (over: object = {}) => JSON.stringify({ start: MON, count: 2, name: "Upper body", ...over }); // Monday and Thursday
const dates = Array.from({ length: 28 }, (_, i) => shiftCalendarDay(MON, i));
let h: ReturnType<typeof bindAccount>;
const on = (date: string) => workoutOn(readActiveProgram(h), plannedOn(parseSchedule(readAccountItem(h, SCHEDULE_KEY)), date), date)?.name ?? null;
const [A, B, C] = program().days.map((d) => d.name);
const receiptOf = (r: ReturnType<typeof moveWorkout>): MoveReceipt => { if (r.state !== "moved") throw new Error(r.reason); return r.receipt; };
beforeEach(() => { localStorage.clear(); unbindAccount(); h = bindAccount(USER_A); });

describe("moving a workout", () => {
  beforeEach(() => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); });
  it("puts it on a free day, that week only, everywhere the plan is read", () => {
    const heard = vi.fn(); window.addEventListener(PROGRAM_CHANGED, heard);
    expect(moveWorkout(h, { from: MON, to: TUE }, MON)).toMatchObject({ state: "moved", moved: { name: A, swapped: null, weeks: 1 } });
    window.removeEventListener(PROGRAM_CHANGED, heard); expect(heard).toHaveBeenCalledTimes(1);
    expect([MON, TUE, WED, shiftCalendarDay(MON, 7), shiftCalendarDay(TUE, 7)].map(on)).toEqual([null, A, B, A, null]);
    const doc = readActiveProgram(h)!;
    expect(workoutAfter(doc, MON)).toEqual({ name: A, when: "tomorrow" }); expect(programDayOn(doc, MON)).toBeNull();
    expect(activeProgramProgress(doc, MON).todayDay.name, "the next one, on a day off").toBe(A); expect(activeProgramProgress(doc, TUE).todayDay.name).toBe(A);
    moveWorkout(h, { from: WED, to: THU }, MON); expect(activeProgramProgress(readActiveProgram(h)!, WED).todayDay.name).toBe(B);
    expect(activeProgramProgress(doc, shiftCalendarDay(MON, 28)).todayDay.name, "after the end").toBe(A);
  });
  it("changes places with the workout that stands there", () => {
    expect(moveWorkout(h, { from: MON, to: WED }, MON)).toMatchObject({ moved: { name: A, swapped: B, weeks: 1 } });
    expect([MON, WED, FRI].map(on)).toEqual([B, A, C]);
    expect(moveWorkout(h, { from: MON, to: FRI }, MON)).toMatchObject({ moved: { name: B, swapped: C } }); expect([MON, WED, FRI].map(on)).toEqual([C, A, B]);
  });
  it("moves it in every week that is left, and leaves the weeks behind", () => {
    const week2 = shiftCalendarDay(WED, 7), next = (n: number, date = WED) => shiftCalendarDay(date, 7 * n);
    expect(moveWorkout(h, { from: week2, to: shiftCalendarDay(week2, 1), everyWeek: true }, week2)).toMatchObject({ moved: { name: B, weeks: 3 } });
    expect([0, 1, 2, 3].map((n) => [on(next(n)), on(next(n, THU))])).toEqual([[B, null], [null, B], [null, B], [null, B]]);
  });
  it("leaves another workout alone that stands there in a later week, and stops at the end of the plan", () => {
    moveWorkout(h, { from: shiftCalendarDay(MON, 7), to: shiftCalendarDay(WED, 7) }, MON);
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 3 } });
    expect([7, 8, 9].map((n) => on(shiftCalendarDay(MON, n)))).toEqual([B, null, A]);
    // Friday to Monday: the last Monday is behind the plan.
    expect(moveWorkout(h, { from: FRI, to: shiftCalendarDay(FRI, 2), everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 4 } });
    const sunday = shiftCalendarDay(FRI, 2); expect(moveWorkout(h, { from: sunday, to: shiftCalendarDay(sunday, 1), everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 3 } });
    expect(on(LAST)).toBe(C);
  });
  it("brings a missed workout to today, and says why it cannot move one", () => {
    expect(moveWorkout(h, { from: MON, to: THU }, THU)).toMatchObject({ state: "moved" });
    for (const [ask, today, reason] of [[{ from: TUE, to: THU }, MON, "No workout"], [{ from: WED, to: WED }, MON, "already"], [{ from: FRI, to: TUE }, WED, "is over"], [{ from: FRI, to: shiftCalendarDay(LAST, 1) }, MON, "does not cover"],
      [{ from: "2027-03-01", to: TUE }, MON, "No workout"], [{ from: WED, to: "2027-03-07" }, "2027-03-01", "does not cover"], [{ from: WED, to: shiftCalendarDay(WED, 7), everyWeek: true }, MON, "less than a week"], [{ from: shiftCalendarDay(WED, 7), to: WED, everyWeek: true }, MON, "less than a week"]] as const)
      expect(moveWorkout(h, ask, today), JSON.stringify(ask)).toEqual({ state: "refused", reason: expect.stringContaining(reason) });
  });
  it("never loses or doubles a workout, whatever is moved after what", () => {
    let seed = 7; const pick = <T,>(list: readonly T[]) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[seed % list.length]; };
    const wall = new Map(dates.map((d) => [d, on(d)]));
    for (let i = 0; i < 300; i += 1) {
      const from = pick(dates), to = pick(dates), r = moveWorkout(h, { from, to }, MON);
      expect(r.state === "moved", `${from} ${to}`).toBe(wall.get(from) !== null && from !== to);
      if (r.state === "moved") { const [a, b] = [wall.get(from)!, wall.get(to)!]; wall.set(to, a); wall.set(from, b); }
      expect(dates.map(on)).toEqual(dates.map((d) => wall.get(d)));
    }
  });
});

describe("a week that was planned by name", () => {
  it("moves in the same way, before a program and after one that is over", () => {
    writeAccountItem(h, SCHEDULE_KEY, named()); const heard = vi.fn(); window.addEventListener(SCHEDULE_CHANGED, heard);
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true }, MON)).toMatchObject({ moved: { name: "Upper body", swapped: null, weeks: 4 } });
    window.removeEventListener(SCHEDULE_CHANGED, heard); expect(heard).toHaveBeenCalledTimes(1);
    expect(dates.filter(on)).toEqual([1, 3, 8, 10, 15, 17, 22, 24].map((n) => dates[n]));
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program("2027-02-08")));
    expect(moveWorkout(h, { from: THU, to: FRI }, MON)).toMatchObject({ moved: { name: "Upper body" }, receipt: { key: SCHEDULE_KEY } });
  });
});

describe("taking a move back", () => {
  it("restores the plan as it was before that move", () => {
    const first = JSON.stringify(program()); writeAccountItem(h, PROGRAM_DOC_KEY, first);
    const one = receiptOf(moveWorkout(h, { from: MON, to: TUE }, MON)), two = receiptOf(moveWorkout(h, { from: WED, to: FRI, everyWeek: true }, MON));
    expect(undoWorkoutMove(h, one), "a later move stands on it").toMatchObject({ ok: false }); expect(on(TUE)).toBe(A);
    expect([undoWorkoutMove(h, two), undoWorkoutMove(h, two).ok, on(WED), on(TUE)]).toEqual([{ ok: true }, false, B, A]);
    expect(undoWorkoutMove(h, one)).toEqual({ ok: true }); expect(JSON.parse(readAccountItem(h, PROGRAM_DOC_KEY)!)).toEqual(JSON.parse(first));
  });
  it("never writes into another plan, another account or an account that closes", () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); const receipt = receiptOf(moveWorkout(h, { from: MON, to: TUE }, MON)), moved = JSON.parse(readAccountItem(h, PROGRAM_DOC_KEY)!);
    const other = { ...program(), createdAt: "2027-03-09T00:00:00.000Z", moves: moved.moves }; writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(other));
    expect(undoWorkoutMove(h, receipt).ok).toBe(false); expect(JSON.parse(readAccountItem(h, PROGRAM_DOC_KEY)!)).toEqual(other);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(moved)); const a = h;
    unbindAccount(); h = bindAccount(USER_B); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program()));
    expect([undoWorkoutMove(h, receipt).ok, undoWorkoutMove(a, receipt).ok, moveWorkout(a, { from: WED, to: THU }, MON).state, on(MON)]).toEqual([false, false, "refused", A]);
    closeAccount(); expect(moveWorkout(h, { from: WED, to: THU }, MON).state).toBe("refused");
  });
  it("says so when the phone has no room, and leaves the plan alone", () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(moveWorkout(h, { from: MON, to: TUE }, MON)).toMatchObject({ state: "refused", reason: expect.stringContaining("Free some space") }); full.mockRestore(); expect(on(MON)).toBe(A);
  });
});

it("reads damaged moves as no moves", () => {
  const good = { from: MON, to: TUE };
  expect(parseMoves([good])).toEqual([good]);
  for (const bad of [null, "x", {}, [good, 7], [{ from: MON }], [{ from: "soon", to: TUE }], [{ from: MON, to: MON }], [good, { from: WED, to: TUE }], [good, { from: MON, to: WED }], Array.from({ length: 29 }, (_, i) => ({ from: shiftCalendarDay(MON, i), to: shiftCalendarDay(MON, i + 1) }))]) expect(parseMoves(bad), JSON.stringify(bad)).toEqual([]);
  writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ ...program(), moves: "x" })); expect(on(MON)).toBe(A);
  writeAccountItem(h, PROGRAM_DOC_KEY, "null"); writeAccountItem(h, SCHEDULE_KEY, named({ moves: [good, 7] })); expect(on(MON)).toBe("Upper body");
});
