import { describe, expect, it } from "vitest";
import {
  BAND_BASE_KCAL, COPY, INTRA_DAY_MAX_ADD_KCAL, INTRA_DAY_MAX_CUT_KCAL, PROTEIN_BONUS_MAX_G,
  WEEKLY_ROLL_CAP_KCAL, computeLiquidDynamicNutrition,
} from "@/lib/nutrition/liquid-dynamic";
import { qualifiedWeeklyIntakeKcal } from "@/lib/server/dynamic-nutrition";
import type {
  LiquidDynamicInput, LiquidMode, LiquidRecentDay, LiquidWorkout,
} from "@/lib/nutrition/liquid-dynamic-types";

const DATE = "2026-12-10";

function day(date: string, extra: Partial<LiquidRecentDay> = {}): LiquidRecentDay {
  return { date, activeKcal: null, steps: null, sleepMinutes: null, hrv: null, rhr: null,
    readiness: null, intakeKcal: null, targetKcal: null, ...extra };
}

function input(over: Partial<LiquidDynamicInput> = {}): LiquidDynamicInput {
  return {
    date: DATE,
    asOf: `${DATE}T17:00:00.000Z`,
    baseline: {
      macros: { kcal: 2200, protein: 160, carbs: 230, fat: 70 },
      floors: { kcalMin: 1600, proteinGMin: 120, fatGMin: 50, carbGMin: 100 },
      pins: { trainingKcal: null, restKcal: null, proteinG: null },
      goal: "maintain",
    },
    dayType: "training",
    eligibility: { status: "ok", paceAllowed: true, isMinor: false },
    preferences: { enabled: true, mode: "balanced", weeklyRebalance: true },
    todayWorkouts: [],
    todayActiveEnergy: { kcal: 300, coverage: "intervals", windows: [] },
    recentDays: [day("2026-12-09", { sleepMinutes: 450 })],
    baselineActivityKcal: 600,
    dayProgressFraction: 0.5,
    ...over,
  };
}

function workout(over: Partial<LiquidWorkout> = {}): LiquidWorkout {
  return { modality: "strength", start: `${DATE}T13:00:00.000Z`, end: `${DATE}T14:00:00.000Z`,
    activeKcal: 400, rpe: 8, ...over };
}

