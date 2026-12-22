import { describe, expect, it } from "vitest";
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import type { NextMeal } from "@/lib/today/board";
import { daySentence, easeOff, finishedOn, foodLeft, foodMoved, lastNight, liftLines, liftTotals, restDayFood, sleepText, todaysWorkout, workoutAfter,
  workoutOn } from "@/lib/training/day-brief";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";

const program = { weeks: 4, schedule: { start: "2027-03-08", count: 2, weekdays: [0, 3] }, days: [
  { name: "Lower A", kind: "lift", minutes: 35, weekday: 0 }, { name: "Easy run", kind: "run", minutes: 25, weekday: 3 }] } as unknown as ProgramDoc;
const meal = (time: string, mark: NextMeal["mark"] = null) => ({ name: "Bean stew", time, mark }) as NextMeal;
const pending = todaysWorkout({ name: "Lower A", kind: "lift", minutes: 35 }, []);
const ran = { id: "r", kind: "run", name: null, minutes: 30, endedAt: "2027-03-08T10:00:00Z" } as const;
const macros = (kcal: number, protein = 100) => ({ kcal, protein, carbs: 0, fat: 0 });
const dynamic = (over: object) => ({ status: "off", recoveryState: "steady", delta: null, exercise: { addedKcal: 0 }, summary: "More.", ...over }) as unknown as LiquidDynamicResult;
let n = 0;
const set = (exercise: string, load: number | null, reps: number | null, over: Partial<TrainingSet> = {}) =>
  ({ id: `s${n++}`, exercise, load, unit: load === null ? null : "lb", reps, side: null, bodyweight: load === null, done: true, removedAt: null, ...over }) as unknown as TrainingSet;
const lift = (id: string, day: string, sets: TrainingSet[]) => ({ sync: "synced", session: { id, kind: "lift", status: "finished", startedAt: `${day}T10:00:00Z`,
  endedAt: `${day}T11:00:00Z`, pauses: [], details: { title: null }, sets } as unknown as TrainingSession }) as unknown as LocalTrainingSession;

