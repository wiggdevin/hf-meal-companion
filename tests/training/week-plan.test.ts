import { describe, expect, it } from "vitest";
import { buildProgram, buildProgramFromTemplate, type BuilderAnswers } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY, type DayGuide } from "@/lib/training/program-library";
import { progressionHint, repRange } from "@/lib/training/progression";
import type { PriorPerformance } from "@/lib/training/schema";
import { dayInWeek, programDayInWeek, weekGuide, weekSteps } from "@/lib/training/week-plan";

const START = "2027-03-08"; // A Monday.
const lift = (reps: string, sets = 3): DayGuide => ({ mode: "lift", sets, reps, restSeconds: 90, rpe: "RPE 7" });
const reps = (g: DayGuide) => (g.mode === "distance" ? `${g.metres}` : g.mode === "lift" ? `${g.sets} × ${g.reps}` : `${g.rounds} × ${g.workSeconds}/${g.restSeconds}`);
const weeks = (g: DayGuide, equipment: "dumbbells" | "bodyweight" = "dumbbells") => [1, 2, 3, 4].map((w) => reps(weekGuide(g, w, equipment)));
const lifted = (load: number, each: number[]): PriorPerformance => ({ sessionId: "s", startedAt: `${START}T09:00:00Z`,
  sets: each.map((n) => ({ load, unit: "lb" as const, reps: n, rpe: null, side: null, bodyweight: false })) });

describe("the weeks of a program", () => {
  it("takes the lower half of the range, then the upper half, and does that again with more weight", () => {
    expect(weeks(lift("6–10"))).toEqual(["3 × 6–8", "3 × 8–10", "3 × 6–8", "3 × 8–10"]);
    expect(weeks(lift("8–12", 4))).toEqual(["4 × 8–10", "4 × 10–12", "4 × 8–10", "4 × 10–12"]);
    expect(weeks(lift("8–10"))).toEqual(["3 × 8–9", "3 × 9–10", "3 × 8–9", "3 × 9–10"]);
    expect(weeks(lift("5"))).toEqual(["3 × 5", "3 × 5", "3 × 5", "3 × 5"]); // One number is no range to split.
  });
  it("adds a set where there is no weight to add", () => {
    expect(weeks(lift("6–10"), "bodyweight")).toEqual(["3 × 6–8", "3 × 8–10", "4 × 6–8", "4 × 8–10"]);
  });
  it("makes rounds, holds and runs longer", () => {
    expect(weeks({ mode: "interval", rounds: 3, workSeconds: 40, restSeconds: 20 })).toEqual(["3 × 40/20", "3 × 45/15", "4 × 40/20", "4 × 45/15"]);
    expect(weeks({ mode: "interval", rounds: 4, workSeconds: 45, restSeconds: 12 })[1]).toBe("4 × 50/10"); // Never less than 10 s to change over.
    expect(weeks({ mode: "interval", rounds: 2, workSeconds: 40, restSeconds: 15, holdOnly: true })).toEqual(["2 × 40/15", "2 × 45/15", "2 × 50/15", "2 × 55/15"]);
    expect(weeks({ mode: "interval", rounds: 1, workSeconds: 1800, restSeconds: 0 })).toEqual(["1 × 1800/0", "1 × 1800/0", "1 × 2100/0", "1 × 2100/0"]);
  });
  it("asks for the next weight in week 3 when week 2 was reached, by the rule of the live lift", () => {
    const guide = lift("6–10"), offer = (week: number, prior: PriorPerformance) => progressionHint(prior, weekGuide(guide, week, "dumbbells"))?.load ?? null;
    expect(offer(2, lifted(30, [8, 8, 8]))).toBeNull(); // Week 2 is more reps at the same weight.
    expect(offer(3, lifted(30, [10, 9, 8]))).toBe(35);
    expect(offer(3, lifted(30, [9, 8, 7]))).toBeNull();
    expect(offer(4, lifted(35, [8, 7, 7]))).toBeNull();
    expect(offer(1, lifted(35, [10, 9, 8]))).toBe(40); // The same program again goes on from there.
  });
  it("gives a date the guide of its week, and nothing on a rest day or past the end", () => {
    const doc = buildProgramFromTemplate("strength-foundation", { today: START });
    const on = (date: string) => { const d = programDayInWeek(doc, date); return d && `${d.name} ${reps(d.guide)}`; };
    expect([on("2027-03-08"), on("2027-03-09"), on("2027-03-15"), on("2027-03-26"), on("2027-04-05")])
      .toEqual(["Full Body A 3 × 6–8", null, "Full Body A 3 × 8–10", "Full Body C 3 × 6–8", null]);
  });
  it("says a longer workout takes longer", () => {
    const at = (id: "strength-foundation" | "hybrid-run-lift", equipment: "dumbbells" | "bodyweight", day: number) => {
      const doc = buildProgramFromTemplate(id, { today: START, equipment }); return [1, 3].map((w) => dayInWeek(doc, doc.days[day], w).minutes);
    };
    expect(at("strength-foundation", "dumbbells", 0)).toEqual([35, 35]);
    expect(at("strength-foundation", "bodyweight", 0)).toEqual([35, 45]);
    expect(at("hybrid-run-lift", "dumbbells", 1)).toEqual([30, 35]);
  });
  it("says what is new in each week in a few words", () => {
    const steps = (id: (typeof PROGRAM_LIBRARY)[number]["id"], equipment?: "bodyweight" | "gym") =>
      weekSteps(buildProgramFromTemplate(id, { today: START, equipment })).map((s) => s.title);
    expect(steps("strength-foundation")).toEqual(["Learn the moves", "2 more reps", "Review the load", "2 more reps"]);
    expect(steps("strength-foundation", "bodyweight")).toEqual(["Learn the moves", "2 more reps", "One more set", "2 more reps"]);
    expect(steps("strength-foundation", "gym")).toEqual(steps("strength-foundation"));
    expect(steps("express-25")).toEqual(["Find your pace", "5 s longer", "One more round", "5 s longer"]);
    expect(steps("mobility-recovery")).toEqual(["Find your range", "Hold 5 s longer", "Hold 5 s longer", "Hold 5 s longer"]);
    expect(weekSteps(buildProgramFromTemplate("hybrid-run-lift", { today: START }))[2].detail).toBe("3 sets of 6–8 reps, check your last two lifts before adding weight. Runs are 5 min longer.");
  });
  it("never asks for less than the week before, in any program that can be built", () => {
    for (const t of PROGRAM_LIBRARY) for (const equipment of t.equipment) for (const level of ["new", "some", "regular"] as const) for (const lengthMinutes of [25, 35, 45] as const) {
      const doc = buildProgram({ goal: t.goal, level, days: 4, equipment, lengthMinutes } satisfies BuilderAnswers, { today: START });
      for (const day of doc.days) {
        const load = [1, 2, 3, 4].map((w) => {
          const g = weekGuide(day.guide, w, equipment), range = repRange(g);
          if (g.mode !== "lift") return g.mode === "interval" ? g.rounds * g.workSeconds : g.metres ?? 0;
          return g.sets * (range!.low + (w > 2 && equipment !== "bodyweight" ? 4 : 0)); // More weight for fewer reps is no step back.
        });
        expect([load[1] >= load[0], load[3] >= load[1], load[3] >= load[2]], `${t.id} ${day.name} ${load}`).toEqual([true, true, true]);
      }
    }
  });
});
