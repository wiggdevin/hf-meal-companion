import { describe, expect, it } from "vitest";
import { guideForExercise } from "@/lib/training/imported-guide";
import { planSlots } from "@/lib/training/plan-slots";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import type { ExerciseTarget } from "@/lib/training/program-library";
import { liveGuide, routineCue, type RoutineDay } from "@/lib/training/routine-day";
import { setPlan } from "@/lib/training/set-plan";
import { liftPath } from "@/lib/training/week-calendar";
import { dayInWeek, weekSteps } from "@/lib/training/week-plan";
import { progressionHint, repRange } from "@/lib/training/progression";
import type { PriorPerformance } from "@/lib/training/schema";

const lift = { mode: "lift" as const, sets: 2, reps: "8–12", restSeconds: 120, rpe: "RPE 7" };
type Set = PriorPerformance["sets"][number];
const set = (over: Partial<Set> = {}): Set => ({ side: null, load: 50, unit: "lb", reps: 12, rpe: 7, bodyweight: false, ...over });
const prior = (...sets: Set[]) => ({ sets, sessionId: "s", startedAt: "2027-03-01T09:00:00Z" });

describe("double progression", () => {
  it("waits when the side carrying more weight misses the rep target", () => {
    const left = set({ side: "left" }), right = set({ side: "right", load: 55, reps: 9 });
    expect(progressionHint(prior(left, right, left, right), lift)).toBeNull();
  });
  it("requires all sets before increasing bodyweight reps", () => {
    expect(progressionHint(prior(set({ bodyweight: true, load: null, reps: 8 })), lift)).toBeNull();
  });
});

const goal: ExerciseTarget = { name: "Row", sets: 2, low: 8, high: 12, unit: "reps" };
const hold: ExerciseTarget = { name: "Plank", sets: 3, low: 20, high: 30, unit: "seconds" };
const today = "2027-03-15";
const logged = (date: string, ...sets: Set[]) => ({ kind: "lift" as const, date, lifts: [{ exercise: "  ROW ", sets }] });
const good = (date: string, override: Partial<Set> = {}) => logged(date, set(override), set(override));
const normal = [good("2027-03-01"), good("2027-03-08")];

describe("a four-week set plan", () => {
  it("adds one step only with two comparable efforts on different days", () => {
    const answer = (entries: typeof normal) => setPlan(goal, 3, today, today, "normal", entries);
    expect(answer(normal)).toMatchObject({ count: 2, load: "55 lb", reps: [8, 8] });
    expect(answer([...normal].reverse())).toEqual(answer(normal));
    expect(answer([normal[1]])).toMatchObject({ load: "50 lb", reps: [12, 12] });
    expect(answer([normal[1], normal[1]])).toMatchObject({ load: "50 lb" });
    for (const other of [{ load: 60 }, { unit: "kg" as const }, { reps: 10 }, { rpe: 9 }, { rpe: null }]) {
      expect(answer([good("2027-03-01", other), normal[1]]).load).toBe("50 lb");
    }
    expect(answer(normal.map(({ date }) => good(date, { load: 35, unit: "kg" })))).toMatchObject({ load: "37.5 kg", reps: [8, 8] });
    expect(answer(normal.map(({ date }) => good(date, { load: 5 })))).toMatchObject({ load: "5 lb" });
    expect(answer([...normal, logged("2027-03-09", set(), set({ reps: 9 }))])).toMatchObject({ load: "50 lb", reps: [12, 10] });
  });
  it("does not project today's load to the next session, add on poor recovery or increase on week one", () => {
    expect(setPlan(goal, 4, "2027-03-22", today, "normal", normal)).toMatchObject({ load: null, reps: [] });
    for (const recovery of ["unknown", "hold"] as const) expect(setPlan(goal, 3, today, today, recovery, normal).load).toBe("50 lb");
    expect(setPlan(goal, 3, today, today, "ease", normal)).toMatchObject({ count: 1, load: null });
    expect(setPlan({ ...goal, sets: 3 }, 1, today, today, "normal", normal)).toMatchObject({ count: 2, load: "50 lb" });
    expect(setPlan(hold, 2, today, today, "normal", normal)).toMatchObject({ count: 3, load: null });
  });
  it("does not invent loads or skip over incomplete and hard sessions", () => {
    const answer = (entries: typeof normal) => setPlan(goal, 3, today, today, "normal", entries);
    expect(answer([]).load).toBeNull();
    expect(answer([good("2026-11-01")]).load).toBeNull();
    expect(answer([good("2027-03-20")]).load).toBeNull();
    expect(answer([...normal, good(today)]).load).toBeNull();
    for (const other of [{ unit: "kg" as const }, { reps: null }, { rpe: null }, { load: null }, { rpe: 9 }, { reps: 4 }]) {
      expect(answer([...normal, logged("2027-03-10", set(), set(other))]).load).toBeNull();
    }
    const left = set({ side: "left", rpe: null }), right = set({ side: "right", reps: 9 });
    expect(answer([...normal, logged("2027-03-09", left, right, left)]).load).toBeNull();
    expect(answer([...normal, logged("2027-03-09", left, right, left, right)])).toMatchObject({ reps: [10, 9] });
  });
});

