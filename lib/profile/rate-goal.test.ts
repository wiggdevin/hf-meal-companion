import { describe, expect, it } from "vitest";
import {
  DEFAULT_RATE_BP, RATE_PRESETS_BP, confirmedRate as cr, macroMinimumKcal as mm,
  proteinBasisKg as pb, rateTarget, settingsWithGoalRate as sw, validateRate,
} from "./rate-goal";

describe("rate-goal", () => {
  const base = { tdeeKcal: 1873, weightBasisKg: 72.6, kcalMin: 1430 };
  const rt = (over: Partial<Parameters<typeof rateTarget>[0]>) => rateTarget({ ...base, ...over } as Parameters<typeof rateTarget>[0]);
  const bef = { goal: "lose_fat" as const, goalRateBpWeek: -25 };
  const leg = { goal: "lose_fat" as const, goalRateBpWeek: null };
  it.each([[-25, 1673, null], [-50, 1498, "rate_cap"], [-75, 1498, "rate_cap"],
    [10, 1953, null], [20, 2033, null], [25, 2060, "rate_cap"]] as const)(
    "%i bp/week → %i kcal", (goalRateBpWeek, kcal, bound) => {
      const out = rt({ goalRateBpWeek, kcalMin: goalRateBpWeek > 0 ? 1374 : 1430 });
      expect([out.targetKcal, out.bound]).toEqual([kcal, bound]);
    });
  it.each<[string, () => void]>([
    ["presets and defaults", () => expect([RATE_PRESETS_BP, DEFAULT_RATE_BP]).toEqual([
      { lose_fat: [-25, -50, -75], gain_muscle: [10, 20, 25], maintain: [0], recomp: [0] },
      { lose_fat: -50, gain_muscle: 20, maintain: 0, recomp: 0 }])],
    ["validates membership and direction", () => {
      for (const [g, r, ok] of [["maintain", 0, true], ["recomp", -25, false], ["maintain", 10, false],
        ["lose_fat", 20, false], ["lose_fat", -40, false], ["gain_muscle", 25, true]] as const) {
        expect(validateRate(g, r)).toBe(ok);
      }
    }],
    ["effective rate when cap binds", () => expect(rt({ goalRateBpWeek: -75 }).effectiveRatePctWeek).toBeCloseTo(-0.469, 3)],
    ["equals TDEE at 0 bp", () => expect(rt({ goalRateBpWeek: 0 })).toMatchObject({ targetKcal: 1873, bound: null })],
    ["raises target to macro minimum", () => expect(rt({ tdeeKcal: 1300, weightBasisKg: 40, goalRateBpWeek: -75, kcalMin: 1170 }))
      .toMatchObject({ targetKcal: 1170, bound: "kcal_min" })],
    ["uses higher account minimum", () => expect(rt({ tdeeKcal: 1300, weightBasisKg: 40, goalRateBpWeek: -75,
      kcalMin: Math.max(1250, 1170) })).toMatchObject({ targetKcal: 1250, bound: "kcal_min" })],
    ["never breaks TDEE cap or minimum", () => {
      for (const tdeeKcal of [1100, 1500, 2200, 3400]) {
        for (const goalRateBpWeek of [-75, -50, -25, 0, 10, 20, 25]) {
          for (const weightBasisKg of [45, 70, 120]) {
            const { targetKcal: k } = rt({ tdeeKcal, weightBasisKg, goalRateBpWeek, kcalMin: 1200 });
            expect(k >= 1200 && (k <= 1200 || (k >= Math.round(0.8 * tdeeKcal) - 1 && k <= Math.round(1.1 * tdeeKcal) + 1))).toBe(true);
          }
        }
      }
    }],
    ["macroMinimumKcal", () => expect([mm({ proteinGMin: 145, fatGMin: 50, carbGMin: 100 }),
      mm({ proteinGMin: 131, fatGMin: 50, carbGMin: 100 })]).toEqual([1430, 1374])],
    ["proteinBasisKg caps at BMI 30", () => {
      expect(pb(100, 170)).toBeCloseTo(86.7, 1);
      expect([Math.round(pb(100, 170) * 2), pb(72.6, 170)]).toEqual([173, 72.6]);
    }],
    ["confirmedRate valid preset", () => expect([cr("lose_fat", -25), cr("gain_muscle", 20)]).toEqual([-25, 20])],
    ["confirmedRate 0 for maintain/recomp", () => expect([cr("maintain", null), cr("recomp", -50)]).toEqual([0, 0])],
    ["confirmedRate null when invalid", () => expect([cr("lose_fat", null), cr("lose_fat", 0),
      cr("lose_fat", 20), cr(null, -50)]).toEqual([null, null, null, null])],
    ["assigns default rate on goal change", () => expect([
      sw(bef, { goal: "gain_muscle", goalRateBpWeek: -25 }), sw(bef, { goal: "gain_muscle", goalRateBpWeek: 10 }),
      sw(bef, { goal: "maintain", goalRateBpWeek: -25 }),
    ]).toEqual([{ goal: "gain_muscle", goalRateBpWeek: 20 }, { goal: "gain_muscle", goalRateBpWeek: 10 },
      { goal: "maintain", goalRateBpWeek: 0 }])],
    ["keeps unconfirmed rate when goal unchanged", () => expect([sw(leg, { ...leg }), sw(bef, { ...bef })]).toEqual([leg, bef])],
    ["drops invalid rate keeping stored", () => expect([sw(bef, { goal: "lose_fat", goalRateBpWeek: 20 }),
      sw(leg, { goal: "lose_fat", goalRateBpWeek: -40 }), sw(bef, { goal: "lose_fat", goalRateBpWeek: -75 })])
      .toEqual([bef, leg, { goal: "lose_fat", goalRateBpWeek: -75 }])],
    ["clears rate with goal", () => expect(sw(bef, { goal: null, goalRateBpWeek: -25 })).toEqual({ goal: null, goalRateBpWeek: null })],
  ])("%s", (_, check) => check());
});
