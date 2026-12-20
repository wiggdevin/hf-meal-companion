import { describe, expect, it } from "vitest";
import { comp, m } from "@/tests/helpers/coloc/lib/_domain-helpers";
import { adjustCalories, macroKcal, roundToServing, scaleComponents, scaleProteinComponents, type DayCategory } from "./scaling";
import type { Macros } from "./types";

const [tr, rs] = [m(2200, 135, 200, 95), m(1750, 135, 110, 85)];
const [chicken, salt] = [comp("Chicken breast", 6, "oz", "protein", m(280, 45, 0, 6)), comp("Salt", 1, "tsp", "free", m(0, 0, 0, 0))];
const rice = comp("White rice, cooked", 1, "cup", "carb", m(205, 4, 45, 0));
const mayo = comp("Avocado mayo", 2, "tbsp", "fat", m(180, 0, 0, 20));
const ramp = [comp("Chicken breast", 6, "oz", "protein", m(280, 54, 0, 6)),
  comp("White rice", 1, "cup", "carb", m(205, 0, 45, 0)), comp("Olive oil", 1, "tbsp", "fat", m(119, 0, 0, 14))];
const [sc, sp, rts] = [scaleComponents, scaleProteinComponents, roundToServing];

describe("adjustCalories", () => {
  it.each([2400, 2000])("keeps protein fixed at %i kcal", (k) =>
    expect(adjustCalories(tr, k, "training").macros.protein).toBe(135));
  it("never reduces protein across a wide sweep", () =>
    [-5000, -1000, 0, 1, 500, 1000, 1950, 2200, 2500, 5000, 10000].forEach((k) =>
      expect([adjustCalories(tr, k, "training").macros.protein, adjustCalories(rs, k, "rest").macros.protein]).toEqual([135, 135])));
  it.each<[string, Macros, number, DayCategory, number, number, boolean, boolean]>([
    ["+100 kcal is carbs-only", tr, 2300, "training", 225, 95, false, false],
    ["+300 kcal hits 75g carb cap", tr, 2500, "training", 275, 95, false, false],
    ["+400 kcal spills overflow into fat", tr, 2600, "training", 275, 106, false, false],
    ["training floors clamp with message", tr, 400, "training", 100, 50, true, true],
    ["rest floors clamp", rs, 300, "rest", 80, 50, true, false],
    ["reduction inside carb floor", tr, 1900, "training", 125, 95, false, false],
    ["reduction exhausting carbs into fat", tr, 1700, "training", 100, 84, false, false],
  ])("%s", (_l, base, target, dt, carbs, fat, clamped, msg) => {
    const res = adjustCalories(base, target, dt);
    expect([res.macros.protein, res.macros.carbs, res.macros.fat, res.clamped]).toEqual([135, carbs, fat, clamped]);
    if (msg) expect(res.message).toBeTruthy();
  });
  it("no change requested is a no-op", () => expect(adjustCalories(tr, 2200, "training")).toEqual({ macros: tr, clamped: false }));
});

describe("macroKcal, scaleComponents, scaleProteinComponents, roundToServing", () => {
  it.each<[string, () => void]>([
    ["macroKcal uses 4/4/9 Atwater factors", () => expect(macroKcal({ protein: 10, carbs: 10, fat: 10 })).toBe(170)],
    ["leaves protein byte-identical", () =>
      expect(sc([chicken], 1.5)[0]).toMatchObject({ qty: 6, unit: "oz", macros: chicken.macros })],
    ["leaves free components untouched", () => expect(sc([salt], 2)[0]).toMatchObject({ qty: 1, macros: salt.macros })],
    ["never mutates inputs", () => {
      const input = [chicken, rice];
      const before = structuredClone(input);
      sc(input, 1.5);
      expect(input).toEqual(before);
    }],
    ["rounds carb cups to nearest 1/4", () => expect(sc([rice], 1.5)[0]).toMatchObject({ qty: 1.5, macros: { carbs: 68 } })],
    ["rounds fat tbsp to nearest half", () => expect(sc([mayo], 1.3)[0].qty).toBe(2.5)],
    ["rounds pouch/whole/can with min 1", () => {
      const pouch = comp("Fruit pouch", 2, "pouch", "carb", m(160, 2, 36, 0));
      expect([sc([pouch], 0.1)[0].qty, sc([pouch], 1.6)[0].qty]).toEqual([1, 3]);
    }],
    ["never lets small oz vanish (audit N1)", () => {
      const oil = comp("Olive oil", 0.4, "oz", "fat", m(108, 0, 0, 12));
      expect(sc([oil], 0.5)[0]).toMatchObject({ qty: 0.4, macros: oil.macros });
      const [f] = sc([{ ...oil, qty: 0.6 }], 0.5);
      expect([f.qty, f.macros.fat > 0, f.macros.fat <= oil.macros.fat]).toEqual([0.5, true, true]);
    }],
    ["never shrinks on scale-up and keeps zero at zero", () => {
      const w = comp("Rice", 1, "whole", "carb", m(200, 4, 44, 0));
      expect([sc([w], 1.4)[0].qty, sc([w], 1.6)[0].qty]).toEqual([1, 2]);
      expect(sc([{ ...w, qty: 0, macros: m(10, 0, 2, 0) }], 2)[0]).toMatchObject({ qty: 0, macros: { kcal: 0 } });
    }],
    ["moves only carb/fat in a mixed meal", () => {
      const o = sc([chicken, rice, mayo, salt], 1.5);
      expect([o[0].qty, o[3].qty, o[1].qty > rice.qty, o[2].qty > mayo.qty]).toEqual([6, 1, true, true]);
    }],
    ["scales protein down for earlier ramp week", () => {
      const [o] = sp(ramp, 115 / 135);
      expect([o.qty < 6, o.macros.protein < 54]).toEqual([true, true]);
    }],
    ["leaves carb and fat untouched on ramp", () => expect(sp(ramp, 115 / 135).slice(1)).toEqual(ramp.slice(1))],
    ["ramp ratio 1 is a no-op", () => expect(sp(ramp, 1)[0]).toMatchObject({ qty: 6, macros: { protein: 54 } })],
    ["scaleComponents refuses to touch protein", () => expect(sc(ramp, 1.5)[0]).toMatchObject({ qty: 6, macros: { protein: 54 } })],
    ["floors positive demand at smallest unit step", () =>
      ([[0.2, "oz", 0.5], [0.1, "cup", 0.25], [0.2, "tbsp", 0.5], [0.01, "tsp", 0.5],
        [0.3, "whole", 1], [0.4, "g", 1], [0.4, "ml", 1]] as const)
        .forEach(([q, u, exp]) => expect(rts(q, u)).toBe(exp))],
    ["keeps zero, negative, and NaN at zero", () =>
      (["oz", "cup", "tbsp", "tsp", "whole", "pouch", "can", "g", "ml"] as const)
        .forEach((u) => [0, -1, Number.NaN].forEach((b) => expect(rts(b, u)).toBe(0)))],
    ["rounds ordinary amounts", () =>
      expect([rts(2.6, "tbsp"), rts(1.4, "cup"), rts(3.2, "can"), rts(140.4, "g")]).toEqual([2.5, 1.5, 3, 140])],
  ])("%s", (_l, run) => run());
});
