import { describe, expect, it } from "vitest";
import { workoutAfter, workoutOn, type PlannedWorkout } from "@/lib/training/active-program";
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import type { NextMeal } from "@/lib/today/board";
import { adjustmentNote, daySentence, easeOff, foodLeft, gainText, isUnadjusted, liftLines, liftTotals, mealsAhead, restDayFood, sleepText, type TodaysWorkout } from "@/lib/training/day-brief";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { finishedSessions, meets, type FinishedWorkout } from "@/lib/training/trained";

const program = { name: "Strong", weeks: 4, schedule: { start: "2027-03-08", count: 2, weekdays: [0, 3] }, days: [
  { name: "Lower A", kind: "lift", minutes: 35, weekday: 0 }, { name: "Easy run", kind: "run", minutes: 25, weekday: 3 }] } as unknown as ProgramDoc;
const meal = (time: string, mark: NextMeal["mark"] = null) => ({ name: "Bean stew", time, mark }) as NextMeal;
const todaysWorkout = (planned: PlannedWorkout | null, done: FinishedWorkout[]): TodaysWorkout => ({ planned, done, met: planned === null ? done.length > 0 : done.some((d) => meets(planned, d)) });
const finishedOn = (date: string, ...from: Parameters<typeof finishedSessions>) => finishedSessions(...from).filter((s) => s.date === date);
const pending = todaysWorkout({ name: "Lower A", kind: "lift", minutes: 35 }, []);
const ran = { id: "r", kind: "run", name: null, minutes: 30, endedAt: "2027-03-08T10:00:00Z" } as const;
const macros = (kcal: number, protein = 100) => ({ kcal, protein, carbs: 0, fat: 0 });
const dynamic = (over: object) => ({ status: "off", recoveryState: "steady", delta: null, exercise: { addedKcal: 0 }, summary: "More.", ...over }) as unknown as LiquidDynamicResult;
let n = 0;
const set = (exercise: string, load: number | null, reps: number | null, over: Partial<TrainingSet> = {}) =>
  ({ id: `s${n++}`, exercise, load, unit: load === null ? null : "lb", reps, side: null, bodyweight: load === null, done: true, removedAt: null, ...over }) as unknown as TrainingSet;
const lift = (id: string, day: string, sets: TrainingSet[]) => ({ sync: "pending", session: { id, kind: "lift", status: "finished", startedAt: `${day}T10:00:00Z`,
  endedAt: `${day}T11:00:00Z`, tz: "UTC", pauses: [], details: { title: null }, sets } as unknown as TrainingSession }) as unknown as LocalTrainingSession;

