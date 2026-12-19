import { describe, expect, it } from "vitest";
import {
  extractFastPath, GHOST_CONFIDENCE, HIGH_CONFIDENCE, redactAgeAndSex, sanitizeDietFlags,
} from "@/lib/coach/onboarding-fast-path";
import { PLAN_GHOST, PLAN_HIGH } from "@/lib/coach/onboarding-fast-path-plan";
import { onboardingFactsSchema, onboardingModelFactsSchema, onboardingConfidenceBand } from "@/lib/coach/ui-blocks";
import { shiftForFirstMeal } from "@/lib/plan";

const NOW = new Date("2026-10-06T12:00:00Z");
const read = (text: string) => extractFastPath(text, new Date("2026-10-08T12:00:00Z"));

describe("extractFastPath — body, goal, sex & negation", () => {
  it.each([
    ["I'm 5'10 and want to get started", "heightCm", 177.8, HIGH_CONFIDENCE, "high", true],
    ["I'm 178 cm tall", "heightCm", 178, HIGH_CONFIDENCE],
    ["I weigh 165 lbs right now", "weightKg", 74.84, HIGH_CONFIDENCE, undefined, true],
    ["about 75 kg these days", "weightKg", 75, HIGH_CONFIDENCE],
    ["I'm 34 years old", "birthYear", 1992, HIGH_CONFIDENCE],
    ["born in 1990, if that matters", "birthYear", 1990, HIGH_CONFIDENCE],
    ["34 y.o. looking to get started", "birthYear", 1992, HIGH_CONFIDENCE],
    ["I want to lose some fat", "goal", "lose_fat", HIGH_CONFIDENCE],
    ["trying to build muscle this year", "goal", "gain_muscle", HIGH_CONFIDENCE],
    ["just want to maintain for now", "goal", "maintain", HIGH_CONFIDENCE],
    ["I'm a 34 year old male", "sex", "male", HIGH_CONFIDENCE],
    ["I'm female, 28", "sex", "female", HIGH_CONFIDENCE],
    ["I'd rather not say, but I'm 34 and want to lose fat", "sex", "unspecified", HIGH_CONFIDENCE],
    ["I am male; prefer not to say my weight", "sex", "male", HIGH_CONFIDENCE],
    ["I'm 34, want to get in shape", "birthYear", 1992, GHOST_CONFIDENCE, "ghost"],
    ["1992 I think", "birthYear", 1992, GHOST_CONFIDENCE],
    ["I weigh about 165", "weightKg", undefined, GHOST_CONFIDENCE, "ghost"],
    ["I'm pretty tall, like 178", "heightCm", 178, GHOST_CONFIDENCE],
    ["I don't want to lose weight right now", "goal", undefined, undefined],
    ["I'm not male, by the way", "sex", undefined, undefined],
    ["I want to lose weight", "goal", "lose_fat", HIGH_CONFIDENCE],
    ["I'm male", "sex", "male", HIGH_CONFIDENCE],
    ["I don't smoke; want to lose fat", "goal", "lose_fat", HIGH_CONFIDENCE],
    ["I don't smoke, but I'm male", "sex", "male", HIGH_CONFIDENCE],
    ["I don't want to lose weight, actually I do want to lose fat", "goal", "lose_fat", HIGH_CONFIDENCE],
  ] as const)("%s", (text, field, expected, conf, band?, approx?) => {
    const r = extractFastPath(text, NOW);
    if (approx) expect(r[field]).toBeCloseTo(expected as number, 1);
    else if (expected !== undefined || conf === undefined) expect(r[field]).toBe(expected);
    expect(r.confidence[field]).toBe(conf);
    if (band) expect(onboardingConfidenceBand(r.confidence[field])).toBe(band);
  });

  it("caps bare numbers below HIGH, handles activity ordering, misses, and combined sentences", () => {
    for (const text of ["I'm 34", "1992", "I weigh about 165", "I'm pretty tall, like 178"]) {
      for (const s of Object.values(extractFastPath(text, NOW).confidence)) expect(s).toBeLessThan(HIGH_CONFIDENCE);
    }
    expect(extractFastPath("I'm lightly active most days", NOW).activity).toBe("light");
    expect(extractFastPath("I'd say I'm moderately active", NOW).activity).toBe("moderate");
    expect(extractFastPath("I'm pretty active", NOW).activity).toBe("active");
    expect(extractFastPath("", NOW)).toEqual({ confidence: {} });
    expect(extractFastPath("just saying hello", NOW)).toEqual({ confidence: {} });
    const r = extractFastPath("I'm a 34 year old male, 5'10, 165 lbs, want to build muscle", NOW);
    expect(r).toMatchObject({ sex: "male", birthYear: 1992, goal: "gain_muscle" });
    expect(r.heightCm).toBeCloseTo(177.8, 1);
    expect(r.weightKg).toBeCloseTo(74.84, 1);
    for (const k of ["sex", "birthYear", "heightCm", "weightKg", "goal"] as const) expect(r.confidence[k]).toBe(HIGH_CONFIDENCE);
  });
});

