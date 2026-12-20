/** Profile math tests: BMR UTC age, pinned-day floors, pace chips/dates/activity, and rate eligibility. */
import { afterEach, describe, expect, it } from "vitest";
import { isPregnant } from "@/lib/policy/pregnancy-tuna";
import { inferActivity } from "@/lib/profile/activity-infer";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { bmr, type EnergyProfile } from "@/lib/profile/energy";
import { chipForRequestedPace, impliedDate, paceChoices, roundLbHalfUp, type PaceChoices } from "@/lib/profile/pace";
import {
  AdultOnlyError, adultAgeUnconfirmed, ageOnBirthDate, eligibilityFromSafetyAnswers, isMinorOn, paceAllowed,
  profileAffectsPace, SAFETY_CONDITION_TEXT, safetyConditionEntries, standardProtein, targetEligibility,
} from "@/lib/profile/rate-eligibility";
import { defaultSettings } from "@/lib/store";
import type { ActivityLevel, Goal, Macros, Settings } from "@/lib/types";

const SAVED_TZ = process.env.TZ;
afterEach(() => { if (SAVED_TZ === undefined) delete process.env.TZ; else process.env.TZ = SAVED_TZ; });
const expectFloors = (day: Macros, floors: ReturnType<typeof deriveTargetRevision>["floors"]) => {
  expect(day.carbs >= floors.carbGMin && day.fat >= floors.fatGMin && day.protein >= floors.proteinGMin
    && day.kcal >= floors.kcalMin && day.kcal === 4 * day.protein + 4 * day.carbs + 9 * day.fat).toBe(true);
};

