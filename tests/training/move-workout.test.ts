// @vitest-environment jsdom
// A planned workout moves to another day of the plan on this phone, and comes back with Undo.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountKey, bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { activeProgramProgress, PROGRAM_CHANGED, PROGRAM_DOC_KEY, programDayOn, readActiveProgram, workoutAfter, workoutOn } from "@/lib/training/active-program";
import { moveWorkouts, undoWorkoutMove, type MoveReceipt } from "@/lib/training/move-client";
import { parseMoves, type WorkoutMove } from "@/lib/training/moves";
import { buildProgram, buildProgramFromTemplate, prefillAnswers } from "@/lib/training/program-builder";
import { raceProgram } from "@/lib/training/race-plan";
import { parseSchedule, plannedOn, SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";

const [USER_A, USER_B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
// 2027-03-08 is a Monday. The program trains on Monday (A), Wednesday (B) and Friday (C).
const MON = "2027-03-08", TUE = "2027-03-09", WED = "2027-03-10", THU = "2027-03-11", FRI = "2027-03-12", LAST = "2027-04-04";
const program = (start = MON) => ({ ...buildProgram({ goal: "strength", level: "some", days: 3, equipment: "dumbbells", lengthMinutes: 35, weekdays: [0, 2, 4] }, { today: start }) });
const named = (over: object = {}) => JSON.stringify({ start: MON, count: 2, name: "Upper body", ...over }); // Monday and Thursday
const dates = Array.from({ length: 28 }, (_, i) => shiftCalendarDay(MON, i));
let h: ReturnType<typeof bindAccount>;
const moveWorkout = (to: typeof h, { everyWeek, ...move }: WorkoutMove & { everyWeek?: boolean; workout?: string }, today: string) => moveWorkouts(to, { moves: [move], everyWeek }, today);
const on = (date: string) => workoutOn(readActiveProgram(h), plannedOn(parseSchedule(readAccountItem(h, SCHEDULE_KEY)), date), date)?.name ?? null;
const [A, B, C] = program().days.map((d) => d.name);
const receiptOf = (r: ReturnType<typeof moveWorkout>): MoveReceipt => { if (r.state !== "moved") throw new Error(r.reason); return r.receipt; };
beforeEach(() => { localStorage.clear(); unbindAccount(); h = bindAccount(USER_A); });

describe("moving a run of a race plan", () => {
  const RACE = "2027-05-23", ask = { race: "10k", date: RACE, weekly: 20_000, longest: 8000, runs: 3, lifts: 0, unit: "km" } as const;
  beforeEach(() => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(raceProgram(ask, { start: MON, weeks: 11 }, buildProgramFromTemplate("hybrid-run-lift", { today: MON })))); });
  const metres = (date: string) => { const g = programDayOn(readActiveProgram(h)!, date)?.guide; return g?.mode === "distance" ? g.metres : null; };
  it("takes its distance along, also in every week up to the race", () => {
    expect(moveWorkout(h, { from: TUE, to: WED }, MON)).toMatchObject({ state: "moved", moved: { names: ["Easy Run"], weeks: 1 } }); expect([on(TUE), on(WED), metres(WED)]).toEqual([null, "Easy Run", 6000]);
    expect(moveWorkout(h, { from: THU, to: FRI, everyWeek: true }, MON)).toMatchObject({ moved: { names: ["Steady Run"], weeks: 11 } });
    expect([shiftCalendarDay(FRI, 63), shiftCalendarDay(FRI, 70)].map((d) => [on(d), metres(d)])).toEqual([["Steady Run", 8500], ["Steady Run", 4500]]); expect(readActiveProgram(h)!.moves).toHaveLength(12);
  });
  it("never moves the race, and puts nothing in its place", () => {
    const why = "The race stays on its day. For another date, make a new race plan.", before = readAccountItem(h, PROGRAM_DOC_KEY);
    for (const [from, to] of [[RACE, "2027-05-22"], ["2027-05-20", RACE]]) expect(moveWorkout(h, { from, to }, MON)).toEqual({ state: "refused", reason: why }); expect(readAccountItem(h, PROGRAM_DOC_KEY)).toBe(before);
    expect(moveWorkout(h, { from: THU, to: "2027-03-14", everyWeek: true }, MON), "the last week has no place on that day").toMatchObject({ moved: { weeks: 10 } }); expect([on(RACE), on("2027-05-20")]).toEqual(["Race day", "Steady Run"]);
  });
});

