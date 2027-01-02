import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { energyTotal, itemEnergy, itemKcal, sourceMix } from "@/lib/nutrients/energy";
import {
  BAND_BASE_KCAL, COPY, INTRA_DAY_MAX_ADD_KCAL, INTRA_DAY_MAX_CUT_KCAL, PROTEIN_BONUS_MAX_G,
  WEEKLY_ROLL_CAP_KCAL, computeLiquidDynamicNutrition,
} from "@/lib/nutrition/liquid-dynamic";
import type { LiquidDynamicInput, LiquidMode, LiquidWorkout } from "@/lib/nutrition/liquid-dynamic-types";
import { qualifiedWeeklyIntakeKcal } from "@/lib/server/dynamic-nutrition";
import { LIQUID_DATE as D, flatEnergy, liquidDay as day, liquidInput, liquidWorkout as wk, prng } from "./_harness";

const run = (over: Partial<LiquidDynamicInput> = {}) => computeLiquidDynamicNutrition(liquidInput(over));
const base = liquidInput().baseline!;
const noPins = { trainingKcal: null, restKcal: null, proteinG: null };
const eod = (kcal: number | null = 0, over: Partial<LiquidDynamicInput> = {}) =>
  run({ todayActiveEnergy: flatEnergy(kcal), dayProgressFraction: 1, ...over });
const prior = (days: number[], intakeKcal: number, targetKcal = 2200) =>
  days.map((n) => day(`2026-12-0${10 - n}`, { intakeKcal, targetKcal }));
const qual = (date: string, kcal: number, energyCoverage: number, userMarkedComplete: boolean, marks: string | null = null) =>
  qualifiedWeeklyIntakeKcal({ date, kcal, energyCoverage, userMarkedComplete }, false, D, marks);
const kcal = (amount: unknown) => ({ amount });

describe("liquid dynamic status and exercise load", () => {
  it("handles needs_profile, off preview, and held eligibility states", () => {
    expect([run({ baseline: null, eligibility: { status: "unknown" } }).status]).toEqual(["needs_profile"]);
    expect(run({ baseline: null, eligibility: { status: "unknown" } }).delta).toBeNull();
    const off = run({ preferences: { enabled: false, mode: "balanced", weeklyRebalance: true }, todayActiveEnergy: flatEnergy(700) });
    expect([off.status, off.delta]).toEqual(["off", null]); expect(off.preview?.delta.kcal).toBeGreaterThan(0);
    for (const eligibility of [
      { status: "ok", paceAllowed: false, isMinor: false } as const,
      { status: "ok", paceAllowed: true, isMinor: true } as const, { status: "unknown" } as const,
    ]) {
      const r = run({ eligibility, todayWorkouts: [wk()], todayActiveEnergy: flatEnergy(0),
        recentDays: [day("2026-12-09", { sleepMinutes: 450, intakeKcal: 2100, targetKcal: 2200 })] });
      expect([r.status, r.baseline, r.delta, r.dynamic, r.band, r.preview, r.week, r.drivers, r.summary])
        .toEqual(["held", null, null, null, null, null, { days: [], rollKcal: 0, loggedDays: 0 }, [], COPY.held]);
      expect(r.summary).not.toMatch(/burn|compensat|earn|cut|over/i);
    }
  });

  it.each([
    ["covered manual", [wk()], flatEnergy(700, [{ start: `${D}T12:00:00.000Z`, end: `${D}T15:00:00.000Z` }]), 0, 700],
    ["whole-day", [wk()], { kcal: 700, coverage: "whole_day" as const, windows: [] }, 0, 700],
    ["half-covered", [wk()], flatEnergy(300, [{ start: `${D}T13:00:00.000Z`, end: `${D}T13:30:00.000Z` }]), 200, 500],
    ["HealthKit gaps", [wk({ source: "apple_healthkit" })], flatEnergy(500, [
      { start: `${D}T13:00:00.000Z`, end: `${D}T13:20:00.000Z` }, { start: `${D}T13:25:00.000Z`, end: `${D}T13:55:00.000Z` },
    ]), 0, 500],
    ["overlapping", [wk(), wk({ modality: "endurance" })], flatEnergy(100), 400, 500],
  ])("dedups %s", (_label, todayWorkouts, todayActiveEnergy, addedKcal, loadKcal) => {
    const r = run({ todayWorkouts, todayActiveEnergy });
    expect([r.exercise.addedKcal, r.exercise.loadKcal]).toEqual([addedKcal, loadKcal]);
  });

  it("normalizes by elapsed day, caps adds, ignores future workouts, and never cuts on null energy", () => {
    const [half, full] = [run({ dayProgressFraction: 0.5 }), run({ dayProgressFraction: 1 })];
    expect([half.exercise.expectedKcal, half.delta?.kcal]).toEqual([300, 0]);
    expect(full.delta!.kcal).toBeLessThan(0);
    expect(full.delta!.kcal).toBeGreaterThanOrEqual(-INTRA_DAY_MAX_CUT_KCAL);
    expect(eod(null).delta!.kcal).toBe(0);
    expect(eod(null, { todayWorkouts: [wk({ activeKcal: 200 })] }).delta!.kcal).toBeGreaterThanOrEqual(0);
    expect(run({ preferences: { enabled: true, mode: "performance", weeklyRebalance: false }, todayActiveEnergy: flatEnergy(3000) })
      .delta!.kcal).toBeLessThanOrEqual(INTRA_DAY_MAX_ADD_KCAL);
    expect(run({ todayWorkouts: [wk({ start: `${D}T20:00:00.000Z`, end: `${D}T21:00:00.000Z` })] }).exercise.sessions).toBe(0);
  });
});

