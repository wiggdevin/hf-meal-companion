import { describe, expect, it } from "vitest";
import { defaultSettings } from "../store";
import type { ActivityLevel, Goal } from "../types";
import { deriveTargetRevision } from "./derive";
import {
  activityFactor, bmr, deriveTargets, energyProfileFrom, isProfileComplete,
  katchEligible, weightForTargets, type EnergyProfile,
} from "./energy";
import type { BodyFatSource } from "@/lib/types";
import { DEFAULT_RATE_BP } from "./rate-goal";

const TODAY = new Date(2026, 8, 19);
const UTC = new Date("2026-09-19T12:00:00Z");
const PT = new Date(2026, 8, 22);
const scan = { bodyFatPct: 25, bodyFatSource: "inbody" as const, bodyFatMeasuredOn: "2026-08-01" };
const low = { weightKg: 40, heightCm: 140, activityLevel: "sedentary" as const, goal: "lose_fat" as const };
const p = (over: Partial<EnergyProfile> = {}): EnergyProfile => {
  const goal = over.goal ?? "maintain";
  return { sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60, bodyFatPct: null,
    activityLevel: "moderate", goal, goalRateBpWeek: DEFAULT_RATE_BP[goal], ...over };
};
const bs = (over: Partial<ReturnType<typeof defaultSettings>> = {}) => ({
  ...defaultSettings(), sex: "female" as const, birthYear: 1996, heightCm: 165, weightKg: 60,
  activityLevel: "moderate" as const, goal: "maintain" as const, ...over,
});
const bm = (over: Partial<EnergyProfile> = {}, t = TODAY) => bmr(p(over), t);
const dt = (over: Partial<EnergyProfile> = {}, d = 4, t = TODAY) => deriveTargets(p(over), t, d);
const ke = (src: BodyFatSource, d: string | null | undefined, pct: number | null = 25) =>
  katchEligible({ bodyFatPct: pct, bodyFatSource: src, bodyFatMeasuredOn: d }, UTC);
const idEq = (d: { protein: number; carbs: number; fat: number; kcal: number }) =>
  expect(d.kcal).toBe(4 * d.protein + 4 * d.carbs + 9 * d.fat);
const wk = (t: { training: { kcal: number }; rest: { kcal: number } }, d = 4) => (d * t.training.kcal + (7 - d) * t.rest.kcal) / 7;

describe("bmr and body-fat provenance", () => {
  const MIFFLIN = bm({ weightKg: 60 }, UTC);
  const meas = (over: Partial<EnergyProfile>) => ({ weightKg: 60, bodyFatPct: 25, ...over });
  it.each<[string, Partial<EnergyProfile>, number, boolean?]>([
    ["Mifflin female 30y", {}, 1320.25], ["Mifflin male", { sex: "male", heightCm: 180, weightKg: 80 }, 1780],
    ["Mifflin male 25y", { sex: "male", birthYear: 2001, heightCm: 180, weightKg: 80 }, 1805],
    ["Katch recent scan", { weightKg: 60, ...scan }, 1342, true],
  ])("bmr: %s", (_, over, exp, close) => (close ? expect(bm(over)).toBeCloseTo(exp, 0) : expect(bm(over)).toBe(exp)));
  it.each<[string, () => void]>([
    ["midpoint for unspecified sex", () => {
      const [m, f, u] = (["male", "female", "unspecified"] as const).map((sex) => bm({ sex, heightCm: 180, weightKg: 80 }));
      expect([u, m - u, m - u]).toEqual([(m + f) / 2, u - f, 83]);
    }],
    ["male/female unchanged", () => expect([bm({ sex: "male", heightCm: 180, weightKg: 80 }), bm()]).toEqual([1780, 1320.25])],
    ["no sex term for Katch", () => expect(bm({ weightKg: 60, ...scan, sex: "unspecified" }))
      .toBe(bm({ weightKg: 60, ...scan, sex: "female" }))],
    ["unspecified sex completes profile", () => expect(isProfileComplete(bs({ sex: "unspecified" }))).toBe(true)],
    ["accepts scan taken today", () => expect(ke("dexa", "2026-09-19")).toBe(true)],
    ["Mifflin for stale/malformed scan", () => ["2026-03-22", "2026-02-30", "2026-09-20"]
      .forEach((d) => expect(bm(meas({ bodyFatSource: "inbody", bodyFatMeasuredOn: d }), UTC)).toBe(MIFFLIN))],
    ["Mifflin for typed value without source", () => expect(bm(meas({}), UTC)).toBe(MIFFLIN)],
    ["falls back after 180d", () => expect(ke("dexa", "2026-03-22")).toBe(false)],
    ["refuses missing/future/bad date", () => [null, undefined, "2026-09-20", "2026-13-01", "2026-02-30", "2026-9-1", "soon"]
      .forEach((d) => expect(ke("inbody", d)).toBe(false))],
    ["refuses null body fat", () => expect(ke("dexa", "2026-09-01", null)).toBe(false)],
  ])("%s", (_, check) => check());
  it.each(["consumer_scale", "visual_estimate", "typed_unknown"] as const)(
    "Mifflin for unmeasured %s", (s) => expect(bm(meas({ bodyFatSource: s, bodyFatMeasuredOn: "2026-09-01" }), UTC)).toBe(MIFFLIN));
  it.each(["dexa", "inbody", "clinical_bia"] as const)(
    "Katch for measured %s <= 180d", (s) => expect(ke(s, "2026-03-23")).toBe(true));
});