describe("moving a workout", () => {
  beforeEach(() => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); });
  it("puts it on a free day, that week only, everywhere the plan is read", () => {
    const heard = vi.fn(); window.addEventListener(PROGRAM_CHANGED, heard);
    expect(moveWorkout(h, { from: MON, to: TUE }, MON)).toMatchObject({ state: "moved", moved: { names: [A], swapped: [], weeks: 1 } });
    window.removeEventListener(PROGRAM_CHANGED, heard); expect(heard).toHaveBeenCalledTimes(1);
    expect([MON, TUE, WED, shiftCalendarDay(MON, 7), shiftCalendarDay(TUE, 7)].map(on)).toEqual([null, A, B, A, null]);
    const doc = readActiveProgram(h)!;
    expect(workoutAfter(doc, MON)).toMatchObject({ name: A, when: "tomorrow" }); expect(programDayOn(doc, MON)).toBeNull();
    expect(activeProgramProgress(doc, MON).todayDay.name, "the next one, on a day off").toBe(A); expect(activeProgramProgress(doc, TUE).todayDay.name).toBe(A);
    moveWorkout(h, { from: WED, to: THU }, MON); expect(activeProgramProgress(readActiveProgram(h)!, WED).todayDay.name).toBe(B);
    expect(activeProgramProgress(doc, shiftCalendarDay(MON, 28)).todayDay.name, "after the end").toBe(A);
  });
  it("changes places with the workout that stands there", () => {
    expect(moveWorkout(h, { from: MON, to: WED }, MON)).toMatchObject({ moved: { names: [A], swapped: [{ name: B, to: [MON] }], weeks: 1 } });
    expect([MON, WED, FRI].map(on)).toEqual([B, A, C]); const swapped = readAccountItem(h, PROGRAM_DOC_KEY)!;
    expect(moveWorkout(h, { from: WED, to: MON }, MON), "and back").toMatchObject({ moved: { names: [A], swapped: [{ name: B, to: [WED] }], weeks: 1 } }); expect([MON, WED, FRI].map(on)).toEqual([A, B, C]); writeAccountItem(h, PROGRAM_DOC_KEY, swapped);
    expect(moveWorkout(h, { from: MON, to: FRI }, MON)).toMatchObject({ moved: { names: [B], swapped: [{ name: C, to: [MON] }] } }); expect([MON, WED, FRI].map(on)).toEqual([C, A, B]);
  });
  it("moves it in every week that is left, and leaves the weeks behind", () => {
    const week2 = shiftCalendarDay(WED, 7), next = (n: number, date = WED) => shiftCalendarDay(date, 7 * n);
    expect(moveWorkout(h, { from: week2, to: shiftCalendarDay(week2, 1), everyWeek: true }, week2)).toMatchObject({ moved: { names: [B], weeks: 3 } });
    expect([0, 1, 2, 3].map((n) => [on(next(n)), on(next(n, THU))])).toEqual([[B, null], [null, B], [null, B], [null, B]]);
  });
  it("moves that workout every week, wherever it stands, and says in how many weeks another one gave way", () => {
    const next = (n: number, date: string) => shiftCalendarDay(date, 7 * n), week = (n: number) => [0, 1, 2, 3, 4].map((d) => on(next(n, shiftCalendarDay(MON, d))));
    moveWorkout(h, { from: next(1, MON), to: next(1, WED) }, MON); moveWorkout(h, { from: next(2, WED), to: next(2, THU) }, MON); moveWorkout(h, { from: MON, to: TUE }, MON);
    // It stands on Tuesday already in this week, on Wednesday in the next one, and on Monday after that.
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true }, MON), "the same again, every week").toMatchObject({ moved: { names: [A], weeks: 3, swapped: [] } });
    expect([0, 1, 2, 3].map(week)).toEqual([[null, A, B, null, C], [B, A, null, null, C], [null, A, null, B, C], [null, A, B, null, C]]);
    expect(moveWorkout(h, { from: TUE, to: WED, everyWeek: true }, MON)).toMatchObject({ moved: { names: [A], weeks: 4, swapped: [{ name: B, to: [TUE, next(3, TUE)] }] } });
    expect([0, 1, 2, 3].map(week)).toEqual([[null, B, A, null, C], [B, null, A, null, C], [null, null, A, B, C], [null, B, A, null, C]]);
  });
  it("moves it every week from a week that was moved alone, and stops at the end of the plan", () => {
    moveWorkout(h, { from: MON, to: TUE }, MON); expect(moveWorkout(h, { from: TUE, to: THU, everyWeek: true }, MON)).toMatchObject({ moved: { names: [A], weeks: 4 } });
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true, workout: "Another" }, MON)).toMatchObject({ state: "refused", reason: expect.stringContaining("plan changed") });
    // Friday to Monday: the last Monday is behind the plan.
    expect(moveWorkout(h, { from: FRI, to: shiftCalendarDay(FRI, 2), everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 4 } });
    const sunday = shiftCalendarDay(FRI, 2); expect(moveWorkout(h, { from: sunday, to: shiftCalendarDay(sunday, 1), everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 3 } });
    expect(on(LAST)).toBe(C); expect(moveWorkout(h, { from: sunday, to: shiftCalendarDay(sunday, 1), everyWeek: true, workout: ` ${C} ` }, MON)).toEqual({ state: "refused", reason: "The workout is on that day already." });
  });
  it("never sends another workout to a day that is over", () => {
    expect(moveWorkout(h, { from: MON, to: WED }, TUE)).toEqual({ state: "refused", reason: `${B} is on that day, and the old day is over. Pick a free day.` }); expect([MON, WED].map(on)).toEqual([A, B]);
    expect(moveWorkout(h, { from: MON, to: WED, everyWeek: true }, TUE), "this week stays, the next ones change").toMatchObject({ moved: { weeks: 3, swapped: [{ name: B, to: [7, 14, 21].map((n) => shiftCalendarDay(MON, n)) }] } });
    expect([MON, WED, shiftCalendarDay(MON, 7), shiftCalendarDay(WED, 7)].map(on)).toEqual([A, B, B, A]);
    expect(moveWorkout(h, { from: FRI, to: THU, everyWeek: true }, shiftCalendarDay(FRI, 1)), "this Thursday is over").toMatchObject({ moved: { names: [C], weeks: 3 } }); expect([THU, FRI, shiftCalendarDay(THU, 7)].map(on)).toEqual([null, C, C]);
  });
  it("does not plan a workout again that stood on a day that is over, unless the person named that day", () => {
    moveWorkout(h, { from: MON, to: TUE }, MON); // Done on Tuesday, for all this phone knows.
    expect(moveWorkout(h, { from: MON, to: THU, everyWeek: true }, WED)).toMatchObject({ moved: { weeks: 3 } }); expect([TUE, THU, shiftCalendarDay(THU, 7)].map(on)).toEqual([A, null, A]);
    expect(moveWorkout(h, { from: TUE, to: THU, everyWeek: true }, WED), "it was missed").toMatchObject({ moved: { weeks: 1 } }); expect([TUE, THU].map(on)).toEqual([null, A]);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); moveWorkout(h, { from: MON, to: TUE }, MON);
    expect(moveWorkout(h, { from: MON, to: THU, everyWeek: true }, shiftCalendarDay(LAST, -1)), "the last week").toEqual({ state: "refused", reason: "That day is over. Pick today or a later day." });
  });
  it("moves every one of a plan that starts later in the week than the day the person said", () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program(WED))); const mondays = [7, 14, 21, 28].map((n) => shiftCalendarDay(MON, n)); expect(mondays.map(on), "it begins on Wednesday, so Monday holds its third day").toEqual([C, C, C, C]);
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 4 } }); expect(mondays.map(on)).toEqual([null, null, null, null]);
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true }, MON), "the same again").toEqual({ state: "refused", reason: "The workout is on that day already." });
  });
  it("brings a missed workout to today, and says why it cannot move one", () => {
    expect(moveWorkout(h, { from: MON, to: THU }, THU)).toMatchObject({ state: "moved" });
    for (const [ask, today, reason] of [[{ from: TUE, to: THU }, MON, "No workout"], [{ from: WED, to: WED }, MON, "already"], [{ from: FRI, to: TUE }, WED, "is over"], [{ from: FRI, to: shiftCalendarDay(LAST, 1) }, MON, "does not cover"],
      [{ from: "2027-03-01", to: TUE }, MON, "No workout"], [{ from: WED, to: "2027-03-07" }, "2027-03-01", "does not cover"], [{ from: WED, to: shiftCalendarDay(WED, 7) }, MON, "already"], [{ from: MON, to: "2027-02-29" }, "2027-02-01", "not in the calendar"], [{ from: MON, to: "2027-03-2x" }, MON, "not in the calendar"], [{ from: WED, to: TUE, workout: C }, MON, "plan changed"], [{ from: WED, to: shiftCalendarDay(WED, 7), everyWeek: true }, MON, "less than a week"], [{ from: shiftCalendarDay(WED, 7), to: WED, everyWeek: true }, MON, "less than a week"]] as const)
      expect(moveWorkout(h, ask, today), JSON.stringify(ask)).toEqual({ state: "refused", reason: expect.stringContaining(reason) });
  });
  it("never loses or doubles a workout, whatever is moved after what", () => {
    let seed = 7; const pick = <T,>(list: readonly T[]) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[seed % list.length]; };
    const wall = new Map(dates.map((d) => [d, on(d)]));
    for (let i = 0; i < 300; i += 1) {
      const from = pick(dates), to = pick(dates), r = moveWorkout(h, { from, to }, MON);
      expect(r.state === "moved", `${from} ${to}`).toBe(wall.get(from) !== null && wall.get(from) !== wall.get(to));
      if (r.state === "moved") { const [a, b] = [wall.get(from)!, wall.get(to)!]; wall.set(to, a); wall.set(from, b); }
      expect(dates.map(on)).toEqual(dates.map((d) => wall.get(d)));
    }
  });
});

