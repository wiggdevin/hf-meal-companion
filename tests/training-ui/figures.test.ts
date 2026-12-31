/** Typed text as figures, and figures as words: what nobody gave is never a number. */
import { describe, expect, it } from "vitest";
import type { Workout } from "@/lib/health/workouts";
import { clockText, distanceText, fromMetres, lengthText, loadText, loggedFacts, pace, parseFigure, repsText, toMetres } from "@/lib/training/figures";
import { makeWorkoutRow } from "@/tests/health/_training_fixtures";

describe("typed text", () => {
  const load = (text: string) => parseFigure(text, { min: 0, max: 1000 });
  it.each([["62.5", 62.5], ["62,5", 62.5], [" 60 ", 60], ["0", 0], ["62.", 62]])("%s is %d", (text, value) =>
    expect(load(text)).toEqual({ value, valid: true }));
  it("an empty field is left out, not 0", () => expect(load("  ")).toEqual({ value: null, valid: true }));
  it.each(["1,000", "-5", "5e2", "abc", "1001", "."])("%s is refused", (text) =>
    expect(load(text)).toEqual({ value: null, valid: false }));
  it("steps hold", () => {
    expect(parseFigure("7.5", { min: 1, max: 10, step: 0.5 }).valid).toBe(true);
    expect(parseFigure("7.3", { min: 1, max: 10, step: 0.5 }).valid).toBe(false);
  });
});
describe("words", () => {
  it("an unknown figure is named as one", () =>
    expect([loadText({ load: null, unit: null, bodyweight: false }), repsText(null), distanceText(null, "km")])
      .toEqual(["load unknown", "reps unknown", "Unknown"]));
  it("the body, added weight and help", () =>
    expect([null, 10, -20].map((load) => loadText({ load, unit: load === null ? null : "kg", bodyweight: true })))
      .toEqual(["bodyweight", "bodyweight + 10 kg", "bodyweight with 20 kg of help"]));
  it("a distance reads back as it was typed", () => {
    for (const [value, unit] of [[3.1, "mi"], [26.2, "mi"], [5.25, "km"], [0.01, "mi"]] as const)
      expect(fromMetres(toMetres(value, unit), unit)).toBe(String(value));
  });
  it("clocks and lengths", () =>
    expect([clockText(65), clockText(3725), clockText(-3), lengthText(3_725_000), lengthText(0)])
      .toEqual(["1:05", "1:02:05", "0:00", "1 h 2 min 5 s", "0 s"]));
});
describe("pace and speed", () => {
  const MIN = 60_000;
  it.each([
    ["run", 5000, 27.5 * MIN, "km", "5:30 per km"], ["run", 5000, 27.5 * MIN, "mi", "8:51 per mile"], ["run", 42_195, 180 * MIN, "km", "4:16 per km"],
    ["run", 3000, 1_019_700, "km", "5:40 per km"], // 5:39.9 is 5:40, not 5:39.
    ["ride", 25_000, 60 * MIN, "km", "25 km/h"], ["ride", 25_000, 60 * MIN, "mi", "15.5 mph"], ["ride", 12_340, 30 * MIN, "km", "24.7 km/h"], [null, 5000, 30 * MIN, "km", "10 km/h"],
  ] as const)("a %s of %d m in %d ms, in %s", (kind, metres, ms, unit, text) => expect(pace(kind, metres, ms, unit)?.join(" ")).toBe(text));
  it("goes from a slow walk to a world record, and no further", () => {
    const run = (seconds: number) => pace("run", 1000, seconds * 1000, "km")?.[0], ride = (kmh: number) => pace("ride", kmh * 1000, 60 * MIN, "km")?.[0];
    expect([131, 132, 1800, 1801].map(run)).toEqual([undefined, "2:12", "30:00", undefined]); expect([1.9, 2, 80, 81].map(ride)).toEqual([undefined, "2", "80", undefined]);
  });
  it("is nothing where a part of it is missing, and for a lift", () => {
    for (const [metres, ms] of [[null, MIN], [undefined, MIN], [0, MIN], [5000, null], [5000, undefined], [5000, 0], [5000, -MIN], [-5000, MIN], [NaN, MIN], [5000, NaN], [Infinity, MIN]] as const)
      for (const kind of ["run", "ride", null] as const) expect(pace(kind, metres, ms, "km")).toBeNull();
    expect(pace("lift", 5000, 30 * MIN, "km")).toBeNull();
  });
  it("tells of a logged workout what is known of it", () => {
    const facts = (over: Partial<Workout>) => loggedFacts(makeWorkoutRow({ modality: "endurance", start: "2027-03-10T10:00:00Z", end: "2027-03-10T10:30:00Z", ...over }), "km");
    expect(facts({ title: "Easy run", distanceM: 5000, avgHrBpm: 147.6 })).toEqual(["5 km", "6:00 per km", "148 bpm on average"]);
    expect(facts({ distanceM: 5000 })).toEqual(["5 km", "10 km/h"]); // A run or a ride: nobody knows, and the speed is true of both.
    expect([facts({ title: "Dog walk", distanceM: 2500 }), facts({ title: "Easy run", distanceM: 50 }), facts({ distanceM: 3 }), facts({ distanceM: 0 }), facts({})]).toEqual([["2.5 km"], ["0.05 km"], [], [], []]);
    expect(facts({ modality: "strength", distanceM: 300, avgHrBpm: 112 })).toEqual(["112 bpm on average"]);
  });
});
