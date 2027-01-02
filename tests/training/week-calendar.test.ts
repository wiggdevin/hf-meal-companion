import { describe, expect, it } from "vitest";
import type { Trained } from "@/lib/training/trained";
import { makeEndurancePlan, toggleEasier } from "@/lib/training/endurance-plan";
import { buildProgramFromTemplate, toggleProgramWeekday } from "@/lib/training/program-builder";
import type { LiftedExercise } from "@/lib/training/schema";
import { askOf, planSlots, runSlots } from "@/lib/training/plan-slots";
import { countsFor, countsToday, dayCard, liftPath, nextCard, weekCards, workoutOf, type Calendar } from "@/lib/training/week-calendar";

// Monday 2027-03-01, on Mondays, Tuesdays, Thursdays and Saturdays.
const doc = buildProgramFromTemplate("strength-foundation", { today: "2027-03-01", days: 4 });
const [A, B, C, D] = doc.days;
const sets = (load: number | null, reps: number[], over = {}): LiftedExercise["sets"] => reps.map((r) => ({ load, unit: load === null ? null : "lb" as const, reps: r, rpe: null, side: null, bodyweight: load === null, ...over }));
let n = 0;
const did = (date: string, name: string | null, over: Partial<Trained> = {}): Trained => ({ id: `s${n++}`, kind: "lift", name, date, startedAt: `${date}T10:00:00Z`, endedAt: `${date}T10:33:20Z`,
  minutes: 33.3, distanceM: null, lifts: [], ...over });