describe("moving several at once", () => {
  beforeEach(() => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); });
  const SAT = shiftCalendarDay(FRI, 1), days = [MON, TUE, WED, THU, FRI, SAT], m = (from: string, to: string, workout?: string) => ({ from, to, workout });
  const fill = () => { moveWorkout(h, { from: MON, to: TUE }, MON); moveWorkout(h, { from: FRI, to: THU }, MON); }; // Tuesday A, Wednesday B, Thursday C.
  it("moves them all a day sooner or later, in whatever order they are said, and swaps none of them", () => {
    const sooner = [m(TUE, MON), m(WED, TUE), m(THU, WED)], later = [m(TUE, WED), m(WED, THU), m(THU, FRI)];
    for (const [moves, after] of [[sooner, [A, B, C, null, null, null]], [[...sooner].reverse(), [A, B, C, null, null, null]], [later, [null, null, A, B, C, null]], [[later[1], later[0], later[2]], [null, null, A, B, C, null]]] as const) {
      writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); fill();
      expect(moveWorkouts(h, { moves }, MON)).toMatchObject({ moved: { weeks: 1, swapped: [] } }); expect(days.map(on)).toEqual(after);
    }
  });
  it("lets them change places among themselves, and says which other one gave way", () => {
    expect(moveWorkouts(h, { moves: [m(MON, WED), m(WED, MON)] }, MON)).toMatchObject({ moved: { names: [A, B], swapped: [] } }); expect(days.map(on)).toEqual([B, null, A, null, C, null]);
    expect(moveWorkouts(h, { moves: [m(MON, WED), m(WED, FRI), m(FRI, MON)] }, MON)).toMatchObject({ moved: { swapped: [] } }); expect(days.map(on)).toEqual([C, null, B, null, A, null]);
    expect(moveWorkouts(h, { moves: [m(MON, TUE), m(WED, FRI)] }, MON)).toMatchObject({ moved: { swapped: [{ name: A, to: [WED] }] } }); expect(days.map(on)).toEqual([null, C, A, null, B, null]);
  });
  it("gives every week new days with one ask, and one Undo brings them back", () => {
    const before = days.map(on), done = moveWorkouts(h, { moves: [m(MON, TUE, A), m(WED, THU, B), m(FRI, SAT, C)], everyWeek: true }, WED);
    expect(done).toMatchObject({ moved: { names: [A, B, C], weeks: 4, swapped: [] } });
    expect(days.map(on), "this Tuesday is over").toEqual([A, null, null, B, null, C]); expect(days.map((d) => on(shiftCalendarDay(d, 21)))).toEqual([null, A, null, B, null, C]);
    expect(undoWorkoutMove(h, receiptOf(done))).toEqual({ ok: true }); expect(days.map(on)).toEqual(before);
  });
  it("leaves this week alone where the days are over, and does not mix it up", () => {
    fill(); for (const n of [7, 14, 21]) moveWorkouts(h, { moves: [m(shiftCalendarDay(MON, n), shiftCalendarDay(TUE, n)), m(shiftCalendarDay(FRI, n), shiftCalendarDay(THU, n))] }, MON);
    expect(moveWorkouts(h, { moves: [m(TUE, MON), m(WED, TUE), m(THU, WED)], everyWeek: true }, WED)).toMatchObject({ moved: { names: [A, B, C], weeks: 3, swapped: [] } });
    expect([0, 7, 21].map((n) => days.map((d) => on(shiftCalendarDay(d, n))))).toEqual([[null, A, B, C, null, null], [A, B, C, null, null, null], [A, B, C, null, null, null]]);
  });
  it("moves none of them when one cannot go, or when two want one day", () => {
    const before = readAccountItem(h, PROGRAM_DOC_KEY);
    for (const [moves, everyWeek, reason] of [[[m(WED, THU), m(FRI, MON)], false, `${C}: That day is over`], [[m(WED, THU), m(TUE, FRI)], false, "No workout"], [[m(MON, THU), m(WED, THU)], false, "a day of its own"], [[m(WED, THU), m(WED, FRI)], false, "a day of its own"],
      [[m(MON, TUE), m(FRI, shiftCalendarDay(TUE, 7))], true, "a day of its own"], [[m(MON, TUE), m(shiftCalendarDay(MON, 7), shiftCalendarDay(WED, 7))], true, "a day of its own"], [[m(WED, THU, B), m(FRI, SAT, A)], false, "plan changed"]] as const)
      expect(moveWorkouts(h, { moves, everyWeek }, TUE), JSON.stringify(moves)).toEqual({ state: "refused", reason: expect.stringContaining(reason) });
    expect(readAccountItem(h, PROGRAM_DOC_KEY)).toBe(before);
    const same = { state: "refused", reason: "Each workout needs a day of its own." }; moveWorkout(h, { from: MON, to: TUE }, MON); expect(moveWorkouts(h, { moves: [m(MON, THU), m(TUE, SAT)], everyWeek: true }, MON), "both name the same workout").toEqual(same);
    const [tue2, wed2, fri2] = [TUE, WED, FRI].map((d) => shiftCalendarDay(d, 7)); moveWorkout(h, { from: FRI, to: tue2 }, MON);
    expect(moveWorkouts(h, { moves: [m(fri2, shiftCalendarDay(fri2, 1)), m(tue2, wed2)], everyWeek: true }, MON), "Friday's, of two weeks").toEqual(same);
  });
  it("brings a missed workout to a day that another one of them leaves", () => {
    expect(moveWorkouts(h, { moves: [m(MON, WED), m(WED, THU)] }, TUE)).toMatchObject({ moved: { names: [A, B], swapped: [] } }); expect(days.map(on)).toEqual([null, null, A, B, C, null]);
  });
  it("moves them into the week behind too, and says which of them had to give way", () => {
    const next = (n: number, date: string) => shiftCalendarDay(date, 7 * n), weeks = () => [0, 1, 2, 3].map((n) => days.map((d) => on(next(n, d))?.slice(-1) ?? "-").join("")), again = () => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program()));
    expect(moveWorkouts(h, { moves: [m(MON, FRI), m(FRI, next(1, MON))], everyWeek: true }, MON), "the last Friday has no Monday behind it").toMatchObject({ moved: { names: [A, C], weeks: 4, swapped: [{ name: C, to: [MON] }] } });
    expect(weeks()).toEqual(["C-B-A-", "C-B-A-", "C-B-A-", "C-B-A-"]); again();
    expect(moveWorkouts(h, { moves: [m(FRI, THU), m(next(1, MON), FRI)], everyWeek: true }, FRI), "this Thursday is over, so Friday is not free").toMatchObject({ moved: { weeks: 3, swapped: [] } });
    expect(weeks()).toEqual(["A-B-C-", "A-BCA-", "--BCA-", "--BC--"]); again();
    expect(moveWorkouts(h, { moves: [m(FRI, next(1, MON)), m(next(1, MON), next(1, FRI))], everyWeek: true }, MON)).toMatchObject({ moved: { weeks: 3, swapped: [] } });
    expect(weeks()).toEqual(["A-B-C-", "C-B-A-", "C-B-A-", "C-B-A-"]);
  });
  it("never loses or doubles a workout, once or every week", () => {
    let seed = 11; const pick = <T,>(list: readonly T[]) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[(seed >> 8) % list.length]; };
    const count = () => dates.map(on).filter(Boolean).sort(), all = count(); let done = 0;
    for (let i = 0; i < 1200; i += 1) {
      const moves = Array.from({ length: 1 + (i % 3) }, () => m(pick(dates), pick(dates))), everyWeek = i % 4 === 0, today = pick([MON, WED, shiftCalendarDay(MON, 9)]), was = readAccountItem(h, PROGRAM_DOC_KEY);
      const planned = moves.map((x) => on(x.from)), past = dates.filter((d) => d < today).map(on);
      const r = moveWorkouts(h, { moves, everyWeek }, today); expect(count(), JSON.stringify(moves)).toEqual(all);
      if (r.state === "refused") { expect(readAccountItem(h, PROGRAM_DOC_KEY)).toBe(was); continue; }
      done += 1; if (!everyWeek) expect(moves.map((x) => on(x.to))).toEqual(planned);
      for (const [n, d] of dates.filter((x) => x < today).entries()) expect([past[n], null], "a day that is over gets no workout").toContain(on(d));
      if (i % 5 === 0) { undoWorkoutMove(h, r.receipt); expect(JSON.parse(readAccountItem(h, PROGRAM_DOC_KEY)!)).toEqual(JSON.parse(was!)); }
    }
    expect(done).toBeGreaterThan(100);
  });
});

