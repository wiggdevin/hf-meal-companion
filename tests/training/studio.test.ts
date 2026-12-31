import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { priorDraft } from "@/components/training/sets";
import { stepped } from "@/components/training/studio/SetConsole";
import { movementMedia } from "@/lib/training/movement-clips";
import { harderThan, isBodyweightMove, isOneSided, movementGuideFor } from "@/lib/training/movement-guide";
import { plannedSetsDone, progressionHint, repRange } from "@/lib/training/progression";
import type { PriorPerformance } from "@/lib/training/schema";
import { setCount } from "@/lib/training/shared";
import { allCatalogMovements, loadStep } from "@/lib/training/strength-program";
import manifest from "@/public/training-clips/manifest.json";

const guide = { mode: "lift" as const, sets: 3, reps: "8–10", restSeconds: 90, rpe: "RPE 6–7" };
type PriorSet = PriorPerformance["sets"][number];
const set = (over: Partial<PriorSet> = {}) => ({ side: null, load: 40, unit: "lb", loadKind: "weight", reps: 10, rpe: 7, ...over }) as PriorSet;
const prior = (...sets: PriorSet[]) => ({ startedAt: "2026-12-20T10:00:00.000Z", sets }) as PriorPerformance;

describe("progressionHint", () => {
  it("offers one step up and the bottom of the range after every planned set reached the top", () => {
    expect(repRange(guide)).toMatchObject({ low: 8 });
    expect(progressionHint(prior(set(), set(), set()), guide)).toEqual({ load: 45, unit: "lb", reps: 8, topReps: 10 });
    expect(progressionHint(prior(set({ load: 20, unit: "kg" }), set({ load: 20, unit: "kg" }), set({ load: 20, unit: "kg" })), guide))
      .toMatchObject({ load: 22.5, unit: "kg" });
  });
  it("steps up by what the bar, the machine or the dumbbell can take", () => {
    const next = (exercise: string, unit: "lb" | "kg") => progressionHint(prior(set({ unit }), set({ unit }), set({ unit })), guide, loadStep(exercise))?.load;
    expect(["Goblet squat", "Bench press", " barbell  ROW ", "Something of their own"].map((x) => [next(x, "lb"), next(x, "kg")])).toEqual(Array(4).fill([45, 42.5]));
    expect(["Back squat", "Conventional deadlift", "Leg press", "Cable crunch"].map((x) => [next(x, "lb"), next(x, "kg")])).toEqual(Array(4).fill([50, 45]));
  });
  it.each([["a set short of the top", prior(set(), set(), set({ reps: 9 }))], ["too few sets", prior(set(), set())],
    ["mixed loads", prior(set(), set(), set({ load: 35 }))], ["a set that was too hard", prior(set(), set(), set({ rpe: 9 }))],
    ["no load", prior(set({ load: null, unit: null }), set({ load: null, unit: null }), set({ load: null, unit: null }))]])(
    "stays quiet after %s", (_, p) => expect(progressionHint(p, guide)).toBeNull());
  it("wants the planned sets on both sides when sides are used", () => {
    const left = set({ side: "left" }), right = set({ side: "right" });
    expect(progressionHint(prior(left, left, right), guide)).toBeNull();
    expect(progressionHint(prior(left, right, left, right, left, right), guide)).toMatchObject({ load: 45 });
  });
  it("lets the weaker side decide", () => {
    const left = (over = {}) => set({ side: "left", ...over }), right = (over = {}) => set({ side: "right", ...over });
    const both = (l: object, r: object) => progressionHint(prior(left(l), right(r), left(l), right(r), left(l), right(r)), guide);
    expect(both({ load: 45 }, { load: 40 })).toEqual({ load: 45, unit: "lb", reps: 8, topReps: 10, side: "right" }); // The left side waits for the right one.
    expect(both({ reps: 12 }, { reps: 9 })).toBeNull(); expect(both({ load: 45 }, { load: 40, reps: 9 })).toBeNull();
    expect(both({}, { rpe: 9 })).toBeNull(); expect(both({}, { load: 20, unit: "kg" })).toBeNull();
    expect(progressionHint(prior(set(), left(), right(), left(), right()), guide)).toMatchObject({ load: 45 }); // One set with both together, two for each side.
  });
  it("gives bodyweight one more rep, then something harder, and counts the sides alike", () => {
    const body = (over = {}) => set({ bodyweight: true, load: null, unit: null, ...over }), three = (over = {}) => progressionHint(prior(body(over), body(over), body(over)), guide);
    expect(progressionHint(prior(body(), body({ reps: 8 }), body()), guide)).toEqual({ load: null, unit: null, reps: 9, topReps: 10, bodyweight: true, why: "reps" });
    expect(three()).toEqual({ load: null, unit: null, reps: 8, topReps: 10, bodyweight: true, why: "harder" }); expect(three({ load: 0, unit: "kg" })).toMatchObject({ load: null, why: "harder" });
    expect(three({ load: 10, unit: "lb" })).toEqual({ load: 15, unit: "lb", reps: 8, topReps: 10, bodyweight: true });
    expect(three({ load: 10, unit: "lb", reps: 8 })).toMatchObject({ load: 10, unit: "lb", reps: 9, why: "reps" });
    expect(three({ load: -20, unit: "lb" })).toMatchObject({ load: -15 }); expect(three({ load: -5, unit: "lb" })).toMatchObject({ load: null, bodyweight: true, reps: 8 });
    expect(three({ rpe: 9 })).toBeNull(); expect(three({ reps: null })).toBeNull(); expect(progressionHint(prior(body(), body()), guide)).toBeNull(); // Too few sets at the top.
    const sides = (l: number, r: number) => progressionHint(prior(...[1, 2, 3].flatMap(() => [body({ side: "left", reps: l }), body({ side: "right", reps: r })])), guide);
    expect(sides(10, 7)).toMatchObject({ reps: 8, why: "reps" }); expect(sides(10, 12)).toMatchObject({ why: "harder" });
    expect(progressionHint(prior(body({ side: "left" }), body({ side: "left" }), body({ side: "left" })), guide)).toBeNull();
    expect(progressionHint(prior(body(), body({ load: 10, unit: "lb" }), body()), guide)).toBeNull();
  });
  it("stays quiet without a lift guide", () => expect(progressionHint(prior(set(), set(), set()), undefined)).toBeNull());
});