describe("redactAgeAndSex & sanitizeDietFlags", () => {
  it("strips age/sex spans, hyphenated forms, decline phrases, case-insensitively, and sanitizes flags", () => {
    const r1 = redactAgeAndSex("I'm a 34 year old woman who wants to lose fat");
    expect(r1).not.toMatch(/\b34\b|\bwoman\b/);
    expect(r1).toContain("wants to lose fat");
    expect(redactAgeAndSex("5'10, 165 lbs, want to lose fat")).toBe("5'10, 165 lbs, want to lose fat");
    expect(redactAgeAndSex("I'm 34")).not.toMatch(/34/);
    expect(redactAgeAndSex("I'm male")).not.toMatch(/\bmale\b/);
    expect(redactAgeAndSex("prefer not to say")).not.toMatch(/prefer not to say/);
    expect(redactAgeAndSex("I'm 34 Years Old, a WOMAN")).not.toMatch(/34|woman/i);
    const r2 = redactAgeAndSex("I am a 34-year-old vegetarian woman and moderately active");
    expect(r2).not.toMatch(/34|\bwoman\b/);
    expect(r2).toContain("vegetarian");
    expect(r2).toContain("moderately active");
    expect(redactAgeAndSex(undefined as unknown as string)).toBe("");
    expect(redactAgeAndSex("I'm 34, 5'10")).not.toMatch(/\s{2,}/);
    expect(sanitizeDietFlags(["vegetarian", "34"])).toEqual(["vegetarian"]);
    expect(sanitizeDietFlags(["woman", "no shellfish"])).toEqual(["no shellfish"]);
    expect(sanitizeDietFlags(["34", "woman"])).toBeUndefined();
    expect(sanitizeDietFlags(undefined)).toBeUndefined();
    expect(sanitizeDietFlags(["vegetarian", "no pork"])).toEqual(["vegetarian", "no pork"]);
  });
});