describe("what the plan holds", () => {
  it.each([["2027-03-08", "Lower A"], ["2027-03-09", undefined], ["2027-03-11", "Easy run"], ["2027-03-07", undefined],
    ["2027-04-01", "Easy run"], ["2027-04-05", undefined]])("%s", (date, name) => { expect(workoutOn(program, null, date)?.name).toBe(name); });
  it("names the next one, and none after the program ends", () => {
    expect(workoutAfter(program, "2027-03-08")).toEqual({ name: "Easy run", when: "on Thursday" });
    expect(workoutAfter(program, "2027-03-10")?.when).toBe("tomorrow");
    expect(workoutAfter({ ...program, days: program.days.slice(0, 1) }, "2027-03-08")?.when).toBe("next Monday");
    expect(workoutAfter(program, "2027-04-01")).toBeNull();
  });
  it("a lift on the plan is not met by a run", () => {
    const planned = workoutOn(program, null, "2027-03-08");
    expect(todaysWorkout(planned, [ran]).met).toBe(false); expect(todaysWorkout(planned, [{ ...ran, kind: "lift" }]).met).toBe(true);
  });
  it("counts a session once when the phone and the account both hold it, and a discarded one never", () => {
    const held = lift("a", "2027-03-08", []); const gone = lift("b", "2027-03-08", []); gone.session.status = "discarded";
    const row = (id: string) => ({ id, kind: "lift" as const, title: null, tz: "UTC", startedAt: held.session.startedAt, endedAt: held.session.endedAt });
    expect(finishedOn("2027-03-08", [held, gone], [row("a"), row("b"), row("c")]).map((d) => [d.id, d.minutes])).toEqual([["a", 60], ["c", 60]]);
  });
});
describe("the sentence", () => {
  it.each<[string, Parameters<typeof daySentence>[0], string]>([
    ["room before the meal", { workout: pending, meal: meal("18:30"), minutes: 1050, after: null }, "There's time for Lower A before Bean stew at 6:30 pm."],
    ["no room", { workout: pending, meal: meal("18:30"), minutes: 1080, after: null }, "Eat first: Bean stew at 6:30 pm. Then Lower A."],
    ["the meal is overdue", { workout: pending, meal: meal("12:30"), minutes: 780, after: null }, "Eat first: Bean stew. Then Lower A."],
    ["a meal the rules hold is not named", { workout: pending, meal: meal("12:30", { verdict: "unknown", reason: "x" }), minutes: 780, after: null }, "Eat first: your next meal. Then Lower A."],
    ["done, food left", { workout: todaysWorkout(null, [ran]), meal: meal("18:30"), minutes: 1050, after: null }, "Training's done. Now eat: Bean stew, planned for 6:30 pm."],
    ["rest", { workout: todaysWorkout(null, []), meal: meal("18:30"), minutes: 1050, after: { name: "Lower A", when: "tomorrow" } }, "Rest day. Lower A is next, tomorrow."],
  ])("%s", (_, input, words) => { expect(daySentence(input)).toBe(words); });
});
describe("food and sleep", () => {
  it("says what is left, what is over, and that unknown food makes it a limit", () => {
    expect(foodLeft(macros(2000), macros(800, 60), false)).toEqual({ kcal: "1,200 kcal left", protein: "40 g protein left" });
    expect(foodLeft(macros(2000), macros(2100, 120), true)).toEqual({ kcal: "At least 100 kcal over", protein: "Protein reached" });
    expect(foodLeft(macros(2000), macros(800, 60), true).kcal).toBe("Up to 1,200 kcal left");
  });
  it("a short night eases the session and leaves the food alone; after the session it says nothing", () => {
    expect(easeOff({ workout: pending, sleep: 300, dynamic: null })).toBe("Short night. Leave two reps in reserve on every set. Your food isn't cut for it.");
    expect(easeOff({ workout: pending, sleep: 420, dynamic: dynamic({ recoveryState: "recovering" }) })).toContain("still recovering");
    expect(easeOff({ workout: pending, sleep: null, dynamic: null })).toBeNull();
    expect(easeOff({ workout: todaysWorkout(null, [ran]), sleep: 300, dynamic: null })).toBeNull();
    expect(lastNight([{ date: "2027-03-08", minutes: 400 }, { date: "2027-03-07", minutes: 300 }], "2027-03-08")).toBe(300);
  });
  it("never says 60 minutes", () => { expect([359.6, 320].map(sleepText)).toEqual(["6 h 0 min", "5 h 20 min"]); });
  it("offers training food only for rest-day numbers nobody chose", () => {
    const base = { workout: pending, dayType: "rest" as const, override: undefined, training: macros(2200), rest: macros(2000), dynamic: dynamic({}) };
    expect(restDayFood(base)).toEqual({ from: 2000, to: 2200 });
    for (const over of [{ override: "rest" as const }, { dayType: "training-10" as const }, { training: macros(2000) },
      { dynamic: dynamic({ status: "active" }) }, { workout: todaysWorkout(null, []) }]) expect(restDayFood({ ...base, ...over })).toBeNull();
  });
  it("claims more food only when the engine added it", () => {
    const moved = { delta: { kcal: 180 }, exercise: { addedKcal: 180 } };
    expect(foodMoved(dynamic({ ...moved, status: "active" }))).toBe("More."); expect(foodMoved(dynamic(moved))).toBeNull();
    expect(foodMoved(dynamic({ status: "active", delta: { kcal: 50 } }))).toBeNull();
  });
});
describe("the finished lift", () => {
  it("adds up sets and weight per unit", () => {
    expect(liftTotals(lift("a", "2027-03-08", [set("Squat", 100, 5), set("Squat", 50, 10, { unit: "kg" }), set("Squat", 100, 5, { done: false }), set("Plank", null, 1)]).session))
      .toEqual({ sets: 3, volume: "500 kg + 500 lb" });
  });
  it("compares each movement with the last lift that had it, gains first", () => {
    const now = lift("c", "2027-03-08", [set("Row", 40, 8), set("Squat", 105, 5), set("Press", 30, 9), set("Curl", 20, 8, { side: "left" })]);
    const old = [lift("a", "2027-03-01", [set("squat", 100, 5), set("Press", 30, 9)]), lift("b", "2027-03-05", [set("Row", 45, 8), set("Curl", 15, 8)])];
    expect(liftLines(now.session, [now, ...old], 4)).toEqual([
      { exercise: "Squat", best: "105 lb × 5 reps", change: "Up 5 lb", up: true },
      { exercise: "Row", best: "40 lb × 8 reps", change: "Last time 45 lb", up: false },
      { exercise: "Press", best: "30 lb × 9 reps", change: "Same as last time", up: false },
      { exercise: "Curl", best: "20 lb × 8 reps", change: null, up: false }]);
  });
});