describe("an imported routine in Train", () => {
  it("keeps the per-exercise guide, applies the first week cap and avoids one-session progression", () => {
    const doc = buildProgramFromTemplate("hypertrophy-split", { today: "2027-03-01", days: 4 });
    doc.sourceTitle = "Imported routine";
    const day = doc.days[0];
    day.exercises = ["Row", "Plank"];
    day.guide = { ...lift, targets: [goal, hold] };
    const first = dayInWeek(doc, day, 1).guide, second = dayInWeek(doc, day, 2).guide;
    const row = guideForExercise(first, "ROW"), plank = guideForExercise(second, "Plank");
    expect(row).toMatchObject({ sets: 2, reps: "8–12" });
    expect(progressionHint(prior(set(), set()), row)).toBeNull();
    expect(guideForExercise(first, "Plank")).toMatchObject({ sets: 2, reps: "20–30 s" });
    expect(plank).toMatchObject({ sets: 3, reps: "20–30 s" });
    expect(repRange(plank)).toBeNull();
    expect(guideForExercise(second, "Other")).toBeUndefined();
    expect(weekSteps(doc)[3].title).toMatch(/Review/);
    const c = { today: "2027-03-01", program: doc, slots: planSlots(doc, []), trained: [], knownFrom: null };
    expect(liftPath(c, day.name, "Plank").map((x) => x.ask)).toEqual(["2 × 20–30 s", "3 × 20–30 s", "3 × 20–30 s", "3 × 20–30 s"]);
  });
});


