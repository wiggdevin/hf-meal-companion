// The training plan comes from the phone with the question, and get_training answers with it.
import { describe, expect, it } from "vitest";
import { makeExecutors } from "@/lib/coach/executors";
import { planForCoach, type TrainingPlan } from "@/lib/coach/training-plan";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { defaultPorts } from "@/lib/server/coach-ports";
import { accountClock } from "@/lib/server/day-context";
import { makeFakeDb } from "./_w4c1_db";

const MSG = "3f1b1a2c-0000-4000-8000-000000000302", MONDAY = "2027-03-08", WEDNESDAY = "2027-03-10", FRIDAY = "2027-03-12";
const PLAN: TrainingPlan = { days: [{ date: MONDAY, workout: "Day A" }, { date: FRIDAY, workout: "Day B" }],
  workouts: [{ name: "Day A", kind: "lift", minutes: 35, exercises: ["Squat"] }, { name: "Day B", kind: "run", minutes: null, exercises: [] }] };
const base = { threadId: null, messageId: MSG, text: "What do I train on Friday?", now: `${WEDNESDAY}T12:00:00.000Z`, tz: "UTC" };

describe("the coach's plan", () => {
  it("never costs the person their question when it is malformed", () => {
    expect(coachTurnRequestSchema.parse({ ...base, trainingPlan: PLAN }).trainingPlan).toEqual(PLAN);
    for (const bad of ["x", { days: [] }, { ...PLAN, days: [{ date: "soon", workout: "Day A" }] }]) {
      expect(coachTurnRequestSchema.parse({ ...base, trainingPlan: bad })).toMatchObject(base);
      expect(coachTurnRequestSchema.parse({ ...base, trainingPlan: bad }).trainingPlan).toBeUndefined();
    }
  });
  it("names the weekday of each date, and splits what is ahead from the last week", () => {
    expect(planForCoach(PLAN, WEDNESDAY)).toEqual({ planned: ["Fri 2027-03-12: Day B"], was_planned: ["Mon 2027-03-08: Day A"],
      workouts: [{ name: "Day A", kind: "Lift", minutes: 35, exercises: ["Squat"] }, { name: "Day B", kind: "Run" }] });
    expect(planForCoach(PLAN, "2027-03-13")).toMatchObject({ over: expect.any(String), was_planned: expect.any(Array) });
    expect(planForCoach({ days: [], workouts: [] }, WEDNESDAY)).toEqual({ none: expect.stringContaining("No training plan") });
  });
  it("comes with get_training for the day it is there, and is not said when the phone sent none", async () => {
    const { client } = makeFakeDb({ tables: { health_workouts: [], training_sessions: [], training_import_links: [], training_routines: [], user_settings: [] } });
    const ask = (over: object) => makeExecutors(defaultPorts(client, client, () => MSG, accountClock({ ...base, ...over }, 0))).get_training("a", { from: WEDNESDAY, to: FRIDAY });
    expect(await ask({ trainingPlan: PLAN })).toMatchObject({ workouts: [], plan: { planned: ["Fri 2027-03-12: Day B"] } });
    expect(await ask({ trainingPlan: PLAN, scope: { kind: "page", page: "today", date: "2027-03-20" } }), "today, not the day on screen").toMatchObject({ plan: { planned: ["Fri 2027-03-12: Day B"] } });
    expect(await ask({})).not.toHaveProperty("plan");
  });
});