/** mulberry32: a seeded PRNG, so the randomized cases are the same on every run. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("status checks", () => {
  it("needs a profile before anything else", () => {
    const r = computeLiquidDynamicNutrition(input({ baseline: null, eligibility: { status: "unknown" } }));
    expect(r.status).toBe("needs_profile");
    expect(r.delta).toBeNull();
  });

  it.each([
    ["a pace hold", { status: "ok", paceAllowed: false, isMinor: false } as const],
    ["a minor", { status: "ok", paceAllowed: true, isMinor: true } as const],
    ["unknown eligibility", { status: "unknown" } as const],
  ])("holds on %s with no baseline, no delta, no weekly numbers, no preview and neutral copy", (_, eligibility) => {
    const r = computeLiquidDynamicNutrition(input({ eligibility,
      todayWorkouts: [workout()], todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] },
      recentDays: [day("2026-12-09", { sleepMinutes: 450, intakeKcal: 2100, targetKcal: 2200 })] }));
    expect(r.status).toBe("held");
    expect(r.baseline).toBeNull();
    expect(r.delta).toBeNull();
    expect(r.dynamic).toBeNull();
    expect(r.band).toBeNull();
    expect(r.preview).toBeNull();
    expect(r.week).toEqual({ days: [], rollKcal: 0, loggedDays: 0 });
    expect(r.drivers).toEqual([]);
    expect(r.summary).toBe(COPY.held);
    expect(r.summary).not.toMatch(/burn|compensat|earn|cut|over/i);
  });

  it("off computes a preview and changes nothing", () => {
    const r = computeLiquidDynamicNutrition(input({ preferences: { enabled: false, mode: "balanced", weeklyRebalance: true },
      todayActiveEnergy: { kcal: 700, coverage: "intervals", windows: [] } }));
    expect(r.status).toBe("off");
    expect(r.delta).toBeNull();
    expect(r.preview?.delta.kcal).toBeGreaterThan(0);
  });
});

describe("exercise load", () => {
  it("never adds a workout on top of active energy covering its window", () => {
    const covered = computeLiquidDynamicNutrition(input({ todayWorkouts: [workout()],
      todayActiveEnergy: { kcal: 700, coverage: "intervals",
        windows: [{ start: `${DATE}T12:00:00.000Z`, end: `${DATE}T15:00:00.000Z` }] } }));
    expect(covered.exercise.addedKcal).toBe(0);
    expect(covered.exercise.loadKcal).toBe(700);
    const wholeDay = computeLiquidDynamicNutrition(input({ todayWorkouts: [workout()],
      todayActiveEnergy: { kcal: 700, coverage: "whole_day", windows: [] } }));
    expect(wholeDay.exercise.loadKcal).toBe(700);
  });

  it("adds only the uncovered part of a half-covered manual workout", () => {
    const r = computeLiquidDynamicNutrition(input({ todayWorkouts: [workout()],
      todayActiveEnergy: { kcal: 300, coverage: "intervals",
        windows: [{ start: `${DATE}T13:00:00.000Z`, end: `${DATE}T13:30:00.000Z` }] } }));
    expect(r.exercise.addedKcal).toBe(200);
    expect(r.exercise.loadKcal).toBe(500);
  });

  it("does not double-count a synced HealthKit workout on discrete active-energy gaps", () => {
    const r = computeLiquidDynamicNutrition(input({
      todayWorkouts: [workout({ source: "apple_healthkit" })],
      todayActiveEnergy: { kcal: 500, coverage: "intervals", windows: [
        { start: `${DATE}T13:00:00.000Z`, end: `${DATE}T13:20:00.000Z` },
        { start: `${DATE}T13:25:00.000Z`, end: `${DATE}T13:55:00.000Z` },
      ] },
    }));
    expect(r.exercise.addedKcal).toBe(0);
    expect(r.exercise.loadKcal).toBe(500);
  });

  it("deduplicates overlapping workouts so the same window is never counted twice", () => {
    const r = computeLiquidDynamicNutrition(input({
      todayWorkouts: [
        workout({ activeKcal: 400 }),
        workout({ activeKcal: 400, modality: "endurance" }),
      ],
      todayActiveEnergy: { kcal: 100, coverage: "intervals", windows: [] },
    }));
    expect(r.exercise.addedKcal).toBe(400);
    expect(r.exercise.loadKcal).toBe(500);
  });

  it("normalizes by the elapsed day: the usual activity scales, the actual does not", () => {
    const half = computeLiquidDynamicNutrition(input({ todayActiveEnergy: { kcal: 300, coverage: "intervals", windows: [] },
      dayProgressFraction: 0.5 }));
    expect(half.exercise.expectedKcal).toBe(300);
    expect(half.delta?.kcal).toBe(0);
    const full = computeLiquidDynamicNutrition(input({ todayActiveEnergy: { kcal: 300, coverage: "intervals", windows: [] },
      dayProgressFraction: 1 }));
    expect(full.delta!.kcal).toBeLessThan(0);
    expect(full.delta!.kcal).toBeGreaterThanOrEqual(-INTRA_DAY_MAX_CUT_KCAL);
  });

  it("never produces a negative kcal delta when today's active energy is missing (null)", () => {
    const none = computeLiquidDynamicNutrition(input({
      todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] },
      dayProgressFraction: 1,
    }));
    expect(none.delta!.kcal).toBeGreaterThanOrEqual(0);
    expect(none.delta!.kcal).toBe(0);
    // Even with a modest workout below the daily baseline, missing active energy never cuts.
    const smallSession = computeLiquidDynamicNutrition(input({
      todayWorkouts: [workout({ activeKcal: 200 })],
      todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] },
      dayProgressFraction: 1,
    }));
    expect(smallSession.delta!.kcal).toBeGreaterThanOrEqual(0);
  });

  it("caps the intra-day add", () => {
    const r = computeLiquidDynamicNutrition(input({ preferences: { enabled: true, mode: "performance", weeklyRebalance: false },
      todayActiveEnergy: { kcal: 3000, coverage: "intervals", windows: [] } }));
    expect(r.delta!.kcal).toBeLessThanOrEqual(INTRA_DAY_MAX_ADD_KCAL);
  });

  it("ignores a workout that has not started yet", () => {
    const r = computeLiquidDynamicNutrition(input({ todayWorkouts: [workout({
      start: `${DATE}T20:00:00.000Z`, end: `${DATE}T21:00:00.000Z` })] }));
    expect(r.exercise.sessions).toBe(0);
  });
});

describe("protein lock and floors", () => {
  it("holds protein over 100 seeded random cases, and every floor after rounding", () => {
    const rand = prng(20261210);
    const modes: LiquidMode[] = ["gentle", "balanced", "performance"];
    for (let i = 0; i < 100; i += 1) {
      const fatMin = 40 + Math.floor(rand() * 20);
      const carbMin = 80 + Math.floor(rand() * 40);
      const macros = { kcal: 1700 + Math.floor(rand() * 1500), protein: 120 + Math.floor(rand() * 80),
        carbs: carbMin + Math.floor(rand() * 200), fat: fatMin + rand() * 40 };
      const pinned = rand() < 0.3;
      const r = computeLiquidDynamicNutrition(input({
        baseline: { macros, floors: { kcalMin: macros.kcal - Math.floor(rand() * 400), proteinGMin: 100,
          fatGMin: fatMin, carbGMin: carbMin },
        pins: { trainingKcal: null, restKcal: null, proteinG: pinned ? macros.protein : null }, goal: "maintain" },
        preferences: { enabled: true, mode: modes[i % 3], weeklyRebalance: rand() < 0.5 },
        todayWorkouts: rand() < 0.5 ? [workout({ modality: rand() < 0.5 ? "strength" : "endurance",
          activeKcal: Math.floor(rand() * 800) })] : [],
        todayActiveEnergy: { kcal: Math.floor(rand() * 1500), coverage: "intervals", windows: [] },
        recentDays: [day("2026-12-09", { sleepMinutes: Math.floor(rand() * 600) }),
          ...[2, 3, 4, 5].map((n) => day(`2026-12-0${10 - n}`, { intakeKcal: 1500 + Math.floor(rand() * 1500),
            targetKcal: macros.kcal }))],
        dayProgressFraction: rand(),
      }));
      const d = r.delta!;
      expect(d.protein).toBeGreaterThanOrEqual(0);
      expect(d.protein).toBeLessThanOrEqual(PROTEIN_BONUS_MAX_G);
      if (d.kcal < 0) expect(d.protein).toBe(0);
      if (pinned) expect(d.protein).toBe(0);
      expect(r.dynamic!.fat).toBeGreaterThanOrEqual(fatMin);
      expect(r.dynamic!.carbs).toBeGreaterThanOrEqual(carbMin);
      expect(r.dynamic!.kcal).toBeGreaterThanOrEqual(r.baseline!.kcal - INTRA_DAY_MAX_CUT_KCAL - WEEKLY_ROLL_CAP_KCAL);
    }
  });

  it("respects the fat floor when carbs have no room", () => {
    const r = computeLiquidDynamicNutrition(input({
      baseline: { macros: { kcal: 2000, protein: 150, carbs: 100, fat: 52.6 },
        floors: { kcalMin: 1500, proteinGMin: 120, fatGMin: 50, carbGMin: 100 },
        pins: { trainingKcal: null, restKcal: null, proteinG: null }, goal: "lose_fat" },
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] }, dayProgressFraction: 1 }));
    expect(r.delta!.carbs).toBe(0);
    expect(r.dynamic!.fat).toBeGreaterThanOrEqual(50);
    expect(r.delta!.protein).toBe(0);
  });

  it("clamps band.low to floors.kcalMin and to baseline when cuts are disallowed", () => {
    const nearFloor = computeLiquidDynamicNutrition(input({
      baseline: { macros: { kcal: 1650, protein: 150, carbs: 160, fat: 45 },
        floors: { kcalMin: 1600, proteinGMin: 120, fatGMin: 40, carbGMin: 100 },
        pins: { trainingKcal: null, restKcal: null, proteinG: null }, goal: "lose_fat" },
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] },
      dayProgressFraction: 1,
    }));
    expect(nearFloor.band!.low).toBeGreaterThanOrEqual(1600);

    const noCuts = computeLiquidDynamicNutrition(input({
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] },
      dayProgressFraction: 1,
      recentDays: [day("2026-12-09", { sleepMinutes: 300 })],
    }));
    expect(noCuts.band!.low).toBe(noCuts.baseline!.kcal);
  });

  it("never cuts without floors on the revision or with a calorie pin", () => {
    const noFloors = input({ todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] }, dayProgressFraction: 1 });
    noFloors.baseline = { ...noFloors.baseline!, floors: null };
    expect(computeLiquidDynamicNutrition(noFloors).delta!.kcal).toBe(0);
    const pinned = input({ todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] }, dayProgressFraction: 1 });
    pinned.baseline = { ...pinned.baseline!, pins: { trainingKcal: 2200, restKcal: null, proteinG: null } };
    expect(computeLiquidDynamicNutrition(pinned).delta!.kcal).toBe(0);
  });

  it("lets protein rise a little on a heavy strength day, never with a pin", () => {
    const heavy = input({ todayWorkouts: [workout()], todayActiveEnergy: { kcal: 700, coverage: "intervals",
      windows: [{ start: `${DATE}T13:00:00.000Z`, end: `${DATE}T14:00:00.000Z` }] } });
    const r = computeLiquidDynamicNutrition(heavy);
    expect(r.delta!.protein).toBeGreaterThan(0);
    heavy.baseline = { ...heavy.baseline!, pins: { trainingKcal: null, restKcal: null, proteinG: 160 } };
    expect(computeLiquidDynamicNutrition(heavy).delta!.protein).toBe(0);
  });
});

describe("sleep and recovery", () => {
  it("never cuts on poor sleep and marks the day recovering", () => {
    const r = computeLiquidDynamicNutrition(input({ todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] },
      dayProgressFraction: 1, recentDays: [day("2026-12-09", { sleepMinutes: 300 }),
        ...[2, 3, 4].map((n) => day(`2026-12-0${10 - n}`, { intakeKcal: 2800, targetKcal: 2200 }))] }));
    expect(r.recoveryState).toBe("recovering");
    expect(r.delta!.kcal).toBe(0);
    expect(r.drivers.find((d) => d.kind === "sleep")?.deltaKcal).toBe(0);
  });

  it("missing sleep is unknown, widens the band and never allows a calorie cut", () => {
    const r = computeLiquidDynamicNutrition(input({
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] },
      dayProgressFraction: 1,
      recentDays: [2, 3, 4].map((n) => day(`2026-12-0${10 - n}`, { intakeKcal: 2800, targetKcal: 2200 })),
    }));
    expect(r.recoveryState).toBe("unknown");
    expect(r.delta!.kcal).toBe(0);
    expect(r.band!.low).toBe(r.baseline!.kcal);
    expect(r.band!.high - r.dynamic!.kcal).toBeGreaterThan(BAND_BASE_KCAL);

    // Readiness alone without known adequate sleep still never allows a cut.
    const readinessOnly = computeLiquidDynamicNutrition(input({
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] },
      dayProgressFraction: 1,
      recentDays: [day(DATE, { readiness: 88 })],
    }));
    expect(readinessOnly.delta!.kcal).toBeGreaterThanOrEqual(0);
  });

  it("sends the extra to carbs on a heavy day after poor sleep", () => {
    const r = computeLiquidDynamicNutrition(input({ todayWorkouts: [workout({ modality: "endurance", activeKcal: 600 })],
      todayActiveEnergy: { kcal: 300, coverage: "intervals", windows: [] },
      recentDays: [day("2026-12-09", { sleepMinutes: 300 })] }));
    expect(r.delta!.kcal).toBeGreaterThan(0);
    expect(r.delta!.fat).toBe(0);
  });

  it("calls a good night primed", () => {
    const r = computeLiquidDynamicNutrition(input({ recentDays: [day("2026-12-09", { sleepMinutes: 480 }),
      day(DATE, { readiness: 85 })] }));
    expect(r.recoveryState).toBe("primed");
  });
});

describe("weekly roll", () => {
  it("smooths a week of under-eating up and over-eating down, capped", () => {
    const flat = { todayActiveEnergy: { kcal: 300, coverage: "intervals" as const, windows: [] } };
    const under = computeLiquidDynamicNutrition(input({ ...flat, recentDays: [day("2026-12-09", { sleepMinutes: 450 }),
      ...[2, 3, 4].map((n) => day(`2026-12-0${10 - n}`, { intakeKcal: 1800, targetKcal: 2200 }))] }));
    expect(under.week.rollKcal).toBe(WEEKLY_ROLL_CAP_KCAL);
    expect(under.delta!.kcal).toBeGreaterThan(0);
    const over = computeLiquidDynamicNutrition(input({ ...flat, recentDays: [day("2026-12-09", { sleepMinutes: 450 }),
      ...[2, 3, 4].map((n) => day(`2026-12-0${10 - n}`, { intakeKcal: 2300, targetKcal: 2200 }))] }));
    expect(over.week.rollKcal).toBe(-50);
  });

  it("outputs exactly 7 prior days in the week strip and excludes incomplete historical days", () => {
    const r = computeLiquidDynamicNutrition(input({ recentDays: [day("2026-12-09", { sleepMinutes: 450 }),
      day("2026-12-08", { intakeKcal: 1000, targetKcal: 2200 }), day("2026-12-07", { targetKcal: 2200 })] }));
    expect(r.week.days).toHaveLength(7);
    expect(r.week.days.map((d) => d.date)).not.toContain(DATE);
    expect(r.week.loggedDays).toBe(1);
    expect(r.week.rollKcal).toBe(0);
  });

  it("ignores incomplete low-kcal or low-coverage historical days for the weekly roll", () => {
    // A single 420 kcal logged meal does not qualify and must never trigger a +150 kcal weekly roll.
    expect(qualifiedWeeklyIntakeKcal(
      { date: "2026-12-08", kcal: 420, energyCoverage: 1, userMarkedComplete: false },
      false, DATE, null,
    )).toBeNull();
    // Unmarked day with < 0.95 coverage does not qualify even above 1000 kcal.
    expect(qualifiedWeeklyIntakeKcal(
      { date: "2026-12-08", kcal: 1600, energyCoverage: 0.8, userMarkedComplete: false },
      false, DATE, null,
    )).toBeNull();
    // Explicitly marked complete >= 1000 kcal day qualifies; full coverage >= 0.95 before marks qualifies.
    expect(qualifiedWeeklyIntakeKcal(
      { date: "2026-12-08", kcal: 1800, energyCoverage: 0.9, userMarkedComplete: true },
      false, DATE, "2026-12-01",
    )).toBe(1800);
    expect(qualifiedWeeklyIntakeKcal(
      { date: "2026-12-08", kcal: 1800, energyCoverage: 0.96, userMarkedComplete: false },
      false, DATE, null,
    )).toBe(1800);
    // Feeding only filtered (null) incomplete days produces zero weekly roll.
    const filtered = [2, 3, 4].map((n) => {
      const d = `2026-12-0${10 - n}`;
      return day(d, {
        intakeKcal: qualifiedWeeklyIntakeKcal(
          { date: d, kcal: 420, energyCoverage: 1, userMarkedComplete: false }, false, DATE, null,
        ),
        targetKcal: 2200,
      });
    });
    const r = computeLiquidDynamicNutrition(input({
      recentDays: [day("2026-12-09", { sleepMinutes: 450 }), ...filtered],
    }));
    expect(r.week.loggedDays).toBe(0);
    expect(r.week.rollKcal).toBe(0);
  });
});

describe("modality carb bias", () => {
  it("puts a larger share in carbs for endurance than for strength", () => {
    const run = (modality: LiquidWorkout["modality"]) => computeLiquidDynamicNutrition(input({
      todayWorkouts: [workout({ modality, activeKcal: 200, rpe: 5 })],
      todayActiveEnergy: { kcal: 500, coverage: "intervals", windows: [] }, recentDays: [] })).delta!;
    const endurance = run("endurance");
    const strength = run("strength");
    expect(Math.abs(endurance.kcal - strength.kcal)).toBeLessThan(9); // whole-gram rounding
    expect(endurance.carbs).toBeGreaterThan(strength.carbs);
  });
});