describe("today’s routine in Train", () => {
  it("applies a lighter or shorter session only for today and never cancels low recovery", () => {
    const big = { ...goal, sets: 5 };
    expect(setPlan(big, 3, today, today, "normal", normal, "easy")).toMatchObject({ count: 4, reps: [8, 8, 8, 8], load: null });
    expect(setPlan(big, 3, today, today, "ease", normal, "short")).toMatchObject({ count: 3, reps: [8, 8, 8], load: null });
    expect(setPlan(hold, 1, today, today, "normal", normal, "short")).toMatchObject({ count: 1, reps: [20], load: null });
    expect(setPlan(goal, 3, today, today, "normal", normal, "rest")).toMatchObject({ count: 0, reps: [], load: null, reason: /Rest/ });
    expect(setPlan(goal, 4, "2027-03-22", today, "ease", normal, "rest")).toMatchObject({ count: 2, reps: [], load: null });
  });

  it("matches an unchanged program and the original day only, and leaves the saved guide untouched", () => {
    const doc = buildProgramFromTemplate("hypertrophy-split", { today: "2027-03-01", days: 4 });
    doc.sourceTitle = "Imported routine";
    const day = doc.days[0];
    day.weekday = 0;
    day.exercises = ["Row", "Plank"];
    day.guide = { ...lift, targets: [goal, hold] };
    const read: RoutineDay = { program:doc, readings:[], changes:new Map(), date: today, start: "2027-03-01", recovery: "normal", summary: "", mode: "usual",
      day: { weekday: 0, kind: "lift", name: day.name, exercises: [goal, hold], note: "", minutes: 45 } };
    const cue = routineCue(doc, today, read, normal);
    expect(cue?.targets[0].plan.load).toBe("55 lb");
    expect(routineCue(doc, today, { ...read, recovery: "hold" }, normal)?.targets[0].plan.load).toBe("50 lb");
    expect(routineCue(doc, today, read, null)?.targets[0].plan.load).toBeNull();
    const light = routineCue(doc, today, { ...read, recovery: "ease" }, normal);
    expect(guideForExercise(liveGuide(day.guide, light), "Plank")).toMatchObject({ sets: 2, reps: "20 s" });
    expect(guideForExercise(day.guide, "Plank")).toMatchObject({ sets: 3, reps: "20–30 s" });
    expect(liveGuide(day.guide, routineCue(doc, today, { ...read, mode: "rest" }, normal))).toBeUndefined();
    expect(routineCue(doc, today, { ...read, date: "2027-03-08" }, normal)).toBeNull();
    expect(routineCue(doc, today, { ...read, program:{...doc,id:"new"} }, normal)).toBeNull();
    expect(routineCue({ ...doc, sourceTitle: "Custom" }, today, read, normal)?.targets[0].plan.load).toBe("55 lb");
  });
});

describe("progression on native programs",()=>{
  it("never raises the load after missed upper reps, an edit, an unpaired side or duplicate days",()=>{
    const upper={...goal,weekly:true,progressionHigh:14};
    expect(setPlan(upper,3,today,today,"normal",normal).load).toBe("50 lb");
    expect(setPlan({...goal,holdLoad:true},3,today,today,"normal",normal).load).toBeNull();
    expect(setPlan({...goal,bodyweightOnly:true},3,today,today,"normal",normal).load).toBeNull();
    expect(setPlan({...goal,unit:"per side"},3,today,today,"normal",normal).load).toBeNull();
    expect(setPlan(goal,3,today,today,"normal",[...normal,normal[0]]).load).toBe("50 lb");
  });
  it("advances only the common achievement across both sides and respects the logged unit",()=>{
    const goalSide={...goal,unit:"per side" as const};
    const pair=(date:string,reps=12)=>{
      const left=set({side:"left",rpe:null,unit:"kg",load:25}),right=set({side:"right",unit:"kg",load:25});
      return logged(date,left,right,left,{...right,reps});
    };
    const next=(n:number)=>setPlan(goalSide,3,today,today,"normal",[pair("2027-03-01"),pair("2027-03-08",n)]);
    expect(next(12)).toMatchObject({load:"27.5 kg",unit:"kg",reps:[8,8]});
    expect(next(10)).toMatchObject({load:"25 kg",reps:[12,11]});
    expect(next(7).load).toBeNull();
  });
  it("keeps bodyweight weightless and adds at most one rep across the whole exercise",()=>{
    const bw={load:null,bodyweight:true,unit:null};
    const worked=normal.map(({date})=>good(date,{...bw,reps:9}));
    expect(setPlan(goal,2,today,today,"normal",worked)).toMatchObject({load:"Bodyweight",unit:null,reps:[10,9]});
    const top=normal.map(({date})=>good(date,bw));
    expect(setPlan(goal,4,today,today,"normal",top)).toMatchObject({load:"Bodyweight",unit:null,reps:[12,12]});
  });
});