describe("plan fast path & widened facts schema", () => {
  it.each([
    ["I lift Mon, Wed and Fri", [1, 3, 5]], ["I work out Monday through Friday", [1, 2, 3, 4, 5]],
    ["gym on tues and thurs", [2, 4]], ["I train on weekends", [0, 6]],
    ["I run every day", [0, 1, 2, 3, 4, 5, 6]], ["I lift Mon-Wed but not Sunday", [1, 2, 3]],
    ["I don't train on weekends, I lift Mon and Thu", [1, 4]],
  ])("training weekdays: %s → %j", (text, days) => {
    expect(read(text).trainingWeekdays).toEqual(days);
    expect(read(text).confidence.trainingWeekdays).toBe(PLAN_HIGH);
  });

  it("handles meal count, first meal, shift, pace, goal weight, and widened schema", () => {
    expect(read("I don't work out right now")).toMatchObject({ trainingWeekdays: [] });
    expect(read("I sat in the sun on Saturday").trainingWeekdays).toBeUndefined();
    expect(read("I want to lose weight").trainingWeekdays).toBeUndefined();
    expect(read("I eat 3 meals a day")).toMatchObject({ mealsPerDay: 3, confidence: { mealsPerDay: PLAN_HIGH } });
    expect(read("five times per day")).toMatchObject({ mealsPerDay: 5 });
    expect(read("usually 4 meals")).toMatchObject({ mealsPerDay: 4, confidence: { mealsPerDay: PLAN_GHOST } });
    expect(read("I don't eat 3 meals a day").mealsPerDay).toBeUndefined();
    expect(read("I eat 9 meals a day").mealsPerDay).toBeUndefined();
    expect(read("breakfast at 7:30am")).toMatchObject({ firstMealTime: "07:30", confidence: { firstMealTime: PLAN_HIGH } });
    expect(read("my first meal is around 10 am")).toMatchObject({ firstMealTime: "10:00" });
    expect(read("I eat first at 1")).toMatchObject({ firstMealTime: "13:00", confidence: { firstMealTime: PLAN_GHOST } });
    expect(read("breakfast at 12 pm")).toMatchObject({ firstMealTime: "12:00" });
    expect([shiftForFirstMeal("07:30"), shiftForFirstMeal("10:00", { mealsPerDay: 2 }), shiftForFirstMeal("7:30")])
      .toEqual([-30, 60, null]);
    expect(read("I want to lose 2 pounds a week")).toMatchObject({ requestedPaceLbPerWeek: 2, goal: "lose_fat" });
    expect(read("about a pound a week")).toMatchObject({ requestedPaceLbPerWeek: 1 });
    expect(read("half a pound a week is fine")).toMatchObject({ requestedPaceLbPerWeek: 0.5 });
    expect(read("1 kg per week")).toMatchObject({ requestedPaceLbPerWeek: 2.2 });
    const gw = read("I weigh 210 lbs and want to get down to 180 lbs");
    expect(gw.weightKg).toBeCloseTo(95.3, 1);
    expect(gw.targetWeightKg).toBeCloseTo(81.6, 1);
    expect(gw.confidence.targetWeightKg).toBe(PLAN_HIGH);
    const delta = read("I want to lose 50 pounds, I'm 5'8\"");
    expect(delta.weightKg).toBeUndefined();
    expect(delta.goal).toBe("lose_fat");
    expect(read("lose 30 lbs, I weigh 250 lbs").weightKg).toBeCloseTo(113.4, 1);
    expect(onboardingFactsSchema.safeParse({
      goal: "lose_fat", goalRateBpWeek: -50, trainingWeekdays: [1, 3, 5], dailyMovement: "feet_some",
      mealsPerDay: 4, firstMealTime: "07:30", targetWeightKg: 80, requestedPaceLbPerWeek: 1,
      confidence: { goal: 0.9, goalRateBpWeek: 1, trainingWeekdays: 0.9, dailyMovement: 1,
        mealsPerDay: 0.9, firstMealTime: 0.9, targetWeightKg: 0.9, requestedPaceLbPerWeek: 0.9 },
    }).success).toBe(true);
    for (const [extra, confidence] of [
      [{ goalRateBpWeek: -100 }, { goalRateBpWeek: 1 }],
      [{ goal: "lose_fat", goalRateBpWeek: 20 }, { goal: 1, goalRateBpWeek: 1 }],
      [{ trainingWeekdays: [1, 1] }, { trainingWeekdays: 1 }],
      [{ firstMealTime: "7:30" }, { firstMealTime: 1 }],
      [{ mealsPerDay: 3 }, {}],
    ] as [Record<string, unknown>, Record<string, number>][]) {
      expect(onboardingFactsSchema.safeParse({ ...extra, confidence }).success).toBe(false);
    }
    for (const k of ["goalRateBpWeek", "targetWeightKg", "trainingWeekdays", "mealsPerDay",
      "firstMealTime", "dailyMovement", "requestedPaceLbPerWeek"]) {
      expect(onboardingModelFactsSchema.safeParse({ [k]: 1, confidence: {} }).success, k).toBe(false);
    }
    for (const t of ["I lift Mon, Wed and Fri, 3 meals a day, breakfast at 7am, a pound a week",
      "I weigh 210 lbs and want to get down to 180 lbs", "I don't work out right now"]) {
      expect(onboardingFactsSchema.safeParse(read(t)).success, t).toBe(true);
    }
  });
});