describe("what the plan holds", () => {
  it.each([["2027-03-08", "Lower A"], ["2027-03-09", undefined], ["2027-03-11", "Easy run"], ["2027-03-07", undefined],
    ["2027-04-01", "Easy run"], ["2027-04-05", undefined]])("%s", (date, name) => { expect(workoutOn(program, null, date)?.name).toBe(name); });
  it("goes by the week planned by hand once the program is over, and by the program alone until then", () => {
    const on = (date: string) => workoutOn(program, "Upper body", date)?.name;
    expect(["2027-03-07", "2027-03-08", "2027-03-09", "2027-04-04", "2027-04-05"].map(on)).toEqual([undefined, "Lower A", undefined, undefined, "Upper body"]);
  });
  it("names the next one, and none after the program ends", () => {
    expect(workoutAfter(program, "2027-03-08")).toEqual({ name: "Easy run", date: "2027-03-11", when: "on Thursday" });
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
    expect(finishedOn("2027-03-08", [held, gone], [row("a"), row("b"), row("c")]).map((d) => [d.id, d.minutes])).toEqual([["a", 60], ["c", null]]);
  });
  it("a lift belongs to the day it began where it began, on the phone and in the account's list", () => {
    const late = lift("a", "2027-03-08", []); Object.assign(late.session, { tz: "America/New_York", startedAt: "2027-03-09T04:30:00Z", endedAt: "2027-03-09T05:20:00Z" });
    const row = { id: "c", kind: "lift" as const, title: null, tz: "America/New_York", startedAt: late.session.startedAt, endedAt: late.session.endedAt };
    expect(finishedOn("2027-03-08", [late], [row]).map((d) => d.id)).toEqual(["a", "c"]); expect(finishedOn("2027-03-09", [late], [row])).toEqual([]);
  });
  it("a copy on this phone gives way to a later one that the account has, but not while it has something to send", () => {
    const held = lift("a", "2027-03-08", [set("Squat", 60, 5)]); Object.assign(held.session, { rev: 3 }); Object.assign(held, { sync: "synced" });
    const row = (rev: number): TrainingSummary => ({ id: "a", kind: "lift", title: "Lower A", tz: "UTC", startedAt: held.session.startedAt, endedAt: held.session.endedAt, rev, minutes: 50, distanceM: null, lifts: [{ exercise: "Row", sets: [] }] });
    const names = (sync: string, recent: TrainingSummary[]) => finishedSessions([{ ...held, sync } as LocalTrainingSession], recent).map((s) => s.lifts!.map((x) => x.exercise));
    expect(names("synced", [row(4)])).toEqual([["Row"]]); expect(names("synced", [row(3)])).toEqual([["Squat"]]); expect(names("pending", [row(4)])).toEqual([["Squat"]]); expect(names("synced", [])).toEqual([["Squat"]]);
  });
  it("a session the account refused proves nothing; the account's own row still counts", () => {
    const refused = { ...lift("a", "2027-03-08", []), blocked: "session_not_found" };
    const row = { id: "a", kind: "lift" as const, title: null, tz: "UTC", startedAt: refused.session.startedAt, endedAt: refused.session.endedAt };
    expect(finishedOn("2027-03-08", [refused], [])).toEqual([]); expect(finishedOn("2027-03-08", [refused], [row])).toHaveLength(1);
  });
  it("another named lift leaves the plan open, and the plan's own name meets it in any case", () => {
    const planned = workoutOn(program, null, "2027-03-08"); const other = { ...ran, kind: "lift" as const, name: "Upper B" };
    expect(todaysWorkout(planned, [other]).met).toBe(false); expect(todaysWorkout(planned, [{ ...other, name: "lower a " }]).met).toBe(true);
  });
  it("the plan's saved routine meets it, and a lift without a name only with the plan's own movements", () => {
    const doc = { ...program, name: "Strong", days: [{ ...program.days[0], exercises: ["Goblet squat", "Row", "Press"] }] } as ProgramDoc;
    const planned = workoutOn(doc, null, "2027-03-08"); const met = (over: object) => todaysWorkout(planned, [{ ...ran, kind: "lift", ...over }]).met;
    expect([met({ name: "Strong · Lower A" }), met({ name: "Other · Lower A" })]).toEqual([true, false]);
    expect([met({ exercises: ["goblet  SQUAT", "Row"] }), met({ exercises: ["Row", "Curl"] }), met({ exercises: [] }), met({})]).toEqual([true, false, false, false]);
    const held = lift("a", "2027-03-08", [set("Row", 40, 8), set("Press", 30, 8, { done: false }), set("Goblet squat", 50, 8)]);
    expect(finishedOn("2027-03-08", [held], [])[0].exercises).toEqual(["Row", "Goblet squat"]);
  });
});
const held = meal("12:30", { verdict: "blocked", reason: "x" });
describe("the sentence", () => {
  it("meals are done only when every place in the plan is eaten", () => {
    const slots = (...eaten: boolean[]) => eaten.map((x) => ({ meal: x ? {} : null, eaten: x })) as unknown as Parameters<typeof mealsAhead>[0];
    expect([mealsAhead(slots(true, true), null), mealsAhead(slots(true, false), null), mealsAhead([], null)]).toEqual(["done", "unplanned", "unplanned"]);
  });
  it.each<[string, Parameters<typeof daySentence>[0], string | null]>([
    ["room before the meal", { workout: pending, meal: meal("18:30"), meals: "next", minutes: 1050 }, "There's time for Lower A before Bean stew at 6:30 pm."],
    ["an easy run of the plan, which has no length", { workout: todaysWorkout({ name: "Easy run", kind: "run", minutes: null }, []), meal: meal("18:30"), meals: "next", minutes: 1045 }, "There's time for Easy run before Bean stew at 6:30 pm."],
    ["the long one of the week takes longer", { workout: todaysWorkout({ name: "Easier long ride", kind: "ride", minutes: null }, []), meal: meal("18:30"), meals: "next", minutes: 1045 }, "Eat first: Bean stew at 6:30 pm. Then Easier long ride."],
    ["no room", { workout: pending, meal: meal("18:30"), meals: "next", minutes: 1080 }, "Eat first: Bean stew at 6:30 pm. Then Lower A."],
    ["the meal is overdue", { workout: pending, meal: meal("12:30"), meals: "next", minutes: 780 }, "Eat first: Bean stew. Then Lower A."],
    ["a meal the rules hold is neither named nor advised", { workout: pending, meal: held, meals: "next", minutes: 780 },
      "Check your next meal on Today before you eat it."],
    ["held after training", { workout: todaysWorkout(null, [ran]), meal: held, meals: "next", minutes: 780 }, "Check your next meal on Today before you eat it."],
    ["held on a quiet day", { workout: todaysWorkout(null, []), meal: held, meals: "next", minutes: 780 }, null],
    ["a meal hours past is not a reason to wait", { workout: pending, meal: meal("08:00"), meals: "next", minutes: 780 }, "Bean stew was planned for 8:00 am and isn't logged. Lower A is still open."],
    ["no meal planned is not all meals eaten", { workout: todaysWorkout(null, [ran]), meal: null, meals: "unplanned", minutes: 780 }, null],
    ["everything done", { workout: todaysWorkout(null, [ran]), meal: null, meals: "done", minutes: 780 }, "Training and meals are done. The rest is sleep."],
    ["done, food hours away", { workout: todaysWorkout(null, [ran]), meal: meal("18:30"), meals: "next", minutes: 800 }, "Next up is Bean stew at 6:30 pm."],
    ["done, food left", { workout: todaysWorkout(null, [ran]), meal: meal("18:30"), meals: "next", minutes: 1050 }, "Now eat: Bean stew, planned for 6:30 pm."],
    ["done, a meal two hours late", { workout: todaysWorkout(null, [ran]), meal: meal("18:30"), meals: "next", minutes: 1230 }, "Now eat: Bean stew, planned for 6:30 pm."],
    ["done, a meal long past", { workout: todaysWorkout(null, [ran]), meal: meal("08:00"), meals: "next", minutes: 1200 }, "Bean stew was planned for 8:00 am and isn't logged."],
    ["rest", { workout: todaysWorkout(null, []), meal: meal("18:30"), meals: "next", minutes: 1050 }, null],
    ["training-day food, nothing picked", { workout: todaysWorkout(null, []), meal: meal("18:30"), meals: "next", minutes: 1050, fuelled: true }, "Your food is set for a training day, and nothing is planned. Pick a lift, run or ride to go with it."],
    ["a session with no meal planned", { workout: pending, meal: null, meals: "unplanned", minutes: 1050 }, null],
  ])("%s", (_, input, words) => { expect(daySentence(input)).toBe(words); });
});
describe("food and sleep", () => {
  it("says what is left, what is over, and that unknown food makes it a limit", () => {
    expect(foodLeft(macros(2000), macros(800, 60), false)).toEqual({ kcal: "1,200 kcal left", protein: "40 g protein left" });
    expect(foodLeft(macros(2000), macros(2100, 120), true)).toEqual({ kcal: "At least 100 kcal over", protein: "Protein reached" });
    expect(foodLeft(macros(2000), macros(800, 60), true).kcal).toBe("Up to 1,200 kcal left");
  });
  it("a short night eases the session and leaves the food alone; after the session it says nothing", () => {
    expect(easeOff({ workout: pending, sleep: 300, dynamic: null, offered: true })).toBe("Short night. Leave two reps in reserve on every set.");
    expect(easeOff({ workout: pending, sleep: 300, dynamic: null })).toBe("Short night. Leave two reps in reserve on every set. Your food isn't cut for it.");
    expect(easeOff({ workout: pending, sleep: 420, dynamic: dynamic({ recoveryState: "recovering" }) })).toContain("still recovering");
    expect(easeOff({ workout: pending, sleep: null, dynamic: null })).toBeNull();
    expect(easeOff({ workout: todaysWorkout(null, [ran]), sleep: 300, dynamic: null })).toBeNull();
    expect(easeOff({ workout: todaysWorkout({ name: "Easy ride", kind: "ride", minutes: null }, []), sleep: 300, dynamic: null, offered: true })).toBe("Short night. Keep the pace easy.");
  });
  it("never says 60 minutes", () => { expect([359.6, 320].map(sleepText)).toEqual(["6 h 0 min", "5 h 20 min"]); });
  it("offers training food only for rest-day numbers nobody chose", () => {
    const base = { workout: pending, dayType: "rest" as const, override: undefined, training: macros(2200), rest: macros(2000), unadjusted: true };
    expect(restDayFood(base)).toEqual({ from: 2000, to: 2200 });
    for (const over of [{ override: "rest" as const }, { dayType: "training-10" as const }, { training: macros(2000) },
      { unadjusted: false }, { workout: todaysWorkout(null, []) }]) expect(restDayFood({ ...base, ...over })).toBeNull();
  });
});
describe("the running adjustment", () => {
  it("is off only when the account says so about the very target on the screen", () => {
    const off = (baseline: object | null) => dynamic({ baseline });
    expect([off(macros(2000)), off(macros(1900)), off(macros(2000, 120)), off(null), dynamic({ status: "active", baseline: macros(2000) }), null].map((d) => isUnadjusted(d, macros(2000))))
      .toEqual([true, false, false, false, false, false]);
  });
  it("is stated beside the plan's own number, and only when it is about the same target", () => {
    const active = dynamic({ status: "active", baseline: macros(2000), dynamic: macros(2180) });
    const added = { ...active, delta: macros(180), exercise: { addedKcal: 180 } } as unknown as LiquidDynamicResult;
    expect(adjustmentNote(active, macros(2000), macros(1100), false)).toBe("With today's adjustment: 1,080 kcal left.");
    expect(adjustmentNote(added, macros(2000), macros(1100), false)).toBe("More. With today's adjustment: 1,080 kcal left.");
    for (const d of [active, added]) expect(adjustmentNote(d, macros(2200), macros(1100), false)).toBeNull();
    expect(adjustmentNote(active, macros(2000, 120), macros(1100), false)).toBeNull(); // Same calories, another split.
    expect(adjustmentNote({ ...added, status: "off" }, macros(2000), macros(0), false)).toBeNull();
  });
});
describe("the finished lift", () => {
  it("adds up sets and weight per unit", () => {
    expect(liftTotals(lift("a", "2027-03-08", [set("Squat", 100, 5), set("Squat", 50, 10, { unit: "kg" }), set("Squat", 100, 5, { done: false }), set("Plank", null, 1)]).session))
      .toEqual({ sets: 3, volume: "500 kg + 500 lb" });
  });
  it("counts three sets for each side as three sets, with all of the weight", () => {
    const sided = (n: number) => Array.from({ length: n }, (_, i) => set("Split squat", 20, 10, { side: i % 2 ? "right" : "left" }));
    expect(liftTotals(lift("a", "2027-03-08", [...sided(6), set("Row", 50, 8)]).session)).toEqual({ sets: 4, volume: "1,600 lb" });
    expect(liftTotals(lift("b", "2027-03-08", sided(5)).session).sets).toBe(3); // The last one had its left side only.
  });
  it("calls a movement that went up on both sides one lift", () => {
    const sides = (exercise: string, left: number, right: number) => [set(exercise, left, 8, { side: "left" }), set(exercise, right, 8, { side: "right" })];
    const told = (...sets: TrainingSet[]) => {
      const now = lift("b", "2027-03-08", sets); return gainText(liftLines(now.session, [now, lift("a", "2027-03-01", [...sides("Split squat", 20, 20), set("Row", 50, 8)])], []));
    };
    expect([told(...sides("Split squat", 25, 25)), told(...sides("Split squat", 25, 20)), told(...sides("Split squat", 25, 25), set("Row", 55, 8)), told(...sides("Split squat", 20, 20))])
      .toEqual(["Stronger on Split squat", "Stronger on Split squat, left", "Stronger on 2 lifts", "That's in the bank"]);
  });
  it("compares each movement with the last lift that had it, gains first", () => {
    const now = lift("c", "2027-03-08", [set("Row", 40, 8), set("Squat", 105, 5), set("Press", 30, 9), set("Curl", 20, 8, { side: "left" })]);
    const old = [lift("a", "2027-03-01", [set("squat", 100, 5), set("Press", 30, 9)]), lift("b", "2027-03-05", [set("Row", 45, 8), set("Curl", 15, 8)])];
    expect(liftLines(now.session, [now, ...old], []).map(({ exercise, best, change, up }) => ({ exercise, best, change, up }))).toEqual([
      { exercise: "Squat", best: "105 lb × 5 reps", change: "Up 5 lb", up: true },
      { exercise: "Row", best: "40 lb × 8 reps", change: "Last time 45 lb", up: false },
      { exercise: "Press", best: "30 lb × 9 reps", change: "Same as last time", up: false },
      { exercise: "Curl, left", best: "20 lb × 8 reps", change: null, up: false }]);
  });
  it("sets only like against like: units, sides, help and unknown loads", () => {
    const was = lift("a", "2027-03-01", [set("Pull-up", -20, 6, { unit: "lb", bodyweight: true }), set("Squat", 60, 5, { unit: "kg" }), set("Hinge", null, 8, { bodyweight: false }), set("Dip", null, 8)]);
    const now = lift("b", "2027-03-08", [set("Pull-up", -10, 6, { unit: "lb", bodyweight: true }), set("Squat", 100, 5), set("Hinge", null, 10, { bodyweight: false }),
      set("Dip", 0, 9, { unit: "lb", bodyweight: true }), set("Curl", 20, 8, { side: "left" }), set("Curl", 25, 8, { side: "right" })]);
    expect(liftLines(now.session, [now, was], []).map((l) => [l.exercise, l.best, l.change])).toEqual([
      ["Pull-up", "bodyweight with 10 lb of help × 6 reps", "10 lb less help"], ["Dip", "bodyweight × 9 reps", "Up 1 rep"], ["Squat", "100 lb × 5 reps", null],
      ["Hinge", "load unknown × 10 reps", null], ["Curl, left", "20 lb × 8 reps", null], ["Curl, right", "25 lb × 8 reps", null]]);
  });
  it("compares with nothing before a lift that was done on another device", () => {
    const now = lift("c", "2027-03-08", [set("Squat", 70, 5)]); const old = lift("a", "2027-03-01", [set("Squat", 60, 5)]);
    const done = (id: string, date: string, kind: "lift" | "run" = "lift") => ({ id, kind, title: null, tz: "UTC", startedAt: `${date}T10:00:00.000Z`, endedAt: `${date}T11:00:00.000Z` });
    const change = (...recent: ReturnType<typeof done>[]) => liftLines(now.session, [now, old], [done("c", "2027-03-08"), ...recent, done("a", "2027-03-01")])[0].change;
    expect([change(), change(done("b", "2027-03-05")), change(done("b", "2027-03-05", "run")), change(done("b", "2027-02-20")), change(done("b", "2027-03-09"))])
      .toEqual(["Up 10 lb", null, "Up 10 lb", "Up 10 lb", "Up 10 lb"]);
    // A saved lift counts once the account's list is read and holds no later copy of it; one that was never sent is only here.
    const saved = { ...old, sync: "synced" as const, session: { ...old.session, rev: 3 } };
    const against = (...list: { rev: number }[]) => liftLines(now.session, [now, saved], list.map((r) => ({ ...done("a", "2027-03-01"), ...r })))[0].change;
    expect([against(), against({ rev: 3 }), against({ rev: 4 })]).toEqual([null, "Up 10 lb", null]);
  });
  it("never compares with a session the account refused", () => {
    const now = lift("b", "2027-03-08", [set("Squat", 100, 5)]); const refused = { ...lift("a", "2027-03-01", [set("Squat", 90, 5)]), blocked: "workout_taken" };
    expect(liftLines(now.session, [now, refused], [])[0].change).toBeNull();
  });
});
