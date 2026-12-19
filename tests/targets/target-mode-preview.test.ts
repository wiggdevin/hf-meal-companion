/** TargetModeSheet preview and request builder for grams and percent modes (incl. A054 local-day dating). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gramsModeKcal, previewGrams, targetModeRequest } from "@/components/TargetModeSheet";
import { CARB_G_MIN, FAT_G_MIN, type MacroFloors } from "@/lib/targets/percent";

const PCT = { proteinPct: 30, fatPct: 30, carbPct: 40 };
const FLOORS: MacroFloors = { kcalMin: 1650, proteinGMin: 135, fatGMin: FAT_G_MIN, carbGMin: CARB_G_MIN };

describe("TargetModeSheet grams and percent preview", () => {
  it("matches previewGrams for compliant and invalid splits", () => {
    const out = previewGrams(2200, 1750, { proteinPct: 31, fatPct: 30, carbPct: 39 }, FLOORS);
    expect([out.ok, out.training.proteinG >= 135, out.rest.proteinG >= 135]).toEqual([true, true, true]);
    expect(Math.abs(4 * out.training.proteinG + 9 * out.training.fatG + 4 * out.training.carbG - 2200)).toBeLessThanOrEqual(10);
    const lowProtein = previewGrams(2200, 1750, { proteinPct: 20, fatPct: 30, carbPct: 50 }, FLOORS);
    expect(lowProtein).toMatchObject({ ok: false, error: "protein_below_floor" });
    expect(lowProtein.minProteinPct).toBeCloseTo(30.86, 2);
    expect(previewGrams(2200, 1750, { proteinPct: 30, fatPct: 30, carbPct: 39 }, FLOORS).error).toBe("percent_sum");
  });
  it("tracks grams mode calories and builds grams and percent requests", () => {
    const [grams, noon] = [{ proteinG: 140, fatG: 70, carbG: 252 }, new Date("2026-10-10T20:00:00.000Z")];
    const [init, stepped] = [{ kcalTrain: 2198, kcalRest: 1802, grams }, { ...grams, proteinG: 145 }];
    expect([gramsModeKcal(init, grams), gramsModeKcal(init, stepped), gramsModeKcal(init, { ...grams, carbG: 257 }),
      gramsModeKcal({ kcalTrain: 2198, kcalRest: 900, grams }, grams).kcalRest])
      .toEqual([{ kcalTrain: 2198, kcalRest: 1802 }, { kcalTrain: 2218, kcalRest: 1822 },
        { kcalTrain: 2218, kcalRest: 1802 }, 4 * 140 + 9 * 70]);
    expect(targetModeRequest("grams", init, PCT, stepped, noon))
      .toMatchObject({ mode: "grams", kcalTrain: 2218, kcalRest: 1822, grams: stepped });
    expect(targetModeRequest("percent", init, PCT, grams, noon))
      .toMatchObject({ mode: "percent", kcalTrain: 2198, kcalRest: 1802 });
  });
  describe("local-day dating (A054)", () => {
    let savedTz: string | undefined;
    beforeEach(() => { savedTz = process.env.TZ; process.env.TZ = "America/Los_Angeles"; });
    afterEach(() => { if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz; });
    it("dates a save at 6 pm Pacific by that evening's date, not the next UTC day", () => {
      const grams = { proteinG: 140, fatG: 70, carbG: 252 };
      expect(targetModeRequest("grams", { kcalTrain: 2198, kcalRest: 1802, grams }, PCT, grams,
        new Date("2026-10-11T01:00:00.000Z")))
        .toEqual({ mode: "grams", effectiveFrom: "2026-10-10", kcalTrain: 2198, kcalRest: 1802, grams });
    });
  });
});