describe("a week that was planned by name", () => {
  it("moves in the same way, before a program and after one that is over", () => {
    writeAccountItem(h, SCHEDULE_KEY, named()); const heard = vi.fn(); window.addEventListener(SCHEDULE_CHANGED, heard);
    expect(moveWorkout(h, { from: MON, to: TUE, everyWeek: true }, MON)).toMatchObject({ moved: { names: ["Upper body"], swapped: [], weeks: 4 } });
    window.removeEventListener(SCHEDULE_CHANGED, heard); expect(heard).toHaveBeenCalledTimes(1);
    expect(dates.filter(on)).toEqual([1, 3, 8, 10, 15, 17, 22, 24].map((n) => dates[n]));
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program("2027-02-08")));
    expect(moveWorkout(h, { from: THU, to: FRI }, MON)).toMatchObject({ moved: { names: ["Upper body"] }, receipt: { key: SCHEDULE_KEY } });
    expect(moveWorkout(h, { from: MON, to: THU }, MON)).toMatchObject({ state: "refused" });
  });
  it("stays out of the days of a program that still runs", () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program("2027-02-15"))); writeAccountItem(h, SCHEDULE_KEY, named({ start: WED })); // The program ends on Sunday the 14th.
    const before = readAccountItem(h, SCHEDULE_KEY), later = "2027-03-17"; expect([on(later), on("2027-03-13")]).toEqual(["Upper body", null]);
    expect(moveWorkout(h, { from: later, to: "2027-03-13" }, WED)).toEqual({ state: "refused", reason: "Your training plan does not cover that day." }); expect(readAccountItem(h, SCHEDULE_KEY)).toBe(before);
    expect(moveWorkout(h, { from: later, to: "2027-03-16", everyWeek: true }, WED), "the hidden first week stays hidden").toMatchObject({ moved: { weeks: 3 } });
    expect(["2027-03-09", WED, "2027-03-16", later].map(on)).toEqual([null, B, "Upper body", null]);
  });
  it("does not mix the days of two plans in one ask", () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program("2027-02-15"))); writeAccountItem(h, SCHEDULE_KEY, named({ start: WED })); const before = [PROGRAM_DOC_KEY, SCHEDULE_KEY].map((key) => readAccountItem(h, key));
    const week = { from: "2027-03-17", to: "2027-03-18" }, own = { from: FRI, to: "2027-03-20" };
    for (const moves of [[week, own], [own, week]]) expect(moveWorkouts(h, { moves }, WED)).toEqual({ state: "refused", reason: expect.stringContaining("two training plans") });
    expect([PROGRAM_DOC_KEY, SCHEDULE_KEY].map((key) => readAccountItem(h, key))).toEqual(before); expect(moveWorkouts(h, { moves: [week] }, WED).state).toBe("moved");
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
    writeAccountItem(h, SCHEDULE_KEY, named()); localStorage.removeItem(accountKey(h, PROGRAM_DOC_KEY)); const week = receiptOf(moveWorkout(h, { from: MON, to: TUE }, MON)), changed = JSON.stringify({ ...JSON.parse(readAccountItem(h, SCHEDULE_KEY)!), count: 3 });
    writeAccountItem(h, SCHEDULE_KEY, changed); expect(undoWorkoutMove(h, week).ok, "the week has other days now").toBe(false); expect(readAccountItem(h, SCHEDULE_KEY)).toBe(changed);
    closeAccount(); expect(moveWorkout(h, { from: WED, to: THU }, MON).state).toBe("refused");
  });
  it("says so when the phone has no room, and leaves the plan alone", () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); const receipt = receiptOf(moveWorkout(h, { from: WED, to: THU }, MON)), full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(moveWorkout(h, { from: MON, to: TUE }, MON)).toMatchObject({ state: "refused", reason: expect.stringContaining("Free some space") });
    expect(undoWorkoutMove(h, receipt)).toMatchObject({ ok: false, reason: expect.stringContaining("Free some space") }); full.mockRestore(); expect(on(THU)).toBe(B); expect(on(MON)).toBe(A);
  });
});

