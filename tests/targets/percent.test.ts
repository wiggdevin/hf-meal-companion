// Percent macro floors, validation, resolution, and WeightTrend lb conversion.
import { describe, expect, it } from "vitest";
import { toPounds, WEIGHT_LB_PER_KG } from "@/components/WeightTrend";
import { applyFloors, CARB_G_MIN, FAT_G_MIN, percentToGrams, resolveProfileMacros,
  validatePercentProfile, type MacroFloors } from "@/lib/targets/percent";

const KCAL_MIN = 1650;
const FLOORS: MacroFloors = { kcalMin: KCAL_MIN, proteinGMin: 135, fatGMin: FAT_G_MIN, carbGMin: CARB_G_MIN };

describe("percent floors, conversion, and resolution", () => {
  it("keeps constants without KCAL_MIN, converts ±10 kcal, applies floors in order, and resolves day types", async () => {
    expect([FAT_G_MIN, CARB_G_MIN]).toEqual([50, 100]);
    expect(await import("@/lib/targets/percent")).not.toHaveProperty("KCAL_MIN");
    for (const kcal of [2200, 1750]) {
      const g = percentToGrams(kcal, { proteinPct: 25, fatPct: 35, carbPct: 40 });
      expect(Math.abs(4 * g.proteinG + 9 * g.fatG + 4 * g.carbG - kcal)).toBeLessThanOrEqual(10);
    }
    expect(percentToGrams(2200, { proteinPct: 25, fatPct: 35, carbPct: 40 })).toEqual({ proteinG: 138, fatG: 86, carbG: 219 });
    const ok = applyFloors(2200, { proteinG: 138, fatG: 86, carbG: 220 }, FLOORS);
    const raised = applyFloors(2200, { proteinG: 100, fatG: 40, carbG: 360 }, FLOORS);
    const low = applyFloors(900, { proteinG: 60, fatG: 20, carbG: 60 }, FLOORS);
    expect([ok.raisedToFloor, ok.kcal, raised.raisedToFloor, raised.grams]).toEqual([false, 2200, false,
      { proteinG: 135, fatG: 50, carbG: Math.round((2200 - 4 * 135 - 9 * 50) / 4) }]);
    expect([low.grams.proteinG, low.grams.fatG, low.kcal, low.raisedToFloor])
      .toEqual([135, 50, Math.max(4 * 135 + 9 * 50 + 4 * CARB_G_MIN, KCAL_MIN), true]);
    expect(applyFloors(1200, { proteinG: 135, fatG: 50, carbG: 0 }, FLOORS).kcal).toBeGreaterThanOrEqual(KCAL_MIN);
    const res = resolveProfileMacros({ kcalTrain: 2200, kcalRest: 1750, proteinG: 135, fatG: 85, carbG: 200 }, FLOORS);
    expect([res.training.protein, res.rest.protein, res.rest.carbs < res.training.carbs, res.rest.kcal >= KCAL_MIN])
      .toEqual([135, 135, true, true]);
  });
  it("accepts a compliant split", () => {
    expect(validatePercentProfile({ proteinPct: 31, fatPct: 30, carbPct: 39 }, 2200, 1750, FLOORS)).toEqual({ ok: true });
  });
  it.each([
    [{ proteinPct: 30, fatPct: 30, carbPct: 39 }, { ok: false, error: "percent_sum" }],
    [{ proteinPct: 20, fatPct: 30, carbPct: 50 }, { ok: false, error: "protein_below_floor", minProteinPct: 30.86 }],
    [{ proteinPct: 40, fatPct: 20, carbPct: 40 }, { ok: false, error: "fat_below_floor", minFatPct: 25.72 }],
    [{ proteinPct: 40, fatPct: 40, carbPct: 20 }, { ok: false, error: "carbs_below_floor", minProteinPct: 30.86, minFatPct: 25.72 }],
  ])("rejects invalid split %o", (split, expected) => {
    const r = validatePercentProfile(split, 2200, 1750, FLOORS);
    expect(r).toMatchObject(expected);
    if (expected.error === "protein_below_floor" && !r.ok) expect((1750 * r.minProteinPct!) / 100 / 4 >= 135).toBe(true);
  });
  it("converts kg to lb with null gaps", () => {
    expect(WEIGHT_LB_PER_KG).toBeCloseTo(2.2046226218, 10);
    expect(toPounds([57.6, null, 57.4])).toEqual([127, null, 126.5]);
  });
});
