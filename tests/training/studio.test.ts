import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { stepped } from "@/components/training/studio/SetConsole";
import { movementMedia } from "@/lib/training/movement-clips";
import { progressionHint, repRange } from "@/lib/training/progression";
import type { PriorPerformance } from "@/lib/training/schema";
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
  it("stays quiet without a lift guide", () => expect(progressionHint(prior(set(), set(), set()), undefined)).toBeNull());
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
