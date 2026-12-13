/**
 * JADOS 06 audit (Lane E): "a calorie adjustment from activity never moves the protein portion"
 * (plan 06; AGENTS.md "A calorie change never moves the protein portion"). Liquid Dynamic Nutrition
 * keeps protein still on every cut and every ordinary add; the one exception is a documented bonus
 * of up to PROTEIN_BONUS_MAX_G on a heavy strength day with no protein pin (docs/code-map.md row 22,
 * lib/nutrition/liquid-dynamic.ts splitDelta). JE-011 records that conflict for an owner ruling; it
 * is not weakened to "protein never drops". Liquid output is shown on /body and returned by the MCP
 * tool and the native app; it does not feed meal plate portions.
 */
import { describe, expect, it } from "vitest";
import { LIQUID_MODES, type LiquidWorkout } from "@/lib/nutrition/liquid-dynamic-types";
import { PROTEIN_BONUS_MAX_G, computeLiquidDynamicNutrition, splitDelta } from "@/lib/nutrition/liquid-dynamic";
import { liquidInput, recentDay } from "@/tests/fixtures/jados-health";

const DATE = "2027-03-10";
const at = (hhmm: string) => `${DATE}T${hhmm}:00.000Z`;

/** A heavy hand-logged strength session (≥ 300 kcal), not covered by any device energy window. */
const heavyLift: LiquidWorkout = { modality: "strength", start: at("13:00"), end: at("14:00"),
  activeKcal: 420, rpe: 8, source: "manual" };

describe("protein stays still on ordinary activity changes", () => {
  const energies = [null, 0, 150, 400, 900, 1600];
  const progress = [0.25, 0.5, 0.75, 1];
  const sessions: LiquidWorkout[][] = [
    [],
    [{ modality: "endurance", start: at("12:00"), end: at("13:00"), activeKcal: 520, rpe: 8, source: "manual" }],
    [{ modality: "strength", start: at("12:00"), end: at("12:30"), activeKcal: 120, rpe: 5, source: "manual" }],
    [{ modality: "hiit", start: at("12:00"), end: at("12:40"), activeKcal: 380, rpe: 9, source: "apple_healthkit" }],
  ];

  it("delta.protein is 0 across modes, energy levels, day progress and non-strength or light sessions", () => {
    let checked = 0;
    for (const mode of LIQUID_MODES) for (const kcal of energies) for (const p of progress) for (const todayWorkouts of sessions) {
      const out = computeLiquidDynamicNutrition(liquidInput({
        preferences: { enabled: true, mode, weeklyRebalance: false }, dayProgressFraction: p, todayWorkouts,
        todayActiveEnergy: { kcal, coverage: "intervals", windows: [] } }));
      expect(out.delta!.protein, `${mode} kcal=${kcal} p=${p} sessions=${todayWorkouts.length}`).toBe(0);
      expect(out.dynamic!.protein).toBe(150);
      checked += 1;
    }
    expect(checked).toBe(LIQUID_MODES.length * energies.length * progress.length * sessions.length);
  });

  it("a cut moves carbs and fat only", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ dayProgressFraction: 1,
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } }));
    expect(out.delta!.kcal).toBeLessThan(0);
    expect(out.delta!.protein).toBe(0);
    expect(splitDelta({ kcal: 2300, protein: 150, carbs: 250, fat: 75 }, -400,
      { floors: { kcalMin: 1700, proteinGMin: 120, fatGMin: 50, carbGMin: 120 }, proteinBonus: true, carbShare: 0.7 }).protein).toBe(0);
  });

  it("a protein pin keeps protein still even on a heavy strength day", () => {
    const base = liquidInput();
    const out = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [heavyLift],
      baseline: { ...base.baseline!, pins: { trainingKcal: null, restKcal: null, proteinG: 150 } },
      todayActiveEnergy: { kcal: 700, coverage: "intervals", windows: [] } }));
    expect(out.delta!.kcal).toBeGreaterThan(0);
    expect(out.delta!.protein).toBe(0);
  });

  it("poor sleep never turns into a protein change", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ recentDays: [recentDay("2027-03-09", { sleepMinutes: 240 })],
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } }));
    expect(out.delta!.protein).toBe(0);
  });
});

describe("heavy strength day protein bonus (JE-011)", () => {
  const heavyDay = () => computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [heavyLift],
    todayActiveEnergy: { kcal: 700, coverage: "intervals", windows: [] } }));

  it("pins today's value: the activity add moves protein up by the bonus (1..10 g)", () => {
    const out = heavyDay();
    expect(out.delta!.kcal).toBeGreaterThan(0);
    expect(out.delta!.protein).toBeGreaterThan(0);
    expect(out.delta!.protein).toBeLessThanOrEqual(PROTEIN_BONUS_MAX_G);
  });

  it.fails("JE-011 a calorie add from a heavy strength session leaves the protein portion unchanged", () => {
    expect(heavyDay().delta!.protein).toBe(0);
  });
});
