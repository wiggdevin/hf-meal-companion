import { describe, expect, it } from "vitest";
import { buildPortions, kcalForPortion } from "./portions";
const p = (id: string | null, label: string, grams: number, kcal: number | null) => ({ id, label, grams, kcal });
const [cup, oz3] = [{ id: "1", label: "1 cup", grams: 240, isDefault: false }, { id: "2", label: "3 oz", grams: 85, isDefault: false }];
const std = [p("1", "1 cup", 240, 396), p("2", "3 oz", 85, 140), p(null, "100 g", 100, 165)];
describe("portions", () => {
  it.each<[string, [number, number | null], [number, number | null], [number | null, number | null]]>([
    ["rounds", [85, 165], [14, 884], [140, 124]],
    ["null kcalPer100g", [100, null], [0, null], [null, null]],
    ["zero grams", [0, 165], [0, 165], [0, 0]],
  ])("kcalForPortion %s", (_n, a, b, exp) => expect([kcalForPortion(...a), kcalForPortion(...b)]).toEqual(exp));
  it.each([
    ["empty appends 100g tail", [], 165, [p(null, "100 g", 100, 165)], null],
    ["picks isDefault", [cup, { ...oz3, isDefault: true }], 165, std, p("2", "3 oz", 85, 140)],
    ["falls back to first", [cup, oz3], 165, std, p("1", "1 cup", 240, 396)],
    ["keeps caller order", [oz3, cup], 100,
      [p("2", "3 oz", 85, 85), p("1", "1 cup", 240, 240), p(null, "100 g", 100, 100)], p("2", "3 oz", 85, 85)],
    ["carries null kcal", [{ id: "1", label: "1 tbsp", grams: 14, isDefault: true }], null,
      [p("1", "1 tbsp", 14, null), p(null, "100 g", 100, null)], p("1", "1 tbsp", 14, null)],
    ["gram-only food", [{ id: "9", label: "1 whole", grams: 50, isDefault: true }], 200,
      [p("9", "1 whole", 50, 100), p(null, "100 g", 100, 200)], p("9", "1 whole", 50, 100)],
  ])("buildPortions %s", (_n, real, k, portions, defaultPortion) =>
    expect(buildPortions(real, k)).toEqual({ portions, defaultPortion }));
});
