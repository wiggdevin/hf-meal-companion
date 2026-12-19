import { describe, expect, it } from "vitest";
import { fromDayNumber, toDayNumber } from "@/lib/expenditure";
import { lcg } from "@/lib/expenditure.fixtures";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { activityFactor, bmr, deriveTargets, katchEligible, tdee, type EnergyProfile } from "@/lib/profile/energy";
import { DEFAULT_RATE_BP, RATE_PRESETS_BP } from "@/lib/profile/rate-goal";
import { defaultSettings } from "@/lib/store";
import type { ActivityLevel, Goal } from "@/lib/types";

const TODAY = new Date("2026-09-19T12:00:00Z");
const LEVELS: ActivityLevel[] = ["sedentary", "light", "moderate", "active", "very_active"];
const GOALS: Goal[] = ["lose_fat", "recomp", "maintain", "gain_muscle"];
const SEXES = ["female", "male", "unspecified"] as const;
const profiles = (count = 150): EnergyProfile[] => {
  const next = lcg(20261017), pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  return Array.from({ length: count }, () => ({
    sex: pick(SEXES), birthYear: 2026 - (18 + Math.floor(next() * 63)), heightCm: Math.round(145 + next() * 55),
    weightKg: Math.round((40 + next() * 100) * 10) / 10, bodyFatPct: null,
    activityLevel: pick(LEVELS), goal: "maintain", goalRateBpWeek: 0,
  }));
};
const lbl = (p: EnergyProfile) => `${p.sex} ${p.birthYear} ${p.heightCm}cm ${p.weightKg}kg ${p.activityLevel}`;
const weekly = (t: ReturnType<typeof deriveTargets>, d: number) => (d * t.training.kcal + (7 - d) * t.rest.kcal) / 7;