describe("sides and bodyweight in the library", () => {
  it("counts a set for each side as one, and a plan only when both are there", () => {
    const of = (...sides: ("left" | "right" | null)[]) => sides.map((side) => ({ side })), three = of("left", "right", "left", "right", "left", "right");
    expect([setCount(three), setCount(three.slice(0, 5)), setCount(of(null, null)), setCount(of(null, "left", "right"))]).toEqual([3, 3, 2, 2]);
    expect([three, three.slice(0, 5), of("left", "left", "left"), of(null, null, null), of(null, "left", "right", "left", "right")].map((s) => plannedSetsDone(s, 3))).toEqual([true, false, false, true, true]);
  });
  it("asks for sides where one set is for one side, and knows no name by likeness", () => {
    expect(["Dumbbell split squat", " reverse  LUNGE", "Dumbbell suitcase carry"].map(isOneSided)).toEqual([true, true, true]);
    expect(["Goblet squat", "Mountain climber", "Dumbbell gorilla row", "Bulgarian split squat", "constructor", ""].map(isOneSided)).toEqual(Array(6).fill(false));
    expect(["Push-up", "Split squat", "Dumbbell split squat", "Pull-up", "constructor"].map(isBodyweightMove)).toEqual([true, true, false, false, false]);
    expect(movementGuideFor("constructor").cues).toHaveLength(3);
  });
  it("fills in last time as it was: only a set recorded without any weight turns no bodyweight off", () => {
    const typed = { exercise: "Push-up", load: "", unit: "lb" as const, reps: "", rpe: "", side: null };
    const kindOf = (kind: "weight" | "bodyweight", was: Partial<PriorSet>) => priorDraft(prior(set({ load: null, unit: null, ...was })), { ...typed, kind }, 1).kind;
    expect([kindOf("bodyweight", { bodyweight: false }), kindOf("weight", { bodyweight: true }), kindOf("bodyweight", { bodyweight: false, load: 10, unit: "kg" })])
      .toEqual(["bodyweight", "bodyweight", "weight"]);
  });
  it("names a harder movement of its own library only", () => {
    const all = allCatalogMovements(), named = all.flatMap((m) => harderThan(m) ?? []);
    expect(named.length).toBeGreaterThan(0); expect(named.filter((m) => !all.includes(m))).toEqual([]); expect(harderThan("Diamond push-up")).toBeUndefined();
  });
});

describe("stepped", () => {
  it.each([["", 5, "5"], ["", -5, ""], ["40", 5, "45"], ["2.5", -5, "0"], ["62,5", 2.5, "65"], ["1000", 1, "1000"], ["abc", 5, "abc"]] as const)(
    "%s by %s gives %s", (from, by, to) => expect(stepped(from, by, 1000)).toBe(to));
});

describe("movement media", () => {
  const dir = path.resolve(__dirname, "../../public/training-clips");
  it("ships every file the manifest names, for a real catalog movement, and nothing else", () => {
    const named = allCatalogMovements().map(movementMedia).filter((m) => m !== null);
    expect(named).toHaveLength(Object.keys(manifest).length);
    const files = named.flatMap((m) => [m.clip, m.poster, m.thumb]).filter((f) => f !== null).map((f) => path.basename(f));
    for (const f of files) expect(existsSync(path.join(dir, f)), f).toBe(true);
    expect(readdirSync(dir).filter((f) => f !== "manifest.json").sort()).toEqual([...files].sort());
  });
  it("never lends a clip to a similar name", () => {
    expect(movementMedia("  GOBLET   squat ")).not.toBeNull();
    for (const n of ["Barbell goblet squat", "Goblet squat 跳跃", "Squat", "toString", ""]) expect(movementMedia(n)).toBeNull();
  });
});
