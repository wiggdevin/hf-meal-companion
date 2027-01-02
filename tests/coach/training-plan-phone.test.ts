// @vitest-environment jsdom
// The program and the week are saved on the phone only. The phone sends them with a question.
import { beforeEach, describe, expect, it } from "vitest";
import { readTrainingPlan } from "@/lib/coach/training-plan-client";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { makeEndurancePlan, saveEndurancePlan, toggleEasier } from "@/lib/training/endurance-plan";
import { guideSummary } from "@/lib/training/guide-text";
import { MAX_EXERCISES } from "@/lib/training/limits";
import { buildProgram } from "@/lib/training/program-builder";
import { SCHEDULE_KEY } from "@/lib/training/schedule";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const MONDAY = "2027-03-08", WEDNESDAY = "2027-03-10", FRIDAY = "2027-03-12";
const program = (start = MONDAY) => buildProgram({ goal: "strength", level: "some", days: 3, equipment: "dumbbells", lengthMinutes: 35, weekdays: [0, 2, 4] }, { today: start });
beforeEach(() => { localStorage.clear(); unbindAccount(); });

describe("the phone's plan", () => {
  it("holds the days of the program with what each workout asks for, the last week included", () => {
    const h = bindAccount(A), doc = program(); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    const plan = readTrainingPlan(h, WEDNESDAY)!;
    expect(plan.days.slice(0, 3)).toEqual([MONDAY, WEDNESDAY, FRIDAY].map((date, i) => ({ date, workout: doc.days[i].name })));
    expect(plan.days).toHaveLength(12); expect(plan.days.at(-1)!.date).toBe("2027-04-02");
    expect(plan.workouts).toEqual(doc.days.map((d) => ({ name: d.name, kind: d.kind, minutes: d.minutes, guide: guideSummary(d.guide), exercises: d.exercises })));
    expect(plan.program).toEqual({ name: doc.name, week: 1, weeks: 4 }); expect(readTrainingPlan(h, "2027-03-22")!.program!.week).toBe(3);
    expect(readTrainingPlan(h, "2027-03-07"), "it starts tomorrow").not.toHaveProperty("program");
    expect(readTrainingPlan(h, "2027-03-15")!.days[0].date, "a week back").toBe(MONDAY); expect(readTrainingPlan(h, "2027-03-16")!.days[0].date).toBe(WEDNESDAY);
    expect(plan.covers).toEqual({ from: MONDAY, to: "2027-04-04" }); expect([plan.equipment, readTrainingPlan(h, "2027-03-07")!.equipment, readTrainingPlan(h, "2027-04-05")!.equipment], "until it is over").toEqual(["dumbbells", "dumbbells", undefined]);
    expect(readTrainingPlan(h, "2027-05-01")).toMatchObject({ days: [], workouts: [] });
  });
  it("holds a program for a gym too, whose equipment the coach does not know yet", () => {
    const h = bindAccount(A), doc = buildProgram({ goal: "muscle", level: "some", days: 4, equipment: "gym", lengthMinutes: 45 }, { today: MONDAY }); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
    const plan = readTrainingPlan(h, WEDNESDAY)!; expect(plan.workouts.map((w) => w.exercises)).toEqual(doc.days.map((d) => d.exercises)); expect([plan.days.length, plan.equipment]).toEqual([16, undefined]);
  });
  it("says of a moved workout what it asks for, on its new day", () => {
    const h = bindAccount(A), doc = program(); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ ...doc, moves: Array.from({ length: 4 }, (_, n) => ({ from: shiftCalendarDay(MONDAY, 7 * n), to: shiftCalendarDay(MONDAY, 7 * n + 1) })) }));
    const plan = readTrainingPlan(h, WEDNESDAY)!; expect(plan.days[0]).toEqual({ date: "2027-03-09", workout: doc.days[0].name });
    expect(plan.workouts[0]).toMatchObject({ name: doc.days[0].name, kind: doc.days[0].kind, guide: guideSummary(doc.days[0].guide) });
  });
  it("holds the exercises of a single day with that day, and those of every week with the workout", () => {
    const h = bindAccount(A), doc = program(), last = "2027-03-29"; writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ ...doc, once: [{ date: last, exercises: ["Dead bug"] }] }));
    const plan = readTrainingPlan(h, WEDNESDAY)!; expect(plan.workouts[0].exercises).toEqual(doc.days[0].exercises); expect(plan.days.filter((d) => d.exercises)).toEqual([{ date: last, workout: doc.days[0].name, exercises: ["Dead bug"] }]);
  });
  it("holds a week that was planned by name, after a program that is over too", () => {
    const h = bindAccount(A); writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: MONDAY, count: 2, name: "Upper body" }));
    const named = { covers: { from: MONDAY, to: "2027-04-04" }, days: expect.arrayContaining([{ date: "2027-03-11", workout: "Upper body" }]), workouts: [{ name: "Upper body", kind: null, minutes: null, guide: null, exercises: [] }] };
    expect(readTrainingPlan(h, WEDNESDAY)).toEqual(named);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program("2027-01-04")));
    expect(readTrainingPlan(h, WEDNESDAY)).toEqual({ ...named, covers: { from: "2027-01-04", to: "2027-04-04" } });
  });
  it("holds the runs and the rides beside the program, as long as they are near", () => {
    const h = bindAccount(A), run = toggleEasier(makeEndurancePlan(MONDAY, "run", 330), "run-w1-long"); saveEndurancePlan(h, run); saveEndurancePlan(h, makeEndurancePlan("2027-04-26", "ride", null));
    const plan = readTrainingPlan(h, WEDNESDAY)!; expect(plan).toMatchObject({ days: [], workouts: [] });
    expect(plan.runs).toEqual([{ sport: "run", start: MONDAY, pace: 330, days: expect.any(Array) }, { sport: "ride", start: "2027-04-26", pace: null, days: [{ date: "2027-04-26", workout: "Easy ride" }, { date: "2027-04-28", workout: "Steady ride" }, { date: "2027-05-01", workout: "Long ride" }, { date: "2027-05-03", workout: "Easy ride" }] }]);
    expect(plan.runs![0].days).toHaveLength(12); expect(plan.runs![0].days.slice(0, 4)).toEqual([{ date: MONDAY, workout: "Easy run" }, { date: WEDNESDAY, workout: "Steady run" }, { date: "2027-03-13", workout: "Long run", easier: true }, { date: "2027-03-15", workout: "Easy run" }]);
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program())); expect(readTrainingPlan(h, WEDNESDAY)).toMatchObject({ days: { length: 12 }, runs: { length: 2 } });
    expect(readTrainingPlan(h, "2027-06-01"), "both are over").not.toHaveProperty("runs"); expect(readTrainingPlan(h, "2027-02-20")!.runs, "the rides start too late").toMatchObject([{ sport: "run" }]);
  });
  it("holds all of a plan that starts in four weeks, and no plan that is too long to send", () => {
    const h = bindAccount(A); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(program("2027-04-07")));
    expect(readTrainingPlan(h, WEDNESDAY)!.days).toHaveLength(12);
    const long = program(), list = (x: string) => Array.from({ length: MAX_EXERCISES }, (_, n) => `${n}${x.repeat(115)}`); long.days = long.days.map((d, i) => ({ ...d, name: `${i}${"x".repeat(59)}`, exercises: list("y") }));
    long.once = [WEDNESDAY, FRIDAY, "2027-03-15"].map((date) => ({ date, exercises: list("z") }));
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(long)); expect(readTrainingPlan(h, WEDNESDAY)).toBeUndefined();
  });
  it("is empty with no plan, and never the plan of another account", () => {
    const a = bindAccount(A); writeAccountItem(a, PROGRAM_DOC_KEY, JSON.stringify(program()));
    unbindAccount(); const b = bindAccount(B);
    expect(readTrainingPlan(b, WEDNESDAY)).toEqual({ days: [], workouts: [] });
    expect(readTrainingPlan(a, WEDNESDAY), "a sign-in that is over").toBeUndefined();
    closeAccount(); expect(readTrainingPlan(b, WEDNESDAY), "while the account closes").toBeUndefined();
  });
});
