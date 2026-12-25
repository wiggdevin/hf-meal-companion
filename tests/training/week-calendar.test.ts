import { describe, expect, it } from "vitest";
import type { Trained } from "@/lib/training/day-brief";
import { makeEndurancePlan } from "@/lib/training/endurance-plan";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import type { LiftedExercise } from "@/lib/training/schema";
import { dayCard, liftPath, nextCard, planSlots, weekCards, type Calendar } from "@/lib/training/week-calendar";

// Monday 2027-03-01, on Mondays, Tuesdays, Thursdays and Saturdays.
const doc = buildProgramFromTemplate("strength-foundation", { today: "2027-03-01", days: 4 });
const [A, B, C, D] = doc.days;
const sets = (load: number | null, reps: number[], over = {}): LiftedExercise["sets"] => reps.map((r) => ({ load, unit: load === null ? null : "lb" as const, reps: r, rpe: null, side: null, bodyweight: load === null, ...over }));
let n = 0;
const did = (date: string, name: string | null, over: Partial<Trained> = {}): Trained => ({ id: `s${n++}`, kind: "lift", name, date, startedAt: `${date}T10:00:00Z`, endedAt: `${date}T10:33:20Z`,
  minutes: 33.3, distanceM: null, lifts: [], ...over });
const lifts = (day: typeof A, load: number, reps: number[]) => ({ lifts: day.exercises.map((exercise) => ({ exercise, sets: sets(load, reps) })) });
const cal = (today: string, trained: Trained[], over: Partial<Calendar> = {}): Calendar =>
  ({ today, program: doc, slots: planSlots(doc, trained), schedule: null, endurance: [], trained, knownFrom: "2027-01-01", distanceUnit: "km", ...over });

describe("a week on the calendar", () => {
  it("says of every day what it is", () => {
    const days = weekCards(cal("2027-03-04", [did("2027-03-01", "Full Body A", lifts(A, 30, [7, 8, 7]))]), "2027-03-01");
    expect(days.map((d) => `${d.state} ${d.mark ?? "-"}`)).toEqual(["done A", "missed B", "rest -", "now C", "rest -", "planned D", "rest -"]);
    expect(days[0]).toMatchObject({ title: "Full Body A", minutes: 33, sets: 12, note: null }); expect(days[0].moves[0]).toEqual({ exercise: A.exercises[0], load: 30, unit: "lb" });
    expect(days[3]).toMatchObject({ title: "Full Body C", minutes: 35, line: "3 × 6–8. Learn the moves", sets: null });
  });
  it("does not call a day missed that the account's list does not reach, or that nobody could read", () => {
    expect(dayCard(cal("2027-03-04", [], { knownFrom: null }), "2027-03-02").state).toBe("unknown");
    expect(dayCard(cal("2027-03-04", [], { knownFrom: "2027-03-02" }), "2027-03-01").state).toBe("unknown");
    expect(dayCard(cal("2027-03-04", [], { knownFrom: "2027-03-02" }), "2027-03-02").state).toBe("missed");
  });
  it("a workout done a day late or early is done once, and its own day says when", () => {
    const late = cal("2027-03-04", [did("2027-03-03", "Full Body B")]);
    expect(dayCard(late, "2027-03-02")).toMatchObject({ state: "done", title: "Full Body B", note: "Done on Wed 3" }); expect(dayCard(late, "2027-03-03")).toMatchObject({ state: "done", mark: "B", note: null });
    expect(late.slots.filter((s) => s.done)).toHaveLength(1);
    const early = cal("2027-03-05", [did("2027-03-05", "Strength Foundation · Full Body D")]);
    expect(dayCard(early, "2027-03-06")).toMatchObject({ state: "done", note: "Done on Fri 5" }); expect(nextCard(early, "2027-03-05")).toMatchObject({ date: "2027-03-08", title: "Full Body A" });
  });
  it("two sessions of one name are two workouts, not the same one twice", () => {
    const c = cal("2027-03-09", [did("2027-03-01", "Full Body A"), did("2027-03-08", "Full Body A")]);
    expect(c.slots.filter((s) => s.done).map((s) => s.date)).toEqual(["2027-03-01", "2027-03-08"]);
  });
  it("something else done on a past day is what that day was; today the plan stays open", () => {
    const run = (date: string) => did(date, null, { kind: "run", distanceM: 5200, lifts: null });
    expect(dayCard(cal("2027-03-04", [run("2027-03-02")]), "2027-03-02")).toMatchObject({ state: "done", kind: "run", title: "Run", mark: "run", line: "5.2 km", sets: null, note: "Full Body B was planned" });
    expect(dayCard(cal("2027-03-04", [run("2027-03-04")]), "2027-03-04")).toMatchObject({ state: "now", title: "Full Body C", note: "Run done" });
  });
  it("shows the runs plan and the week planned by hand too", () => {
    const c = cal("2027-03-01", [], { endurance: [makeEndurancePlan("2027-03-01", "run", null)] });
    expect(dayCard(c, "2027-03-01")).toMatchObject({ title: "Full Body A", note: "Also planned: Easy run" }); expect(dayCard(c, "2027-03-03")).toMatchObject({ state: "planned", kind: "run", title: "Steady run", mark: "run" });
    const hand = cal("2027-03-01", [], { program: null, slots: [], schedule: { start: "2027-03-01", count: 2, name: "Gym" } });
    expect(weekCards(hand, "2027-03-01").map((d) => d.state)).toEqual(["now", "rest", "rest", "planned", "rest", "rest", "rest"]);
    expect(dayCard(hand, "2027-03-04")).toMatchObject({ title: "Gym", mark: null, line: null, moves: [] });
  });
  it("after the last workout there is no next one", () => { expect(nextCard(cal("2027-03-27", []), "2027-03-27")).toBeNull(); });
});