describe("protein lock, floors, sleep, weekly roll and modality bias", () => {
  it("holds protein and floors across 100 seeded random cases", () => {
    const [rand, modes] = [prng(20261210), ["gentle", "balanced", "performance"] as LiquidMode[]];
    for (let i = 0; i < 100; i += 1) {
      const [fatMin, carbMin, pinned] = [40 + Math.floor(rand() * 20), 80 + Math.floor(rand() * 40), rand() < 0.3];
      const macros = { kcal: 1700 + Math.floor(rand() * 1500), protein: 120 + Math.floor(rand() * 80),
        carbs: carbMin + Math.floor(rand() * 200), fat: fatMin + rand() * 40 };
      const modality = rand() < 0.5 ? "strength" : "endurance";
      const r = run({
        baseline: { macros, floors: { kcalMin: macros.kcal - Math.floor(rand() * 400), proteinGMin: 100,
          fatGMin: fatMin, carbGMin: carbMin }, pins: { ...noPins, proteinG: pinned ? macros.protein : null }, goal: "maintain" },
        preferences: { enabled: true, mode: modes[i % 3], weeklyRebalance: rand() < 0.5 },
        todayWorkouts: rand() < 0.5 ? [wk({ modality, activeKcal: Math.floor(rand() * 800) })] : [],
        todayActiveEnergy: flatEnergy(Math.floor(rand() * 1500)), dayProgressFraction: rand(),
        recentDays: [day("2026-12-09", { sleepMinutes: Math.floor(rand() * 600) }),
          ...prior([2, 3, 4, 5], 1500 + Math.floor(rand() * 1500), macros.kcal)],
      });
      expect(r.delta!.protein).toBeGreaterThanOrEqual(0);
      expect(r.delta!.protein).toBeLessThanOrEqual(PROTEIN_BONUS_MAX_G);
      if (r.delta!.kcal < 0 || pinned) expect(r.delta!.protein).toBe(0);
      expect(r.dynamic!.fat).toBeGreaterThanOrEqual(fatMin); expect(r.dynamic!.carbs).toBeGreaterThanOrEqual(carbMin);
      expect(r.dynamic!.kcal).toBeGreaterThanOrEqual(r.baseline!.kcal - INTRA_DAY_MAX_CUT_KCAL - WEEKLY_ROLL_CAP_KCAL);
    }
  });

  it("protects floors, clamps band.low, blocks cuts without floors or with pins, and gates protein bonus", () => {
    const tight = eod(0, { baseline: { macros: { kcal: 2000, protein: 150, carbs: 100, fat: 52.6 },
      floors: { kcalMin: 1500, proteinGMin: 120, fatGMin: 50, carbGMin: 100 }, pins: noPins, goal: "lose_fat" } });
    expect([tight.delta!.carbs, tight.delta!.protein]).toEqual([0, 0]);
    expect(tight.dynamic!.fat).toBeGreaterThanOrEqual(50);
    const nearFloor = eod(0, { baseline: { macros: { kcal: 1650, protein: 150, carbs: 160, fat: 45 },
      floors: { kcalMin: 1600, proteinGMin: 120, fatGMin: 40, carbGMin: 100 }, pins: noPins, goal: "lose_fat" } });
    expect(nearFloor.band!.low).toBeGreaterThanOrEqual(1600);
    const poor = eod(0, { recentDays: [day("2026-12-09", { sleepMinutes: 300 })] });
    expect(poor.band!.low).toBe(poor.baseline!.kcal);
    expect(eod(0, { baseline: { ...base, floors: null } }).delta!.kcal).toBe(0);
    expect(eod(0, { baseline: { ...base, pins: { ...noPins, trainingKcal: 2200 } } }).delta!.kcal).toBe(0);
    const win = [{ start: `${D}T13:00:00.000Z`, end: `${D}T14:00:00.000Z` }];
    const heavy = { todayWorkouts: [wk()], todayActiveEnergy: flatEnergy(700, win) };
    expect(run(heavy).delta!.protein).toBeGreaterThan(0);
    expect(run({ ...heavy, baseline: { ...base, pins: { ...noPins, proteinG: 160 } } }).delta!.protein).toBe(0);
  });

  it("does not compare one provider’s heart signals with another’s for the food adjustment", () => {
    const history = prior([2, 3, 4], 2200).map((d) => ({ ...d, hrv: 90, hrvSource: "oura", rhr: 45, rhrSource: "oura" }));
    const result = (source: string) => run({ recentDays: [...history, day("2026-12-09", { sleepMinutes: 450 }),
      day(D, { hrv: 40, hrvSource: source, rhr: 57, rhrSource: source })] });
    expect(result("oura").recoveryState).toBe("recovering");
    expect(result("apple_healthkit").recoveryState).toBe("primed");
  });

  it("handles sleep states, weekly roll filtering, and modality carb bias", () => {
    const rec = eod(0, { recentDays: [day("2026-12-09", { sleepMinutes: 300 }), ...prior([2, 3, 4], 2800)] });
    expect([rec.recoveryState, rec.delta!.kcal, rec.drivers.find((d) => d.kind === "sleep")?.deltaKcal]).toEqual(["recovering", 0, 0]);
    const miss = eod(0, { recentDays: prior([2, 3, 4], 2800) });
    expect([miss.recoveryState, miss.delta!.kcal, miss.band!.low]).toEqual(["unknown", 0, miss.baseline!.kcal]);
    expect(miss.band!.high - miss.dynamic!.kcal).toBeGreaterThan(BAND_BASE_KCAL);
    expect(eod(0, { recentDays: [day(D, { readiness: 88 })] }).delta!.kcal).toBeGreaterThanOrEqual(0);
    const carbs = run({ todayWorkouts: [wk({ modality: "endurance", activeKcal: 600 })],
      recentDays: [day("2026-12-09", { sleepMinutes: 300 })] });
    expect([carbs.delta!.kcal > 0, carbs.delta!.fat]).toEqual([true, 0]);
    expect(run({ recentDays: [day("2026-12-09", { sleepMinutes: 480 }), day(D, { readiness: 85 })] }).recoveryState).toBe("primed");

    const bias = (m: LiquidWorkout["modality"]) =>
      run({ todayWorkouts: [wk({ modality: m, activeKcal: 200, rpe: 5 })], todayActiveEnergy: flatEnergy(500), recentDays: [] }).delta!;
    const [endurance, strength] = [bias("endurance"), bias("strength")];
    expect([Math.abs(endurance.kcal - strength.kcal) < 9, endurance.carbs > strength.carbs]).toEqual([true, true]);

    const under = run({ recentDays: [day("2026-12-09", { sleepMinutes: 450 }), ...prior([2, 3, 4], 1800)] });
    expect([under.week.rollKcal, under.delta!.kcal > 0]).toEqual([WEEKLY_ROLL_CAP_KCAL, true]);
    expect(run({ recentDays: [day("2026-12-09", { sleepMinutes: 450 }), ...prior([2, 3, 4], 2300)] }).week.rollKcal).toBe(-50);
    const strip = run({ recentDays: [day("2026-12-09", { sleepMinutes: 450 }),
      day("2026-12-08", { intakeKcal: 1000, targetKcal: 2200 }), day("2026-12-07", { targetKcal: 2200 })] });
    expect([strip.week.days.length, strip.week.loggedDays, strip.week.rollKcal]).toEqual([7, 1, 0]);
    expect(strip.week.days.map((d) => d.date)).not.toContain(D);
    expect([qual("2026-12-08", 420, 1, false), qual("2026-12-08", 1600, 0.8, false),
      qual("2026-12-08", 1800, 0.9, true, "2026-12-01"), qual("2026-12-08", 1800, 0.96, false)])
      .toEqual([null, null, 1800, 1800]);
    const filtered = [2, 3, 4].map((n) => day(`2026-12-0${10 - n}`,
      { intakeKcal: qual(`2026-12-0${10 - n}`, 420, 1, false), targetKcal: 2200 }));
    const zero = run({ recentDays: [day("2026-12-09", { sleepMinutes: 450 }), ...filtered] });
    expect([zero.week.loggedDays, zero.week.rollKcal]).toEqual([0, 0]);
  });
});