describe("activityFactor and deriveTargets", () => {
  it.each<[ActivityLevel, number]>([
    ["sedentary", 1.2], ["light", 1.3], ["moderate", 1.4], ["active", 1.55], ["very_active", 1.7],
  ])("maps %s to %s", (lvl, exp) => expect(activityFactor(lvl)).toBe(exp));
  it.each<[Goal, number]>([["lose_fat", 120], ["recomp", 120], ["maintain", 108], ["gain_muscle", 108]])(
    "protein for %s", (g, exp) => expect([dt({ goal: g }).training.protein, dt({ goal: g }).rest.protein]).toEqual([exp, exp]));
  it.each<[string, () => void]>([
    ["caps protein basis at BMI 30", () => expect(dt({ heightCm: 170, weightKg: 100, goal: "lose_fat" }).training.protein).toBe(173)],
    ["same protein for scan or guess", () =>
      expect(dt({ bodyFatPct: 30, bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01", goal: "lose_fat" }, 4, UTC).training.protein)
        .toBe(dt({ bodyFatPct: 30, goal: "lose_fat" }, 4, UTC).training.protein)],
    ["refuses mismatched rate; 0 is maintenance", () => {
      expect(() => dt({ goal: "maintain", goalRateBpWeek: -50 })).toThrow(/rate/);
      expect(() => dt({ goal: "lose_fat", goalRateBpWeek: 20 })).toThrow(/rate/);
      expect(dt({ goal: "lose_fat", goalRateBpWeek: 0 }).rate).toMatchObject({ bound: null, effectiveRatePctWeek: 0 });
    }],
    ["keeps fat at 50 g floor", () => expect([dt(low).training.fat, dt(low).rest.fat]).toEqual([50, 50])],
    ["raises small profile to macro minimum", () => {
      const t = dt({ ...low, goalRateBpWeek: -75 });
      expect([t.rate, t.training, t.rest, t.floorsBound]).toEqual([
        expect.objectContaining({ tdeeKcal: 1157, kcalMin: 1170, targetKcal: 1170, bound: "kcal_min" }),
        { protein: 80, carbs: 110, fat: 50, kcal: 1210 }, { protein: 80, carbs: 100, fat: 50, kcal: 1170 },
        ["training:fat", "training:kcal", "rest:fat", "rest:carbs", "rest:kcal"],
      ]);
    }],
    ["cycled rest day at 100 g carbs reports floor", () => {
      const t = dt({}, 6); idEq(t.training); idEq(t.rest);
      expect([t.rest.carbs, t.training.carbs, t.floorsBound]).toEqual([100, 263, ["rest:carbs"]]);
    }],
    ["omits carb floor when 99.6 g rounds to 100 g", () => {
      const t = dt({ weightKg: 50.5, heightCm: 210, activityLevel: "sedentary" }, 6);
      expect([t.rest.carbs, t.floorsBound.includes("rest:carbs")]).toEqual([100, false]);
    }],
    ["cycles 4/3 week around base with Atwater identity", () => {
      const t = dt(); const base = Math.round(bm() * activityFactor("moderate"));
      expect(Math.abs(wk(t) - base) <= 1 && t.training.carbs > t.rest.carbs).toBe(true);
      expect(t.rest.carbs / ((4 * t.training.carbs + 3 * t.rest.carbs) / 7)).toBeCloseTo(0.8667, 2);
      for (const d of [t.training, t.rest]) { idEq(d); expect([d.protein, d.carbs, d.fat].every(Number.isInteger)).toBe(true); }
    }],
  ])("%s", (_, check) => check());
  const goals: Goal[] = ["lose_fat", "recomp", "maintain", "gain_muscle"];
  const matrix = (["floor-bound", "no-floor"] as const).flatMap((kind) =>
    goals.flatMap((goal) => Array.from({ length: 8 }, (_, trainingDays) => ({ kind, goal, trainingDays }))));
  it.each(matrix)("$kind, $goal, $trainingDays training days", ({ kind, goal, trainingDays }) => {
    const t = dt(kind === "floor-bound" ? { ...low, sex: "female", goal }
      : { sex: "male", birthYear: 1990, weightKg: 100, heightCm: 190, activityLevel: "active", goal }, trainingDays);
    const { rate } = t;
    for (const d of [t.training, t.rest]) { idEq(d); expect(d.kcal >= rate.kcalMin && d.carbs >= 100 && d.fat >= 50).toBe(true); }
    expect(t.training.protein === t.rest.protein
      && rate.targetKcal >= Math.max(rate.kcalMin, Math.round(rate.tdeeKcal * 0.8))
      && rate.targetKcal <= Math.max(rate.kcalMin, Math.round(rate.tdeeKcal * 1.1))).toBe(true);
    for (const d of ["training", "rest"] as const) {
      const s = d === "training" ? trainingDays > 0 : trainingDays < 7;
      expect([t.floorsBound.includes(`${d}:kcal`), t.floorsBound.includes(`${d}:fat`)])
        .toEqual([s && rate.bound === "kcal_min", s && Math.round(0.25 * rate.targetKcal / 9) < 50]);
    }
    if (kind === "no-floor") {
      const { protein: pr, fat } = t.training;
      const mb = 4 * pr + 9 * fat + 4 * Math.round((rate.targetKcal - 4 * pr - 9 * fat) / 4);
      expect(Math.abs(mb - rate.targetKcal) <= 2 && Math.abs(wk(t, trainingDays) - mb) <= 1).toBe(true);
      expect([t.floorsBound, rate.bound]).toEqual([[], null]);
    }
  });
});

describe("reference persona, helpers and revision seed", () => {
  const per: EnergyProfile = { sex: "female", birthYear: 1968, heightCm: 170, weightKg: 72.6,
    bodyFatPct: null, activityLevel: "moderate", goal: "recomp", goalRateBpWeek: 0 };
  const dp = (over: Partial<EnergyProfile> = {}, d = 4) => deriveTargets({ ...per, ...over }, PT, d);
  const male = bs({ sex: "male", birthYear: 1990, heightCm: 190, weightKg: 100, activityLevel: "active" });
  const rev = (over: Partial<ReturnType<typeof defaultSettings>> = {}) =>
    deriveTargetRevision({ settings: { ...male, ...over }, latestWeighInKg: null, today: "2026-09-19", trainingWeekdays: [1] });
  it.each<[Goal, number, number, "rate_cap" | null]>([
    ["lose_fat", -25, 1673, null], ["lose_fat", -50, 1498, "rate_cap"], ["lose_fat", -75, 1498, "rate_cap"],
    ["gain_muscle", 10, 1953, null], ["gain_muscle", 20, 2033, null], ["gain_muscle", 25, 2060, "rate_cap"],
  ])("locks %s at %s bp/week to %s kcal", (goal, bp, kcal, bound) => {
    const t = dp({ goal, goalRateBpWeek: bp });
    expect([t.rate.tdeeKcal, t.rate.targetKcal, t.rate.bound, Math.abs(wk(t) - kcal) <= 3,
      t.floorsBound.filter((b) => !b.endsWith(":fat"))]).toEqual([1873, kcal, bound, true, []]);
  });
  it.each<[string, () => void]>([
    ["derives ~1,870 kcal/day", () => expect([bmr(per, PT), dp().training, dp().rest, dp().floorsBound, Math.abs(wk(dp()) - 1873) <= 1])
      .toEqual([1337.5, { protein: 145, carbs: 227, fat: 52, kcal: 1956 }, { protein: 145, carbs: 178, fat: 52, kcal: 1760 }, [], true])],
    ["rate_cap at -50 bp", () => {
      const { rate } = dp({ goal: "lose_fat", goalRateBpWeek: -50 });
      expect([rate.bound, rate.kcalMin]).toEqual(["rate_cap", 1430]);
      expect(rate.effectiveRatePctWeek).toBeCloseTo(-0.47, 2);
    }],
    ["recomp/maintain pre-cycling macros", () => expect([dp({}, 0).rest, dp({ goal: "maintain" }, 0).rest])
      .toEqual([{ protein: 145, fat: 52, carbs: 206, kcal: 1872 }, { protein: 131, fat: 52, carbs: 220, kcal: 1872 }])],
    ["recomp equals maintain energy", () => expect(Math.abs(wk(dp()) - wk(dp({ goal: "maintain" })))).toBeLessThanOrEqual(2)],
    ["activity order and Katch moves with BF%", () => {
      const ks = (["sedentary", "light", "moderate", "active", "very_active"] as ActivityLevel[])
        .map((a) => dp({ activityLevel: a }).training.kcal);
      const s = { bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01" } as const;
      expect(ks.slice(1).every((k, i) => k > ks[i])).toBe(true);
      expect(bmr({ ...per, bodyFatPct: 32, ...s }, PT)).toBeGreaterThan(bmr({ ...per, bodyFatPct: 40, ...s }, PT));
    }],
    ["ignores typed 32% BF", () => {
      expect(bmr({ ...per, bodyFatPct: 32 }, PT)).toBe(1337.5);
      expect(bmr({ ...per, bodyFatPct: 32, bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01" }, PT)).toBeCloseTo(1436.35, 2);
    }],
    ["rejects incomplete profile", () => expect(isProfileComplete(defaultSettings())).toBe(false)],
    ["builds energy profile", () => expect([isProfileComplete(bs({ goal: "recomp" })), energyProfileFrom(bs({ goal: "recomp" }))])
      .toEqual([true, { sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60, bodyFatPct: null,
        bodyFatSource: null, bodyFatMeasuredOn: null, activityLevel: "moderate", goal: "recomp", goalRateBpWeek: 0 }])],
    ["unconfirmed rate is 0 bp", () => expect([energyProfileFrom(bs({ goal: "lose_fat" })).goalRateBpWeek,
      energyProfileFrom(bs({ goal: "lose_fat", goalRateBpWeek: -25 })).goalRateBpWeek]).toEqual([0, -25])],
    ["prefers latest weigh-in", () => expect([weightForTargets({ ...defaultSettings(), weightKg: 60 }, 59.25),
      weightForTargets({ ...defaultSettings(), weightKg: 60 }, null)]).toEqual([59.25, 60])],
    ["explicit training weekday count", () => expect([rev().training.carbs, rev().rest.carbs, rev().floorsBound, rev().seed])
      .toEqual([445, 397, [], { initialTdeeKcal: 3119, bmrKcal: 2013, bmrMethod: "mifflin",
        activityModelVersion: "activity-2026-09-22", derivationVersion: "derive-2026-10-04" }])],
    ["Katch seed only for recent scan", () => expect([
      rev({ bodyFatPct: 20, bodyFatSource: "inbody", bodyFatMeasuredOn: "2026-09-01" }).seed,
      rev({ bodyFatPct: 20, bodyFatSource: "typed_unknown", bodyFatMeasuredOn: null }).seed,
    ]).toEqual([expect.objectContaining({ bmrKcal: 2098, bmrMethod: "katch", initialTdeeKcal: 3252 }),
      expect.objectContaining({ bmrKcal: 2013, bmrMethod: "mifflin" })])],
  ])("%s", (_, check) => check());
});