describe("what reads a moved plan", () => {
  const move = (from: string, to: string, everyWeek = false) => expect(moveWorkout(h, { from, to, everyWeek }, MON).state).toBe("moved"), doc = () => readActiveProgram(h)!;
  beforeEach(() => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); });
  it("finds the next workout after a week away, and names its date", () => {
    for (const [n, date] of [[1, MON], [1, WED], [1, FRI]] as const) move(shiftCalendarDay(date, 7 * n), shiftCalendarDay(date, 7 * n + 8));
    expect(workoutAfter(doc(), FRI)).toMatchObject({ name: A, when: "on March 22" }); expect(activeProgramProgress(doc(), shiftCalendarDay(FRI, 1)).todayDay.name).toBe(A);
    expect(workoutAfter(doc(), shiftCalendarDay(MON, 7))).toMatchObject({ name: A, when: "next Monday" }); expect(workoutAfter(program("2027-03-22"), MON), "a plan that starts in two weeks").toBeNull();
    expect(workoutAfter(doc(), shiftCalendarDay(FRI, 2))!.when, "eight days").toBe("on March 22");
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); move(shiftCalendarDay(MON, 7), shiftCalendarDay(MON, 13)); expect(activeProgramProgress(doc(), shiftCalendarDay(FRI, 1)).todayDay.name, "four days ahead").toBe(B);
  });
  it("offers the builder the weekdays it trains on now, but not a day that was moved once", () => {
    const offered = () => prefillAnswers({ today: MON, sessionsLast28Days: 0, activeProgram: doc(), legacyStrength: null, schedule: null, healthConnected: false }).weekdays;
    expect(offered()).toEqual([0, 2, 4]); move(shiftCalendarDay(FRI, 21), shiftCalendarDay(FRI, 22)); expect(offered(), "one Saturday").toEqual([0, 2, 4]);
    move(MON, FRI, true); expect(offered(), "two on one weekday say nothing").toEqual([0, 2, 4]);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); move(MON, TUE, true); expect(offered()).toEqual([1, 2, 4]); move(TUE, FRI, true); expect(offered(), "two that changed places").toEqual([1, 2, 4]);
  });
});

it("reads damaged moves as no moves", () => {
  const good = { from: MON, to: TUE };
  expect(parseMoves([good])).toEqual([good]);
  for (const bad of [null, "x", {}, [good, 7], [{ from: MON }], [{ from: "soon", to: TUE }], [{ from: MON, to: MON }], [good, { from: WED, to: TUE }], [good, { from: MON, to: WED }], Array.from({ length: 29 }, (_, i) => ({ from: shiftCalendarDay(MON, i), to: shiftCalendarDay(MON, i + 1) }))]) expect(parseMoves(bad), JSON.stringify(bad)).toEqual([]);
  writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ ...program(), moves: "x" })); expect(on(MON)).toBe(A);
  writeAccountItem(h, PROGRAM_DOC_KEY, "null"); writeAccountItem(h, SCHEDULE_KEY, named({ moves: [good, 7] })); expect(on(MON)).toBe("Upper body");
});