const lifts = (day: typeof A, load: number, reps: number[]) => ({ lifts: day.exercises.map((exercise) => ({ exercise, sets: sets(load, reps) })) });
const cal = (today: string, trained: Trained[], over: Partial<Calendar> = {}): Calendar =>
  ({ today, program: doc, slots: planSlots(doc, trained), schedule: null, endurance: [], runs: runSlots(over.endurance ?? [], trained), trained, knownFrom: "2027-01-01", distanceUnit: "km", ...over });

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
  it.each([[4, "2027-03-05"], [5, "2027-03-06"], [6, "2027-03-07"]])("a workout made up %i days late in its own week is that one, not the next week's", (_, date) => {
    const c = cal("2027-03-08", [did(date, "Full Body A")]);
    expect(c.slots.filter((s) => s.done).map((s) => s.date)).toEqual(["2027-03-01"]); expect(dayCard(c, "2027-03-08")).toMatchObject({ state: "now", title: "Full Body A" });
  });
  it("a day early for this week is nearer than most of a week late for the last one", () => {
    const c = cal("2027-03-13", [did("2027-03-12", "Full Body D")]);
    expect(c.slots.filter((s) => s.done).map((s) => s.date)).toEqual(["2027-03-13"]); expect(dayCard(c, "2027-03-06").state).toBe("missed");
    expect(cal("2027-03-13", [did("2027-03-10", "Full Body D")]).slots.filter((s) => s.done).map((s) => s.date)).toEqual(["2027-03-06"]);
  });
  it("what was done before the program began is not a part of it", () => {
    expect(cal("2027-03-01", [did("2027-02-28", "Full Body A")]).slots.some((s) => s.done)).toBe(false);
  });
  it("a program that is changed while it runs goes on with its next workout", () => {
    const p = buildProgramFromTemplate("strength-foundation", { today: "2027-03-01", days: 3 }), trained = [did("2027-03-01", "Full Body A"), did("2027-03-03", "Full Body B")];
    const next = toggleProgramWeekday(buildProgramFromTemplate("strength-foundation", { today: "2027-03-03", days: 3, held: p }), 4), c = cal("2027-03-03", trained, { program: next, slots: planSlots(next, trained) });
    expect(next.schedule.weekdays).toEqual([0, 2, 5]); expect(["2027-03-03", "2027-03-06", "2027-03-08"].map((d) => [dayCard(c, d).state, dayCard(c, d).title])).toEqual([["done", "Full Body B"], ["planned", "Full Body C"], ["planned", "Full Body A"]]);
    expect(buildProgramFromTemplate("strength-foundation", { today: "2027-04-02", days: 3, held: p }).days[0]).toMatchObject({ name: "Full Body A", weekday: 4 }); // Its weeks are over, so it begins again.
  });
  it("a run of the runs plan is not the run of the program on another day", () => {
    const hybrid = buildProgramFromTemplate("hybrid-run-lift", { today: "2027-03-01", days: 4 }), run = (date: string, name: string) => did(date, name, { kind: "run", lifts: null });
    const trained = [run("2027-03-02", "Easy Run"), run("2027-03-05", "Steady run")], c = cal("2027-03-06", trained, { program: hybrid, slots: planSlots(hybrid, trained), endurance: [makeEndurancePlan("2027-03-03", "run", null)] });
    expect(dayCard(c, "2027-03-06")).toMatchObject({ state: "now", title: "Steady Run" }); expect([dayCard(c, "2027-03-02").state, dayCard(c, "2027-03-05").state]).toEqual(["done", "done"]);
  });
  it("a run or a ride with the name of a lift is not that lift, on no day", () => {
    for (const kind of ["run", "ride"] as const) for (const date of ["2027-03-01", "2027-03-02"]) expect(cal("2027-03-03", [did(date, "Full Body A", { kind, lifts: null })]).slots.some((s) => s.done)).toBe(false);
    expect(countsFor(cal("2027-03-03", []), { kind: "run", name: "Full Body A", date: "2027-03-03" })).toEqual([]);
  });
  it("says for which date of the program a lift counts, also across the end of a week", () => {
    const c = cal("2027-03-07", [did("2027-03-01", "Full Body A")]), on = (name: string) => countsFor(c, { kind: "lift", name, date: "2027-03-07" });
    expect(on("Full Body A")).toEqual(["2027-03-08"]); expect(on("Strength Foundation · Full Body A")).toEqual(["2027-03-08"]); expect(on("Full Body D")).toEqual(["2027-03-06"]); expect(on("Curls")).toEqual([]);
  });
  it("offers an open day for today only where it would count for that day", () => {
    const c = cal("2027-03-10", [did("2027-03-01", "Full Body A"), did("2027-03-08", "Full Body A")]), counts = (date: string) => countsToday(c, dayCard(c, date));
    expect(["2027-03-02", "2027-03-04", "2027-03-06", "2027-03-09", "2027-03-11", "2027-03-13", "2027-03-15"].map(counts)).toEqual([false, false, true, true, true, false, false]);
  });
  it("a run made up on another day counts when it was logged for that day", () => {
    const ran = (date: string, name: string | null) => did(date, name, { kind: "run", lifts: null }), plan = makeEndurancePlan("2027-03-01", "run", null), endurance = [toggleEasier(plan, plan.sessions[2].id)];
    const c = (trained: Trained[]) => cal("2027-03-08", trained, { program: null, slots: [], endurance });
    expect(dayCard(c([ran("2027-03-04", "Steady run")]), "2027-03-03")).toMatchObject({ state: "done", title: "Steady run", note: "Done on Thu 4" });
    expect(dayCard(c([ran("2027-03-04", null)]), "2027-03-03").state).toBe("missed"); expect(dayCard(c([ran("2027-03-03", null)]), "2027-03-03")).toMatchObject({ state: "done", title: "Steady run" });
    expect(dayCard(c([ran("2027-03-07", "Easier long run")]), "2027-03-06")).toMatchObject({ state: "done", title: "Easier long run" });
    const hybrid = buildProgramFromTemplate("hybrid-run-lift", { today: "2027-03-01", days: 4 }), run = hybrid.days.findIndex((d) => d.kind === "run"), date = planSlots(hybrid, [])[run].date;
    expect(planSlots(hybrid, [ran("2027-03-07", hybrid.days[run].name)]).filter((s) => s.done).map((s) => s.date)).toEqual([date]);
  });
  it("calls a day rest only where the program covers it", () => {
    const mid = buildProgramFromTemplate("strength-foundation", { today: "2027-03-04", days: 3 }), at = (date: string, knownFrom: string | null) => dayCard(cal("2027-03-04", [], { program: mid, slots: planSlots(mid, []), knownFrom }), date).title;
    expect([at("2027-03-02", null), at("2027-03-02", "2027-01-01"), at("2027-03-06", null), at("2027-04-06", null)]).toEqual(["Not known", "Nothing recorded", "Rest", "Nothing planned"]);
    expect(weekCards(cal("2027-03-04", [], { program: mid, slots: planSlots(mid, []) }), "2027-03-08").map((d) => d.mark)).toEqual(["B", null, "C", null, "A", null, null]); // It began on a Friday, with A.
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
  it("tells the food around it what is still open that day, as long as that week makes it", () => {
    const planned = (c: Calendar, date = c.today) => { const { planned: p, met, done } = workoutOf(c, date); return [p && [p.name, p.kind, p.minutes], met, done.length]; };
    const none = { ...doc, equipment: "bodyweight" as const }, run = { endurance: [makeEndurancePlan("2027-03-04", "run", null)] };
    expect(planned(cal("2027-03-01", [], { program: none, slots: planSlots(none, []) }))).toEqual([["Full Body A", "lift", 35], false, 0]);
    expect(planned(cal("2027-03-15", [], { program: none, slots: planSlots(none, []) }))).toEqual([["Full Body A", "lift", 45], false, 0]); // One more set of everything.
    expect(planned(cal("2027-03-01", [did("2027-03-01", "Full Body A")]))).toEqual([["Full Body A", "lift", 35], true, 1]);
    expect(planned(cal("2027-03-02", [did("2027-03-01", "Full Body B")]))).toEqual([null, false, 0]); // Done a day early.
    expect(planned(cal("2027-03-06", [did("2027-03-06", "Full Body D")], run))).toEqual([["Steady run", "run", null], false, 1]); expect(planned(cal("2027-03-05", [], run))).toEqual([null, false, 0]);
    expect(planned(cal("2027-03-04", [], { ...run, program: null, slots: [], endurance: [makeEndurancePlan("2027-03-04", "ride", null)] }))).toEqual([["Easy ride", "ride", null], false, 0]);
  });
  it("asks in one line for what is still open, and says when the rest was done", () => {
    const ask = (trained: Trained[], over: Partial<Calendar> = {}) => { const x = askOf(cal("2027-03-06", trained, over), "2027-03-06"); return x && [x.name, x.minutes, x.doneOn]; }, run = { endurance: [makeEndurancePlan("2027-03-04", "run", null)] };
    expect(ask([])).toEqual(["Full Body D", 35, null]); expect(ask([did("2027-03-05", "Full Body D")])).toEqual(["Full Body D", 35, "2027-03-05"]);
    expect(ask([did("2027-03-05", "Full Body D")], run)).toEqual(["Steady run", null, null]); // The run of the same day is still open.
    expect(ask([did("2027-03-05", "Full Body D"), did("2027-03-06", null, { kind: "run", lifts: null })], run)).toEqual(["Steady run", null, "2027-03-06"]);
    expect(askOf(cal("2027-03-05", [did("2027-03-05", "Arms")]), "2027-03-05")).toBeNull(); // Nothing was planned, whatever was done.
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

describe("workouts of the workout log", () => {
  const log = (date: string, kind: Trained["kind"], over: Partial<Trained> = {}) => did(date, kind === null ? "Cardio" : null, { kind, lifts: null, logged: "From Apple Health", ...over }), WED = "2027-03-03";
  const plan = (sport: "run" | "ride", start = "2027-03-01") => ({ program: null, slots: [], endurance: [makeEndurancePlan(start, sport, null)] });
  it("ticks off the lift of its day, and says that its exercises are not known", () => {
    const c = cal("2027-03-04", [log("2027-03-02", "lift")]);
    expect(dayCard(c, "2027-03-02")).toMatchObject({ state: "done", title: "Full Body B", mark: "B", minutes: 33, sets: null, sessionId: null, note: "From Apple Health. The exercises were not recorded" });
    expect(liftPath(c, B.name, B.exercises[0])[0]).toMatchObject({ state: "done", did: null, load: null });
  });
  it("any run counts on a run day and a ride on a ride day, and cardio without a name for either", () => {
    const state = (sport: "run" | "ride", kind: Trained["kind"]) => { const day = dayCard(cal("2027-03-04", [log(WED, kind)], plan(sport)), WED); return [day.title, day.kind, day.note]; };
    expect(state("run", "run")).toEqual(["Steady run", "run", "From Apple Health"]); expect(state("ride", "ride")).toEqual(["Steady ride", "ride", "From Apple Health"]);
    expect([state("run", null)[0], state("ride", null)[0]]).toEqual(["Steady run", "Steady ride"]); expect(state("run", "ride")).toEqual(["Ride", "ride", "From Apple Health. Steady run was planned"]);
    expect(dayCard(cal("2027-03-04", [log("2027-03-02", null)]), "2027-03-02")).toMatchObject({ state: "done", title: "Cardio", kind: null, mark: null, note: "From Apple Health. Full Body B was planned" });
    expect(dayCard(cal("2027-03-02", [log("2027-03-02", null)]), "2027-03-02")).toMatchObject({ state: "now", title: "Full Body B", note: "Cardio done" });
  });
  it("counts on its own day only, so a second one ticks off no other day", () => {
    const c = cal("2027-03-04", [log("2027-03-01", "lift", { name: "Full Body A" }), log("2027-03-01", "lift", { name: "Full Body B" }), log("2027-03-03", "lift", { name: "Full Body B" })]);
    expect(c.slots.filter((s) => s.done).map((s) => s.date)).toEqual(["2027-03-01"]); expect(dayCard(c, "2027-03-02").state).toBe("missed"); expect(dayCard(c, "2027-03-01").note).toContain("Also Full Body B");
    const runs = cal("2027-03-04", [log(WED, "run"), log(WED, "run", { name: "Easy run" })], plan("run")); expect(runs.runs.filter((s) => s.done).map((s) => s.date)).toEqual([WED]);
  });
  it("one run does not do two planned ones", () => {
    const hybrid = buildProgramFromTemplate("hybrid-run-lift", { today: "2027-03-01", days: 4 }), date = planSlots(hybrid, []).find((s) => s.day.kind === "run")!.date;
    const both = (trained: Trained[]) => { const slots = planSlots(hybrid, trained), runs = runSlots([makeEndurancePlan(date, "run", null), makeEndurancePlan(date, "ride", null)], trained, slots); return [slots, runs].map((x: readonly { date: string; done: Trained | null }[]) => x.filter((s) => s.date === date && s.done).length); };
    expect(both([log(date, null)])).toEqual([1, 0]); expect(both([log(date, null), log(date, null)])).toEqual([1, 1]);
  });
  it("gives way to a session of Train, which knows what was lifted", () => {
    const c = cal("2027-03-04", [log("2027-03-02", "lift", { endedAt: "2027-03-02T07:00:00Z" }), did("2027-03-02", B.name, { id: "mine", ...lifts(B, 30, [8]) })]);
    expect(dayCard(c, "2027-03-02")).toMatchObject({ sessionId: "mine", note: "Also Lift" });
    const hand = cal("2027-03-01", [log("2027-03-01", "lift"), did("2027-03-01", "Gym", { id: "mine" })], { program: null, slots: [], schedule: { start: "2027-03-01", count: 2, name: "Gym" } }); expect(dayCard(hand, "2027-03-01").sessionId).toBe("mine");
  });
  it("goes by the run and not by other cardio, and by the longest of two", () => {
    const run = cal("2027-03-04", [log(WED, null, { minutes: 50 }), log(WED, "run", { minutes: 30 })], plan("run")); expect(dayCard(run, WED)).toMatchObject({ title: "Steady run", minutes: 30, note: "From Apple Health. Also Cardio" });
    const two = [log("2027-03-02", "lift", { minutes: 6 }), log("2027-03-02", "lift", { minutes: 50 })]; expect(dayCard(cal("2027-03-04", two), "2027-03-02")).toMatchObject({ title: "Full Body B", minutes: 50 });
    const hand = { program: null, slots: [], schedule: { start: "2027-03-02", count: 2 as const, name: "Gym" } }; expect(dayCard(cal("2027-03-04", two, hand), "2027-03-02")).toMatchObject({ title: "Gym", minutes: 50 });
    const both = [log(WED, null), log(WED, "run")], endurance = [makeEndurancePlan("2027-03-01", "run", null), makeEndurancePlan("2027-03-01", "ride", null)];
    expect(cal("2027-03-04", both, { ...plan("run"), endurance }).runs.filter((s) => s.date === WED).map((s) => [s.sport, s.done?.kind])).toEqual([["run", "run"], ["ride", null]]);
  });
  it("a lift is not the run or the swim that a week planned by hand is named after", () => {
    const state = (name: string) => dayCard(cal("2027-03-04", [log("2027-03-02", "lift")], { program: null, slots: [], schedule: { start: "2027-03-02", count: 2, name } }), "2027-03-02");
    expect(["Running", "Marathon training", "Swimming"].map((name) => state(name).note)).toEqual(["Running", "Marathon training", "Swimming"].map((name) => `From Apple Health. The exercises were not recorded. ${name} was planned`));
    expect(["Training", "Gym"].map((name) => state(name).title)).toEqual(["Training", "Gym"]);
  });
  it("a lift is no mobility flow", () => {
    const flows = buildProgramFromTemplate("mobility-recovery", { today: "2027-03-01", days: 3 }), on = (trained: Trained[]) => dayCard(cal("2027-03-04", trained, { program: flows, slots: planSlots(flows, trained) }), "2027-03-01");
    expect(on([log("2027-03-01", "lift")])).toMatchObject({ title: "Lift", note: `From Apple Health. The exercises were not recorded. ${flows.days[0].name} was planned` });
    expect(on([did("2027-03-01", flows.days[0].name)])).toMatchObject({ state: "done", title: flows.days[0].name });
  });
  it("is not the lift of a day when it carries the name of another day", () => {
    expect(dayCard(cal("2027-03-04", [log("2027-03-02", "lift", { name: "full body c" })]), "2027-03-02")).toMatchObject({ title: "full body c", note: "From Apple Health. The exercises were not recorded. Full Body B was planned" });
    expect(dayCard(cal("2027-03-04", [log("2027-03-02", "lift", { name: "Weights" })]), "2027-03-02").title).toBe("Full Body B");
  });
});

describe("the way of one exercise", () => {
  const squat = A.exercises[0];
  it("without a weight on record it expects none", () => {
    expect(liftPath(cal("2027-03-01", []), A.name, squat).map((x) => [x.state, x.ask, x.load])).toEqual([["now", "3 × 6–8", null], ["planned", "3 × 8–10", null], ["planned", "3 × 6–8", null], ["planned", "3 × 8–10", null]]);
  });
  it("never schedules a weight increase simply because week three arrived", () => {
    const c = cal("2027-03-04", [did("2027-03-01", A.name, lifts(A, 30, [7, 8, 7]))]), path = liftPath(c, A.name, squat);
    expect(path.map((x) => x.load)).toEqual([30, null, null, null]); expect(path[0]).toMatchObject({ state: "done", reps: [7, 8, 7] });
    expect(path.map((x) => x.step)).toEqual([null, "+2 reps", null, "+2 reps"]);
  });
  it("leaves future loads blank pending effort and recovery", () => {
    const upTo = (reps: number[]) => liftPath(cal("2027-03-13", [did("2027-03-01", A.name, lifts(A, 30, [8, 8, 8])), did("2027-03-08", A.name, lifts(A, 30, reps))]), A.name, squat).map((x) => x.load);
    expect(upTo([10, 10, 10])).toEqual([30, 30, null, null]); expect(upTo([7, 7, 7])).toEqual([30, 30, null, null]);
  });
  it("keeps actual loads even when later sessions have no suggested load", () => {
    const loads = (id: "express-25" | "strength-foundation", equipment: "dumbbells" | "bodyweight" | "gym") => {
      const p = buildProgramFromTemplate(id, { today: "2027-03-01", equipment }), day = p.days.find((d) => d.kind === "lift")!, trained = [did("2027-03-01", day.name, lifts(day, 20, [8, 8, 8]))];
      return liftPath(cal("2027-03-02", trained, { program: p, slots: planSlots(p, trained) }), day.name, day.exercises[0]).map((x) => x.load);
    };
    expect(loads("strength-foundation", "gym")).toEqual([20, null, null, null]);
    expect([loads("express-25", "dumbbells"), loads("strength-foundation", "bodyweight"), loads("strength-foundation", "dumbbells")]).toEqual([[20, null, null, null], [20, null, null, null], [20, null, null, null]]);
  });
  it("leaves the warm-up out, and says every weight where the sets differ", () => {
    const first = (...all: LiftedExercise["sets"][]) => liftPath(cal("2027-03-02", [did("2027-03-01", A.name, { lifts: [{ exercise: squat, sets: all.flat() }] })]), A.name, squat)[0];
    expect(first(sets(15, [12]), sets(30, [8, 8, 8]))).toMatchObject({ load: 30, reps: [8, 8, 8], did: "8, 8, 8" });
    expect(first(sets(15, [15, 15]), sets(30, [8, 8, 8])).did).toBe("8, 8, 8"); expect(first(sets(30, [8, 8, 8]), sets(35, [5])).did).toBe("30 × 8, 8, 8 · 35 × 5");
    const p = buildProgramFromTemplate("express-25", { today: "2027-03-01", equipment: "dumbbells" }), day = p.days[0], round = [did("2027-03-01", day.name, { lifts: [{ exercise: day.exercises[0], sets: [...sets(10, [12]), ...sets(12, [11]), ...sets(14, [10])] }] })];
    expect(liftPath(cal("2027-03-02", round, { program: p, slots: planSlots(p, round) }), day.name, day.exercises[0])[0].did).toBe("10 × 12 · 12 × 11 · 14 × 10"); // Every round of a circuit counts.
    expect(first(sets(30, [8, 8]), sets(25, [8]))).toMatchObject({ load: 30, reps: [8, 8, 8], did: "30 × 8, 8 · 25 × 8" });
    expect(first(sets(20, [8], { unit: "kg" }), sets(40, [8, 8]))).toMatchObject({ load: 20, unit: "kg", did: "20 kg × 8 · 40 lb × 8, 8" });
  });
  it("an exercise that was left out was skipped, and one nobody knows of has no word", () => {
    const week = (session: Partial<Trained>, exercise = squat) => liftPath(cal("2027-03-02", [did("2027-03-01", A.name, session)]), A.name, exercise)[0];
    expect([week(lifts(A, 30, [8]), "Something else").did, week({ lifts: null }).did, week({ lifts: [{ exercise: squat, sets: sets(null, [8]).map((s) => ({ ...s, reps: null })) }] }).did]).toEqual(["Skipped", null, "Done"]);
  });
  it("counts a set for each side once, and gives bodyweight no weight", () => {
    const both = [...sets(20, [8, 7], { side: "left" }), ...sets(20, [9, 9], { side: "right" })];
    const c = cal("2027-03-04", [did("2027-03-01", A.name, { lifts: [{ exercise: squat, sets: both }, { exercise: A.exercises[1], sets: sets(null, [12, 10]) }] })]);
    expect(dayCard(c, "2027-03-01").sets).toBe(4); expect(liftPath(c, A.name, squat)[0]).toMatchObject({ load: 20, reps: [8, 7] }); expect(liftPath(c, A.name, A.exercises[1])[0]).toMatchObject({ load: null, unit: null, reps: [12, 10] });
  });
  it("expects no weight from bodyweight or help, whatever comes next is", () => {
    const next = (load: number | null, reps: number) => liftPath(cal("2027-03-08", [did("2027-03-01", A.name, { lifts: [{ exercise: squat, sets: sets(load, [reps, reps, reps], { bodyweight: true }) }] })]), A.name, squat)[1].load;
    expect([next(null, 10), next(null, 8), next(-20, 10), next(10, 10), next(10, 8)]).toEqual([null, null, null, null, null]);
  });
  it("a missed week has no figure", () => { expect(liftPath(cal("2027-03-10", []), B.name, B.exercises[0])[0]).toMatchObject({ state: "missed", load: null }); expect([C, D]).toHaveLength(2); });
});