describe("step F properties — BMR, TDEE, goals and macros", () => {
  it("BMR, activity scaling, goal ordering, min-bind edge, recomp and 0–7d macro invariants", () => {
    const scan = { bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01" } as const;
    for (const p of profiles(60)) {
      let prev = Infinity;
      for (let pct = 8; pct <= 50; pct += 6) {
        const val = bmr({ ...p, bodyFatPct: pct, ...scan }, TODAY);
        expect(val, `${lbl(p)} ${pct}%`).toBeLessThan(prev);
        expect(val).toBeCloseTo(370 + 21.6 * p.weightKg * (1 - pct / 100), 9);
        prev = val;
      }
    }
    let checked = 0;
    for (const p of profiles()) {
      const base = bmr(p, TODAY);
      expect(bmr({ ...p, weightKg: p.weightKg + 1 }, TODAY) - base, lbl(p)).toBeCloseTo(10, 9);
      expect(bmr({ ...p, heightCm: p.heightCm + 1 }, TODAY) - base, lbl(p)).toBeCloseTo(6.25, 9);
      expect(bmr({ ...p, birthYear: p.birthYear - 1 }, TODAY) - base, lbl(p)).toBeCloseTo(-5, 9);
      const vals = LEVELS.map((activityLevel) => tdee({ ...p, activityLevel }, TODAY));
      LEVELS.forEach((level, i) => {
        if (i > 0) expect(vals[i], lbl(p)).toBeGreaterThan(vals[i - 1]);
        expect(vals[i]).toBeCloseTo(base * activityFactor(level), 9);
      });
      const m = deriveTargets({ ...p, goal: "maintain", goalRateBpWeek: 0 }, TODAY, 3);
      for (const bp of RATE_PRESETS_BP.lose_fat) {
        const l = deriveTargets({ ...p, goal: "lose_fat", goalRateBpWeek: bp }, TODAY, 3);
        expect(l.rate.tdeeKcal, lbl(p)).toBe(m.rate.tdeeKcal);
        if (l.rate.bound === "kcal_min") expect(l.rate.targetKcal, lbl(p)).toBe(l.rate.kcalMin);
        else { checked += 1; expect(l.rate.targetKcal, lbl(p)).toBeLessThan(m.rate.targetKcal); }
      }
      for (const bp of RATE_PRESETS_BP.gain_muscle) {
        const g = deriveTargets({ ...p, goal: "gain_muscle", goalRateBpWeek: bp }, TODAY, 3);
        expect(g.rate.tdeeKcal, lbl(p)).toBe(m.rate.tdeeKcal);
        expect(g.rate.targetKcal, lbl(p)).toBeGreaterThanOrEqual(m.rate.targetKcal);
        if (m.rate.bound === null) expect(g.rate.targetKcal, lbl(p)).toBeGreaterThan(m.rate.targetKcal);
      }
      const r = deriveTargets({ ...p, goal: "recomp", goalRateBpWeek: 0 }, TODAY, 4);
      const m4 = deriveTargets({ ...p, goal: "maintain", goalRateBpWeek: 0 }, TODAY, 4);
      expect(r.rate.tdeeKcal, lbl(p)).toBe(m4.rate.tdeeKcal);
      if (r.rate.bound === null && m4.rate.bound === null) {
        expect([r.rate.targetKcal, r.rate.targetKcal], lbl(p)).toEqual([m4.rate.targetKcal, r.rate.tdeeKcal]);
      }
      expect(r.training.protein, lbl(p)).toBeGreaterThanOrEqual(m4.training.protein);
      for (const goal of GOALS) {
        for (let days = 0; days <= 7; days += 1) {
          const t = deriveTargets({ ...p, goal, goalRateBpWeek: DEFAULT_RATE_BP[goal] }, TODAY, days);
          const name = `${lbl(p)} ${goal} ${days}d`;
          expect(t.training.protein, name).toBe(t.rest.protein);
          for (const d of [t.training, t.rest]) {
            expect([d.protein > 0, d.carbs >= 100, d.fat >= 50, d.kcal, d.kcal >= t.rate.kcalMin], name)
              .toEqual([true, true, true, 4 * d.protein + 4 * d.carbs + 9 * d.fat, true]);
          }
          if (t.floorsBound.length === 0) expect(Math.abs(weekly(t, days) - t.rate.targetKcal), name).toBeLessThanOrEqual(3);
        }
      }
    }
    expect([checked > 300, DEFAULT_RATE_BP.recomp]).toEqual([true, 0]);
    const edge: EnergyProfile = { sex: "unspecified", birthYear: 1949, heightCm: 145, weightKg: 49.8,
      bodyFatPct: null, activityLevel: "sedentary", goal: "maintain", goalRateBpWeek: 0 };
    expect(deriveTargets(edge, TODAY, 3).rate).toMatchObject({ tdeeKcal: 1130, kcalMin: 1210, targetKcal: 1210, bound: "kcal_min" });
    expect(deriveTargets({ ...edge, goal: "lose_fat", goalRateBpWeek: -50 }, TODAY, 3).rate)
      .toMatchObject({ tdeeKcal: 1130, kcalMin: 1250, targetKcal: 1250, bound: "kcal_min" });
  });
});

describe("step F — invalid inputs and date boundaries", () => {
  const settings = { ...defaultSettings(), sex: "female" as const, birthYear: 1990,
    heightCm: 165, weightKg: 60, activityLevel: "moderate" as const, goal: "maintain" as const };
  const derive = (over: Partial<Parameters<typeof deriveTargetRevision>[0]> = {}) =>
    deriveTargetRevision({ settings, latestWeighInKg: null, today: "2026-09-19", trainingWeekdays: [], ...over });

  it.each([
    [{ settings: { ...settings, heightCm: null } }, /incomplete/],
    [{ settings: { ...settings, activityLevel: null } }, /incomplete/],
    [{ today: "2026-9-19" }, /YYYY-MM-DD/], [{ today: "19/09/2026" }, /YYYY-MM-DD/],
    [{ today: "2027-02-29" }, /YYYY-MM-DD/], [{ today: "2026-13-01" }, /YYYY-MM-DD/],
    [{ settings: { ...settings, goal: "lose_fat" as const, goalRateBpWeek: -40 } }, /preset/],
  ])("refuses invalid input %p", (over, re) => expect(() => derive(over)).toThrow(re));

  it("handles empty/messy weekdays, Jan 1 age step, Feb 29 seed, scan expiry and day numbers", () => {
    const none = derive(), four = derive({ trainingWeekdays: [1, 2, 4, 5] }), messy = derive({ trainingWeekdays: [3, 3, 7, -1, 2.5] });
    expect([none.inputs.trainingWeekdays, none.training, four.training.carbs > four.rest.carbs, messy.inputs.trainingWeekdays,
      messy.training]).toEqual([[], none.rest, true, [3], derive({ trainingWeekdays: [3] }).training]);
    expect(four.training).not.toEqual(none.training);
    const p: EnergyProfile = { sex: "female", birthYear: 1990, heightCm: 165, weightKg: 60,
      bodyFatPct: null, activityLevel: "moderate", goal: "maintain", goalRateBpWeek: 0 };
    const dec31 = bmr(p, new Date("2026-12-31T12:00:00Z"));
    expect([dec31 - bmr(p, new Date("2027-01-01T12:00:00Z")), bmr(p, new Date("2026-06-30T12:00:00Z")),
      bmr(p, new Date("2026-01-01T12:00:00Z"))]).toEqual([5, dec31, dec31]);
    const m = { ...defaultSettings(), sex: "male" as const, birthYear: 1980, heightCm: 180,
      weightKg: 82, activityLevel: "light" as const, goal: "maintain" as const };
    const leap = deriveTargetRevision({ settings: m, latestWeighInKg: null, today: "2028-02-29", trainingWeekdays: [1, 3] });
    expect([leap.effectiveFrom, leap.seed]).toEqual(["2028-02-29",
      deriveTargetRevision({ settings: m, latestWeighInKg: null, today: "2028-02-28", trainingWeekdays: [1, 3] }).seed]);
    expect(leap.seed).toMatchObject({ bmrKcal: 1710, initialTdeeKcal: 2223 });
    const scan = (bodyFatMeasuredOn: string, today: string) => katchEligible({ bodyFatPct: 25,
      bodyFatSource: "dexa", bodyFatMeasuredOn }, new Date(`${today}T12:00:00Z`));
    expect([["2028-02-29", "2028-02-29"], ["2028-02-29", "2028-08-27"], ["2028-02-29", "2028-08-28"],
      ["2027-02-29", "2027-03-15"]].map(([a, b]) => scan(a, b))).toEqual([true, true, false, false]);
    expect([toDayNumber("2028-03-01") - toDayNumber("2028-02-28"), toDayNumber("2027-03-01") - toDayNumber("2027-02-28"),
      toDayNumber("2029-01-01") - toDayNumber("2028-01-01"), fromDayNumber(toDayNumber("2028-02-28") + 1)])
      .toEqual([2, 1, 366, "2028-02-29"]);
    for (let d = toDayNumber("2027-12-01"); d < toDayNumber("2028-04-01"); d += 1) expect(toDayNumber(fromDayNumber(d))).toBe(d);
  });
});
