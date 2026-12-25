// The training plan comes from the phone with the question, and get_training answers with it.
import { describe, expect, it } from "vitest";
import { makeExecutors } from "@/lib/coach/executors";
import { lookupTool } from "@/lib/coach/registry";
import { planForCoach, type TrainingPlan } from "@/lib/coach/training-plan";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { defaultPorts } from "@/lib/server/coach-ports";
import { accountClock } from "@/lib/server/day-context";
import { buildCoachContext } from "@/lib/server/coach-context";
import { makeFakeDb } from "./_w4c1_db";

const MSG = "3f1b1a2c-0000-4000-8000-000000000302", MONDAY = "2027-03-08", WEDNESDAY = "2027-03-10", FRIDAY = "2027-03-12";
const PLAN: TrainingPlan = { program: { name: "Strong", week: 1, weeks: 4 }, days: [{ date: MONDAY, workout: "Day A" }, { date: WEDNESDAY, workout: "Day B" }, { date: FRIDAY, workout: "My week" }],
  workouts: [{ name: "Day A", kind: "lift", minutes: 35, guide: "3 × 8 · rest 90 s", exercises: ["Squat"] }, { name: "Day B", kind: "run", minutes: null, guide: null, exercises: [] }, { name: "My week", kind: null, minutes: null, guide: null, exercises: [] }] };
const base = { threadId: null, messageId: MSG, text: "What do I train on Friday?", now: `${WEDNESDAY}T12:00:00.000Z`, tz: "UTC" };

describe("the coach's plan", () => {
  it("never costs the person their question when it is malformed", () => {
    expect(coachTurnRequestSchema.parse({ ...base, trainingPlan: PLAN }).trainingPlan).toEqual(PLAN);
    for (const bad of ["x", { days: [] }, { ...PLAN, days: [{ date: "soon", workout: "Day A" }] }, { ...PLAN, program: { name: "Strong", week: 9, weeks: 4 } }, { ...PLAN, covers: { from: "soon", to: MONDAY } }]) {
      expect(coachTurnRequestSchema.parse({ ...base, trainingPlan: bad })).toMatchObject(base);
      expect(coachTurnRequestSchema.parse({ ...base, trainingPlan: bad }).trainingPlan).toBeUndefined();
    }
  });
  it("says which day is today, names the weekday of each date, and counts the workout of today as ahead", () => {
    expect(planForCoach(PLAN, WEDNESDAY)).toEqual({ today: "Wed 2027-03-10", program: "Strong, week 1 of 4", planned: ["Wed 2027-03-10: Day B", "Fri 2027-03-12: My week"], was_planned: ["Mon 2027-03-08: Day A"],
      workouts: [{ name: "Day A", kind: "Lift", minutes: 35, guide: "3 × 8 · rest 90 s", exercises: ["Squat"] }, { name: "Day B", kind: "Run" }, { name: "My week" }] });
    expect(planForCoach({ ...PLAN, equipment: "dumbbells", days: [{ date: FRIDAY, workout: "Day A", exercises: ["Lunge", "Row"] }] }, WEDNESDAY)).toMatchObject({ equipment: "dumbbells", planned: ["Fri 2027-03-12: Day A (this day only: Lunge, Row)"] });
    const covers = { from: "2027-03-09", to: "2027-03-14" };
    expect(planForCoach({ ...PLAN, covers }, WEDNESDAY), "inside the plan only").toMatchObject({ days_off: ["Thu 2027-03-11", "Sat 2027-03-13", "Sun 2027-03-14"] });
    expect(planForCoach({ ...PLAN, covers: { ...covers, to: "2027-04-30" } }, WEDNESDAY), "of two weeks").toMatchObject({ days_off: { length: 12 } }); expect(planForCoach({ ...PLAN, covers }, MONDAY)).toMatchObject({ days_off: { 0: "Tue 2027-03-09", length: 4 } });
    expect(planForCoach({ ...PLAN, covers }, "2027-03-05"), "from its first day").toMatchObject({ days_off: { 0: "Tue 2027-03-09", length: 4 } });
    expect(planForCoach({ ...PLAN, covers }, "2027-03-13"), "no workout is left to move").not.toHaveProperty("days_off");
    expect(planForCoach(PLAN, "2027-03-13")).toMatchObject({ over: expect.any(String), was_planned: expect.any(Array) });
    expect(planForCoach({ days: [], workouts: [] }, WEDNESDAY)).toEqual({ today: "Wed 2027-03-10", none: expect.stringContaining("next 8 weeks") });
  });
  it("comes with get_training for the day it is there, and is not said when the phone sent none", async () => {
    const { client } = makeFakeDb({ tables: { health_workouts: [], training_sessions: [], training_import_links: [], training_routines: [], user_settings: [] } });
    const ask = (over: object) => makeExecutors(defaultPorts(client, client, () => MSG, accountClock({ ...base, ...over }, 0))).get_training("a", { from: WEDNESDAY, to: FRIDAY });
    expect(await ask({ trainingPlan: PLAN })).toMatchObject({ workouts: [], plan: { today: "Wed 2027-03-10", planned: ["Wed 2027-03-10: Day B", "Fri 2027-03-12: My week"] } });
    // Noon in London is Thursday in Auckland.
    expect(await ask({ trainingPlan: PLAN, tz: "Pacific/Auckland" })).toMatchObject({ plan: { today: "Thu 2027-03-11", planned: ["Fri 2027-03-12: My week"] } });
    expect(await ask({ trainingPlan: PLAN, scope: { kind: "page", page: "today", date: "2027-03-20" } }), "today, not the day on screen").toMatchObject({ plan: { today: "Wed 2027-03-10" } });
    expect(await ask({})).not.toHaveProperty("plan"); expect((await ask({ trainingPlan: PLAN }) as { plan: object }).plan, "no program, no equipment").not.toHaveProperty("library");
    for (const [equipment, core] of [["dumbbells", "Weighted dead bug"], ["bodyweight", "Forearm plank"]]) expect(await ask({ trainingPlan: { ...PLAN, equipment } })).toMatchObject({ plan: { equipment, library: { squat: expect.any(Array), hinge: expect.any(Array), push: expect.any(Array), pull: expect.any(Array), core: expect.arrayContaining([core]), mobility: expect.any(Array) } } });
  });
  it("tells the model what the plan is, and stays out of the prompt", async () => {
    const { description } = lookupTool("get_training")!;
    for (const said of ["`plan` is their training plan", "`today`", "`days_off`", "is a rest day", "for that day only", "`library`", "no weights", "With no `plan` you cannot see it"]) expect(description).toContain(said);
    const { client } = makeFakeDb({ tables: {} });
    expect(await buildCoachContext(client, client, "a", accountClock({ ...base, trainingPlan: PLAN }, 0))).not.toHaveProperty("training");
  });
});
