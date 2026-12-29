import { describe, expect, it } from "vitest";
import { lbToKg } from "@/lib/health/units";
import { scrubText } from "@/lib/today/water-scrub";
import {
  barPct, barScale, clampGoal, clampUiGoal, CUP_ML, cupsToOz, goalColumnFor, goalFor,
  goalLabelFor, mergeCups, waterProgress, wholeCups,
} from "@/lib/water";
import { autoGoalCups, autoGoalOz, hasManualGoal, resolveWaterGoal, waterGoalMode, waterWeightKg } from "@/lib/water-goal";
import { dietPrefsWithWater, waterPrefsFrom, waterPrefsOfDietPrefs, waterUnitFor } from "@/lib/water-prefs";
import { defaultWaterUnit, formatWater, formatWaterDelta, formatWaterOf, stepLabel, stepPhrase, waterValue }
  from "@/lib/water-units";

describe("water core, goals, units, and prefs", () => {
  it("rounds wholeCups with 0 for invalid/under-half values and satisfies property bounds", () => {
    for (const ml of [0, -240, Number.NaN, Number.POSITIVE_INFINITY, 100, 119]) expect(wholeCups(ml)).toBe(0);
    expect([120, 250, 359, 360, 500].map(wholeCups)).toEqual([1, 1, 1, 2, 2]);
    for (let ml = -500; ml <= 5000; ml += 7) {
      const cups = wholeCups(ml);
      expect(Number.isInteger(cups) && cups >= 0).toBe(true);
      if (ml > 0) expect(Math.abs(cups * CUP_ML - ml) <= CUP_ML / 2 && wholeCups(ml + CUP_ML) === cups + 1).toBe(true);
    }
  });

  it("handles cup constants, progress, clamping, day-type goals, and bar geometry", () => {
    const goals = { water_goal_cups_training: 10, water_goal_cups_rest: 7 };
    expect([CUP_ML, mergeCups(3, 5), mergeCups(5, 3), cupsToOz(6), cupsToOz(0)]).toEqual([240, 5, 5, 48, 0]);
    expect([waterProgress(4, 8), waterProgress(9, 8), waterProgress(0, 0)])
      .toEqual([{ pct: 50, met: false }, { pct: 100, met: true }, { pct: 0, met: false }]);
    expect([clampGoal(0), clampGoal(31), clampGoal(8.4), clampUiGoal(0), clampUiGoal(21), clampUiGoal(6.6)])
      .toEqual([1, 30, 8, 1, 20, 7]);
    expect([goalFor("training-10", goals), goalFor("training-7-fasted", goals), goalFor("rest", goals),
      goalFor("rest", { water_goal_cups: 9 }), goalFor("rest", {}), goalFor("rest", undefined)]).toEqual([10, 10, 7, 9, 8, 8]);
    expect([goalColumnFor("training-7-fasted"), goalColumnFor("rest"), goalLabelFor("training-10"), goalLabelFor("rest")])
      .toEqual(["water_goal_cups_training", "water_goal_cups_rest", "Training-day goal", "Rest-day goal"]);
    expect([barScale(6, 8), barScale(12, 8), barScale(0, 0),
      barPct(8, barScale(6, 8)), barPct(6, barScale(6, 8)), barPct(12, barScale(12, 8)), barPct(99, 0)])
      .toEqual([8, 12, 1, 100, 75, 100, 0]);
  });

  it("computes auto/manual goals from body weight and resolves prefs precedence", () => {
    const w = lbToKg(215);
    const stored = { water_goal_cups: 8, water_goal_cups_training: 10, water_goal_cups_rest: 7 };
    expect([autoGoalOz(w, "rest"), autoGoalOz(lbToKg(150), "rest"), autoGoalOz(lbToKg(120), "rest"),
      autoGoalCups(w, "rest"), autoGoalOz(lbToKg(90), "rest"), autoGoalOz(lbToKg(280), "rest"),
      autoGoalOz(lbToKg(400), "rest"), autoGoalOz(w, "training-10"), autoGoalOz(w, "training-7-fasted"),
      autoGoalOz(lbToKg(260), "training-10"), autoGoalOz(w)]).toEqual([128, 88, 72, 16, 64, 160, 160, 144, 144, 160, 128]);
    for (const bad of [null, undefined, 0, -3, Number.NaN]) {
      expect([autoGoalOz(bad, "rest"), autoGoalOz(bad, "training-10")]).toEqual([64, 64]);
    }
    expect([waterWeightKg(null, undefined, 0, "", 80, 90), waterWeightKg("97.5"), waterWeightKg(null, Number.NaN)])
      .toEqual([80, 97.5, null]);
    expect([hasManualGoal({ water_goal_cups: 8, water_goal_cups_training: 8, water_goal_cups_rest: 8 }),
      hasManualGoal(undefined), hasManualGoal(stored), waterGoalMode({}, { water_goal_cups: 11 })])
      .toEqual([false, false, true, "manual"]);
    expect(resolveWaterGoal({ dayType: "rest", stored: { water_goal_cups_rest: 8 }, prefs: {}, weightKg: w }))
      .toEqual({ cups: 16, mode: "auto", autoCups: 16, manualCups: 8 });
    expect(resolveWaterGoal({ dayType: "rest", stored, prefs: {}, weightKg: w }))
      .toEqual({ cups: 7, mode: "manual", autoCups: 16, manualCups: 7 });
    expect([resolveWaterGoal({ dayType: "training-10", stored, prefs: {}, weightKg: w }).cups,
      resolveWaterGoal({ dayType: "rest", stored, prefs: { goal: "auto" }, weightKg: w }).cups,
      resolveWaterGoal({ dayType: "rest", stored: {}, prefs: { goal: "manual" }, weightKg: w }).cups]).toEqual([10, 16, 8]);
  });

  it("converts/formats units, labels steps, defaults to oz, and validates/merges diet_prefs.water", () => {
    expect([waterValue(1, "oz"), waterValue(1, "cups"), waterValue(1, "ml"), waterValue(16, "oz"), waterValue(16, "ml"),
      waterValue(500 / 240, "oz"), waterValue(500 / 240, "cups")]).toEqual([8, 1, 237, 128, 3792, 17, 2.1]);
    expect([formatWater(8, "oz"), formatWater(1, "cups"), formatWater(8, "ml"), formatWaterOf(4, 16, "oz"),
      formatWaterOf(4, 8, "cups"), formatWaterDelta(6, "oz"), formatWaterDelta(-1, "cups"),
      scrubText(6, 6, 16, "oz"), scrubText(2, 1, 0, "cups")])
      .toEqual(["64 oz", "1 cup", "1,896 ml", "32 of 128 oz", "4 of 8 cups", "+48 oz", "−1 cup",
        "+48 oz → 96 / 128 oz", "+1 cup → 3 cups"]);
    expect([stepPhrase("oz"), stepPhrase("cups"), stepPhrase("ml"), stepLabel("oz"), stepLabel("cups"), stepLabel("ml")])
      .toEqual(["8 oz", "a cup", "237 ml", "8 oz", "Cup", "237 ml"]);
    for (const loc of ["en-US", "en", null, "en-GB", "fr", "es_US"]) expect(defaultWaterUnit(loc)).toBe("oz");
    expect([waterPrefsFrom({ unit: "cups", goal: "auto" }), waterPrefsFrom({ unit: "gallons", goal: "always" }),
      waterPrefsOfDietPrefs({ flags: [], water: { unit: "ml" } }), waterPrefsOfDietPrefs(null)])
      .toEqual([{ unit: "cups", goal: "auto" }, {}, { unit: "ml" }, {}]);
    const kept = { flags: ["no_dairy"], text: "Keep fibre gentle", lifestyle: { cookingEffort: "minimal" }, water: { unit: "oz" } };
    expect([dietPrefsWithWater(kept, { goal: "manual" }), dietPrefsWithWater(null, { unit: "cups" })])
      .toEqual([{ ...kept, water: { unit: "oz", goal: "manual" } }, { flags: [], water: { unit: "cups" } }]);
    expect([waterUnitFor({ unit: "cups" }, "en-GB"), waterUnitFor({}, "en-US"), waterUnitFor(undefined, "de-DE")])
      .toEqual(["cups", "oz", "oz"]);
  });
  it.each<unknown>(["vegan", ["no_dairy", 7], null, {}])("leaves a damaged list of diet rules (%j) as it is stored", (flags) => {
    expect(dietPrefsWithWater({ flags }, { unit: "ml" })).toEqual({ flags, water: { unit: "ml" } });
  });
});