describe("per-item energy rule and daily_energy migration", () => {
  it("selects reported then calculated, ignores invalid amounts, tracks coverage, and checks SQL", () => {
    expect([
      itemEnergy({ energy_kcal: kcal(100), energy_kcal_calc: kcal(95) }),
      itemEnergy({ energy_kcal: kcal(0), energy_kcal_calc: kcal(12) }),
      itemEnergy({ energy_kcal: kcal(null), energy_kcal_calc: kcal(80) }),
      itemEnergy({ protein: kcal(5) }), itemEnergy({ energy_kcal: kcal(null), energy_kcal_calc: kcal(null) }),
      itemEnergy({}), itemEnergy(null), itemKcal(undefined),
    ]).toEqual([{ kcal: 100, source: "reported" }, { kcal: 0, source: "reported" }, { kcal: 80, source: "calculated" },
      null, null, null, null, null]);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, "100", undefined]) {
      expect(itemEnergy({ energy_kcal: kcal(bad), energy_kcal_calc: kcal(80) })).toEqual({ kcal: 80, source: "calculated" });
    }
    expect(energyTotal([{ energy_kcal: kcal(100), energy_kcal_calc: kcal(95) }, { energy_kcal: kcal(null), energy_kcal_calc: kcal(80) }]))
      .toEqual({ kcal: 180, itemsWithValue: 2, itemsTotal: 2, coverage: 1, reportedItems: 1, calculatedItems: 1 });
    expect(energyTotal([{ energy_kcal_calc: kcal(80) }, { protein: kcal(5) }, {}]))
      .toMatchObject({ kcal: 80, itemsWithValue: 1, itemsTotal: 3, coverage: 0.3333 });
    expect([energyTotal([{ protein: kcal(5) }]).kcal, energyTotal([]).kcal, energyTotal([]).coverage]).toEqual([null, null, 0]);
    expect([[1, 1], [2, 0], [0, 3], [0, 0]].map(([r, c]) => sourceMix(r, c))).toEqual(["mixed", "reported", "calculated", null]);

    const read = (rel: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", rel), "utf8");
    const [UP, DOWN] = [read("20261210090000_daily_energy.sql"), read("down/20261210090000_daily_energy.down.sql")];
    for (const s of [
      "create or replace view public.daily_energy with (security_invoker = true)",
      "jsonb_typeof(li.snapshot->'energy_kcal'->'amount') = 'number'",
      "jsonb_typeof(li.snapshot->'energy_kcal_calc'->'amount') = 'number'",
      "where le.deleted_at is null", "sum(kcal) as amount", "count(kcal)::int as items_with_value",
      "security definer set search_path = public, pg_temp",
      "revoke execute on function public.get_daily_energy(uuid, date) from public, authenticated, anon;",
      "grant execute on function public.get_daily_energy(uuid, date) to service_role;",
    ]) expect(UP).toContain(s);
    const rep = UP.indexOf("when v.reported >= 0 then v.reported");
    expect(rep).toBeGreaterThan(0);
    expect(UP.indexOf("when v.calculated >= 0 then v.calculated")).toBeGreaterThan(rep);
    const fn = DOWN.indexOf("drop function if exists public.get_daily_energy(uuid, date);");
    expect(fn).toBeGreaterThanOrEqual(0);
    expect(DOWN.indexOf("drop view if exists public.daily_energy;")).toBeGreaterThan(fn);
  });
});