describe("the way of one exercise", () => {
  const squat = A.exercises[0];
  it("without a weight on record it expects none", () => {
    expect(liftPath(cal("2027-03-01", []), A.name, squat).map((x) => [x.state, x.ask, x.load])).toEqual([["now", "3 × 6–8", null], ["planned", "3 × 8–10", null], ["planned", "3 × 6–8", null], ["planned", "3 × 8–10", null]]);
  });
  it("keeps the weight for the second week, and is one step up from the third", () => {
    const c = cal("2027-03-04", [did("2027-03-01", A.name, lifts(A, 30, [7, 8, 7]))]), path = liftPath(c, A.name, squat);
    expect(path.map((x) => x.load)).toEqual([30, 30, 35, 35]); expect(path[0]).toMatchObject({ state: "done", reps: [7, 8, 7] });
    expect(path.map((x) => x.step)).toEqual([null, "+2 reps", "+5 lb", "+2 reps"]);
  });
  it("offers the next weight only where the live session will", () => {
    const upTo = (reps: number[]) => liftPath(cal("2027-03-13", [did("2027-03-01", A.name, lifts(A, 30, [8, 8, 8])), did("2027-03-08", A.name, lifts(A, 30, reps))]), A.name, squat).map((x) => x.load);
    expect(upTo([10, 10, 10])).toEqual([30, 30, 35, 35]); expect(upTo([7, 7, 7])).toEqual([30, 30, 30, 30]);
  });
  it("counts a set for each side once, and gives bodyweight no weight", () => {
    const both = [...sets(20, [8, 7], { side: "left" }), ...sets(20, [9, 9], { side: "right" })];
    const c = cal("2027-03-04", [did("2027-03-01", A.name, { lifts: [{ exercise: squat, sets: both }, { exercise: A.exercises[1], sets: sets(null, [12, 10]) }] })]);
    expect(liftPath(c, A.name, squat)[0]).toMatchObject({ load: 20, reps: [8, 7] }); expect(liftPath(c, A.name, A.exercises[1])[0]).toMatchObject({ load: null, unit: null, reps: [12, 10] });
  });
  it("a missed week has no figure", () => { expect(liftPath(cal("2027-03-10", []), B.name, B.exercises[0])[0]).toMatchObject({ state: "missed", load: null }); expect([C, D]).toHaveLength(2); });
});