describe("profile math", () => {
  it("keeps BMR UTC age equal across zones and enforces pinned and kidney floors", () => {
    const profile: EnergyProfile = { sex: "female", birthYear: 1990, heightCm: 165, weightKg: 60,
      activityLevel: "moderate", goal: "recomp", goalRateBpWeek: 0 };
    const effective = new Date("2026-12-31T12:00:00Z");
    process.env.TZ = "UTC";
    const utc = bmr(profile, effective);
    process.env.TZ = "Pacific/Auckland";
    expect([bmr(profile, effective), utc]).toEqual([utc, 1290.25]);
    const derive = (over: Partial<Settings>, eligibility?: ReturnType<typeof targetEligibility>) => deriveTargetRevision({
      settings: { ...defaultSettings(), sex: "female", birthYear: 1968, heightCm: 170, weightKg: 72.6,
        activityLevel: "moderate", goal: "recomp", trainingWeekdays: [1, 3, 4, 5], ...over },
      latestWeighInKg: null, today: "2026-10-10", trainingWeekdays: [1, 3, 4, 5], ...(eligibility ? { eligibility } : {}),
    });
    const restPin = derive({ restKcal: 900 });
    expect([restPin.rest, restPin.floors]).toEqual([{ protein: 145, carbs: 100, fat: 50, kcal: 1430 },
      expect.objectContaining({ kcalMin: 1430, carbGMin: 100, proteinGMin: 145 })]);
    expectFloors(restPin.rest, restPin.floors);
    expectFloors(restPin.training, restPin.floors);
    const protPin = derive({ proteinG: 100, restKcal: 1000, trainingKcal: 1000 });
    expect(protPin.floors).toMatchObject({ proteinGMin: 100, kcalMin: 4 * 100 + 450 + 400 });
    expectFloors(protPin.rest, protPin.floors);
    expectFloors(protPin.training, protPin.floors);
    const free = derive({});
    expect(free.floors.kcalMin).toBe(4 * free.training.protein + 450 + 400);
    expectFloors(free.rest, free.floors);
    const kidney = { holds: ["kidney" as const], minor: false };
    const high = derive({ proteinG: 145 }, kidney);
    expect([high.training.protein, high.rest.protein, high.floors.proteinGMin, high.pins.proteinG]).toEqual([58, 58, 58, 145]);
    expectFloors(high.rest, high.floors);
    expect(derive({ proteinG: 50 }, kidney).training.protein).toBe(50);
  });

  it("matches §2b personas, guards, rounding, impliedDate, and monotonic activity inference", () => {
    const TODAY = new Date("2026-10-08T12:00:00.000Z");
    const p = (sex: "male" | "female", age: number, ft: number, inc: number, lb: number, activityLevel: ActivityLevel, goal: Goal) =>
      ({ sex, birthYear: 2026 - age, heightCm: (ft * 12 + inc) * 2.54, weightKg: lb / 2.2046226218,
        bodyFatPct: null, activityLevel, goal });
    const pace = (prof: ReturnType<typeof p>, eligibility?: Parameters<typeof paceChoices>[0]["eligibility"]) =>
      paceChoices({ profile: prof, today: TODAY, trainingDays: 0, eligibility });
    const chips = (r: PaceChoices) => r.kind === "choices"
      ? r.choices.map((c) => [c.label, c.targetKcal, c.underTenth ? "<0.1" : c.lbPerWeek, c.bound]) : r.kind;
    for (const [prof, expected, expChips] of [
      [p("female", 35, 5, 4, 150, "sedentary", "lose_fat"), { tdeeKcal: 1632, kcalMin: 1394, preselectedBp: -50 },
        [["Gentle", 1445, 0.4, null], ["Steady", 1394, 0.5, "kcal_min"]]],
      [p("male", 40, 5, 10, 200, "light", "lose_fat"), { tdeeKcal: 2370, kcalMin: 1574 },
        [["Gentle", 2121, 0.5, null], ["Steady", 1896, 0.9, "rate_cap"]]],
      [p("female", 45, 5, 6, 250, "sedentary", "lose_fat"), { tdeeKcal: 2155, kcalMin: 1526 },
        [["Gentle", 1843, 0.6, null], ["Steady", 1724, 0.9, "rate_cap"]]],
      [p("female", 60, 5, 2, 130, "sedentary", "lose_fat"), { tdeeKcal: 1336, kcalMin: 1322, preselectedBp: -25 },
        [["Gentle", 1322, "<0.1", "kcal_min"]]],
      [p("male", 30, 6, 0, 180, "active", "gain_muscle"), { tdeeKcal: 2812, preselectedBp: 20 },
        [["Gentle", 2902, 0.2, null], ["Steady", 2992, 0.4, null], ["Faster", 3037, 0.5, null]]],
      [p("female", 28, 5, 5, 130, "moderate", "gain_muscle"), { tdeeKcal: 1849, kcalMin: 1274 },
        [["Gentle", 1914, 0.1, null], ["Steady", 1979, 0.3, null]]],
    ] as const) {
      const res = pace(prof);
      expect([res, chips(res)]).toEqual([expect.objectContaining(expected), expChips]);
    }
    expect([pace(p("female", 60, 5, 0, 100, "sedentary", "lose_fat")), pace(p("female", 35, 5, 4, 150, "light", "recomp")),
      pace(p("female", 35, 5, 4, 150, "light", "maintain")).kind,
      pace(p("female", 35, 5, 4, 150, "light", "lose_fat"),
        targetEligibility({ profiles: [{ profileId: "trying_to_conceive" }] })).kind])
      .toEqual([{ kind: "minimum", goal: "lose_fat", storeBp: -25, kcalMin: 1214, tdeeKcal: 1134 },
        { kind: "none", goal: "recomp" }, "none", "choices"]);
    for (const c of ["Pregnant", "Breastfeeding", "anorexia", "CKD", "Diet set by my clinician"]) {
      expect(pace(p("female", 35, 5, 4, 150, "light", "lose_fat"), targetEligibility({ conditions: [c] })).kind).toBe("held");
    }
    for (const lb of [100, 130, 160, 200, 260, 330]) {
      for (const goal of ["lose_fat", "gain_muscle"] as const) {
        const res = pace(p("male", 33, 5, 9, lb, "moderate", goal));
        if (res.kind !== "choices") continue;
        expect([res.choices.length <= 3, new Set(res.choices.map((c) => c.targetKcal)).size,
          res.choices.every((c) => [-25, -50, -75, 10, 20, 25].includes(c.bp))]).toEqual([true, res.choices.length, true]);
      }
    }
    expect([roundLbHalfUp(0.45), roundLbHalfUp(-0.449), roundLbHalfUp(0.04)]).toEqual([0.5, 0.4, 0]);
    const sample = pace(p("male", 40, 5, 10, 200, "light", "lose_fat"));
    if (sample.kind !== "choices") throw new Error("expected chips");
    expect([2, 0.5, 0.2].map((r) => chipForRequestedPace(sample.choices, r))).toMatchObject([
      { choice: { label: "Steady" }, capped: true }, { choice: { label: "Gentle" }, capped: false }, { choice: { label: "Gentle" } },
    ]);
    const steady = { lbPerWeek: 1, underTenth: false, bound: null, effectiveRatePctWeek: -0.5 };
    const base = { goal: "lose_fat" as const, currentLb: 200, heightCm: 177.8, today: "2026-10-08" };
    const dt = (goalLb: number | null, extra: Record<string, unknown> = {}) =>
      impliedDate({ ...base, goalLb, choice: steady, ...extra });
    expect([dt(180), dt(210), dt(120), dt(180, { choice: { ...steady, bound: "kcal_min" } }),
      dt(140, { choice: { ...steady, lbPerWeek: 0.5 } }), dt(null), dt(180, { goal: "maintain" }),
      dt(160, { goal: "gain_muscle", currentLb: 150, choice: { ...steady, lbPerWeek: 0.4, effectiveRatePctWeek: 0.2 } })])
      .toMatchObject([{ kind: "date", weeks: 20, date: "2027-02-25" }, { reason: "wrong_side" }, { reason: "below_bmi" },
        { reason: "minimum_sets_pace" }, { reason: "too_long" }, { reason: "no_goal_weight" }, { reason: "no_pace" },
        { kind: "date", weeks: 25 }]);
    for (const [dailyMovement, trainingWeekdays, level] of [
      ["mostly_sitting", [], "sedentary"], ["mostly_sitting", [1, 3], "light"], ["mostly_sitting", [1, 3, 5], "light"],
      ["mostly_sitting", [0, 1, 2, 3, 4], "moderate"], ["feet_some", [], "light"], ["feet_some", [1, 2, 3], "moderate"],
      ["feet_most", [2], "moderate"], ["feet_most", [1, 2, 3], "active"],
      ["hard_work", [], "active"], ["hard_work", [0, 1, 2, 3, 4, 5], "very_active"],
    ] as const) expect(inferActivity({ dailyMovement, trainingWeekdays })).toBe(level);
    expect([inferActivity({}), inferActivity({ dailyMovement: "mostly_sitting", trainingWeekdays: [1, 1, 1, 1, 1] })])
      .toEqual(["sedentary", "light"]);
    const order = ["sedentary", "light", "moderate", "active", "very_active"];
    const rows = ["mostly_sitting", "feet_some", "feet_most", "hard_work"] as const;
    const lvl = (r: number, d: number) => order.indexOf(inferActivity({
      dailyMovement: rows[r], trainingWeekdays: [0, 1, 2, 3, 4, 5, 6].slice(0, d),
    }));
    for (let r = 0; r < rows.length; r += 1) {
      for (let d = 0; d <= 7; d += 1) {
        if (r > 0) expect(lvl(r, d)).toBeGreaterThanOrEqual(lvl(r - 1, d));
        if (d > 0) expect(lvl(r, d)).toBeGreaterThanOrEqual(lvl(r, d - 1));
        if (lvl(r, d) === 4) expect([r, d >= 5]).toEqual([3, true]);
      }
    }
  });

  it("parses rate eligibility holds, age/DOB, safety answers, and derivation holds", () => {
    for (const [conds, holds] of [
      [["Pregnant"], ["pregnancy"]], [["32 weeks pregnant"], ["pregnancy"]], [["expecting"], ["pregnancy"]],
      [["Breastfeeding"], ["breastfeeding"]], [["breast-feeding my son"], ["breastfeeding"]],
      [["lactating"], ["breastfeeding"]], [["anorexia, in recovery"], ["eating_disorder"]],
      [["bulimia"], ["eating_disorder"]], [["ARFID"], ["eating_disorder"]], [["binge eating disorder"], ["eating_disorder"]],
      [["CKD stage 3"], ["kidney"]], [["renal failure"], ["kidney"]], [["on dialysis"], ["kidney"]],
      [["Diet set by my clinician"], ["clinician_diet"]], [["Pregnant", "kidney disease"], ["pregnancy", "kidney"]],
      [["IBS", "lactose intolerance"], []],
    ] as [string[], string[]][]) expect(targetEligibility({ conditions: conds }).holds).toEqual(holds);
    expect([targetEligibility({}), targetEligibility({ profiles: [
      { profileId: "pregnancy" }, { profileId: "lactation" }, { profileId: "ckd_dialysis" },
      { profileId: "eating_disorder_recovery" }, { profileId: "halal", source: "clinician_directed_per_user" },
    ] }).holds, targetEligibility({ profiles: [{ profileId: "trying_to_conceive" }, { profileId: "toString" }] }).holds,
    targetEligibility({ profiles: [{ profileId: "minor_under_18" }] }).minor,
    profileAffectsPace("pregnancy"), profileAffectsPace("minor_under_18"),
    profileAffectsPace("halal"), profileAffectsPace("constructor")]).toEqual([
      { holds: [], minor: false }, ["pregnancy", "breastfeeding", "eating_disorder", "kidney", "clinician_diet"],
      [], true, true, true, false, false,
    ]);
    expect([isMinorOn(2009, "2026-10-08"), isMinorOn(2008, "2026-01-01"), isMinorOn(null, "2026-10-08"),
      targetEligibility({ birthYear: 2010, onDate: "2026-10-08" }).minor,
      ageOnBirthDate("2008-12-01", "2026-10-10"), ageOnBirthDate("2008-10-10", "2026-10-10"),
      ageOnBirthDate("2008-03-01", "2026-10-10"), ageOnBirthDate("2008-02-30", "2026-10-10"),
      isMinorOn(2008, "2026-10-10", "2008-12-01"), isMinorOn(2008, "2026-10-10", "2008-03-01"),
      isMinorOn(2008, "2026-10-10", "2009-12-01"), isMinorOn(2008, "2026-10-10", "not a date"),
      adultAgeUnconfirmed(2008, "2026-10-10"), adultAgeUnconfirmed(2007, "2026-10-10"),
      adultAgeUnconfirmed(2009, "2026-10-10"), adultAgeUnconfirmed(null, "2026-10-10")])
      .toEqual([true, false, false, true, 17, 18, 18, null, true, false, false, false, true, false, false, false]);
    expect([safetyConditionEntries({ pregnancy: "pregnant", clinicianDiet: true, conditionText: "  kidney stones  " }),
      safetyConditionEntries({ pregnancy: "trying_to_conceive" }),
      paceAllowed(eligibilityFromSafetyAnswers({ pregnancy: "trying_to_conceive" })),
      paceAllowed(eligibilityFromSafetyAnswers({ pregnancy: "breastfeeding" })),
      standardProtein(eligibilityFromSafetyAnswers({ conditionText: "dialysis" })),
      isPregnant([SAFETY_CONDITION_TEXT.pregnant]), isPregnant([SAFETY_CONDITION_TEXT.breastfeeding])])
      .toEqual([["Pregnant", "Diet set by my clinician", "kidney stones"], [], true, false, true, true, false]);
    const input = (over: Record<string, unknown> = {}, eligibility?: ReturnType<typeof targetEligibility>) => ({
      settings: { ...defaultSettings(), sex: "female" as const, birthYear: 1990, heightCm: 165, weightKg: 70,
        activityLevel: "sedentary" as const, goal: "lose_fat" as const, goalRateBpWeek: -50, ...over },
      latestWeighInKg: null, today: "2026-10-08", trainingWeekdays: [], ...(eligibility ? { eligibility } : {}),
    });
    expect(() => deriveTargetRevision(input({ birthYear: 2010 }))).toThrow(AdultOnlyError);
    const free = deriveTargetRevision(input());
    const held = deriveTargetRevision(input({}, targetEligibility({ conditions: ["Pregnant"] })));
    expect([free.inputs.goalRateBpWeek, held.inputs.goalRateBpWeek, held.inputs.goal, held.seed.initialTdeeKcal,
      held.training.kcal > free.training.kcal]).toEqual([-50, 0, "lose_fat", free.seed.initialTdeeKcal, true]);
  });
});
