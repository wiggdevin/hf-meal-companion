import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NutritionGallery from "@/app/design/NutritionGallery";
import DayNutrients from "@/components/DayNutrients";
import MacroRings from "@/components/MacroRings";
import { MacroFigure, MacroLine } from "@/components/nutrition/MacroText";
import { CompactPanel, FullPanel, panelSpoken } from "@/components/today/LiveWidgetPanels";
import {
  NUTRITION_UNCHECKED_COPY, PARTIAL_DAY_LINE, balanceBound, boundLabel, boundWords,
  commitNutritionUnchecked, eatenBound, proteinShortGrams, servingBound, withBound,
} from "@/lib/nutrition-display";
import { orbitNodes } from "@/lib/today/health-orbit";
import type { LoggedFood, Macros, ResolvedDay } from "@/lib/types";
import { visible } from "./_harness";

const [targets, consumed, over]: Macros[] = [
  { kcal: 2000, protein: 150, carbs: 200, fat: 70 },
  { kcal: 760, protein: 40, carbs: 80, fat: 30 }, { kcal: 2120, protein: 160, carbs: 80, fat: 30 },
];
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const pData = (c: Macros, partial: boolean) => ({ targets, consumed: c, partial });
const nodes = (partial: boolean, eaten = consumed) => orbitNodes({ targets, consumed: eaten, water: undefined, body: undefined, partial });
const nutrientDay = (partial: boolean, amount = 12): ResolvedDay => ({
  date: "2026-10-05", dayType: "rest", isFloorDay: false, targets: null, slots: [], waterCups: 0,
  consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  extras: [{ id: "e1", foodId: "recipe", name: "Stew", portionLabel: "serving", qty: 1, grams: 300,
    macros: { kcal: 300, protein: 20, carbs: 30, fat: 10 }, at: "2026-10-05T12:00:00.000Z",
    ...(partial ? { nutritionPartial: true } : {}),
    items: [{ id: "i1", seq: 1, food_ref_id: "r1", grams: 300, qty: 1, unit: "portion",
      snapshot: { fiber_total: { amount, unit: "g", basis: "per_100g", source: "catalog", source_version: "1", revision_id: 1 } } }],
  }] as unknown as LoggedFood[],
});

describe("honest Today wording and surfaces", () => {
  it("formats bounds, directions, protein shortfalls, commit flags, MacroFigure and MacroLine", () => {
    expect([boundWords("exact"), boundWords("at-least"), boundWords("at-most"), boundLabel("at-least"),
      withBound("420 kcal", "at-least"), withBound("420 kcal", "exact")])
      .toEqual(["", "at least", "at most", "At least", "at least 420 kcal", "420 kcal"]);
    expect([eatenBound(false), eatenBound(true), balanceBound(false, false), balanceBound(true, false),
      balanceBound(true, true), servingBound(true), servingBound(false)])
      .toEqual(["exact", "at-least", "exact", "at-most", "at-least", "exact", "at-least"]);
    expect([-12.4, 0, 5, null, undefined, -0.3, Number.NaN].map(proteinShortGrams))
      .toEqual([12, null, null, null, null, null, null]);
    const ok = { status: "ok", entry_id: "e", rev: 1, items: [], totals: {} } as never;
    expect([commitNutritionUnchecked({ ...(ok as object), nutrition_unchecked: true } as never),
      commitNutritionUnchecked(ok), commitNutritionUnchecked({ status: "queued" }), commitNutritionUnchecked(null),
      NUTRITION_UNCHECKED_COPY]).toEqual([true, false, false, false, "Saved. Nutrition not fully checked."]);
    expect(visible(html(<MacroFigure macro="kcal" value={420} bound="at-least" />))).toBe("at least 420 kcal");
    expect(html(<MacroFigure macro="kcal" value={null} bound="at-least" />)).not.toContain("at least");
    const line = visible(html(<MacroLine bound="at-most" values={{ kcal: 1240, protein: 40, carbs: null, fat: null }}
      only={["kcal", "protein"]} />));
    expect([line.startsWith("at most 1,240 kcal"), line.match(/at most/g)?.length]).toEqual([true, 1]);
  });

  it("labels live widget panels, orbit nodes, gallery, MacroRings and DayNutrients", () => {
    const whole = html(<CompactPanel panel="kcalLeft" data={pData(consumed, false)} />);
    expect([visible(html(<CompactPanel panel="kcalLeft" data={pData(consumed, true)} />)),
      panelSpoken("kcalLeft", pData(consumed, true)), visible(whole),
      visible(html(<CompactPanel panel="kcalLeft" data={pData(over, true)} />))])
      .toEqual([expect.stringContaining("at most 1,240 kcal left"), "at most 1,240 kcal left of 2,000",
        expect.stringContaining("1,240 kcal left"), expect.stringContaining("at least 120 kcal over")]);
    expect(whole).not.toMatch(/at most|at least/);
    const [spoken, full] = [panelSpoken("macros", pData(over, true)), visible(html(<FullPanel panel="macros" data={pData(over, true)} />))];
    expect(spoken).toContain("at least 10 grams protein over"); expect(spoken).toContain("at most 120 grams carbs left");
    expect(full).toMatch(/10g PRO at least over/); expect(full).toMatch(/120g CAR at most left/);

    const [cal, carbs, pro, fat] = nodes(true);
    expect([cal.label, cal.amount, cal.spoken]).toEqual(["At least", "760 kcal", "Calories eaten: at least 760 of 2,000 kcal"]);
    for (const n of [carbs, pro, fat]) expect([n.label, n.bound]).toEqual(["At least", true]);
    expect(carbs.spoken).toContain("at least 80 of 200 g");
    expect(nodes(false).slice(0, 4).map((n) => n.label)).toEqual(["Eaten", "Carbs", "Protein", "Fat"]);
    expect(nodes(false)[0].spoken).not.toContain("at least");
    const [calO, carbsO, proO] = nodes(true, over);
    expect([calO.label, calO.bound, proO.label, carbsO.label]).toEqual(["At least, over", true, "At least, over", "At least"]);
    expect(calO.spoken).toContain("at least 120 kcal over");
    expect([nodes(false, over)[0].label, Boolean(nodes(false, over)[0].bound)]).toEqual(["Eaten over", false]);

    const gallery = html(<NutritionGallery />);
    for (const s of ["Overview · partly measured day", "at least 60 kcal over", "at least 1,951 of 1,891 kcal eaten"]) {
      expect(gallery).toContain(s);
    }
    expect(visible(gallery)).toContain("at least kcal over");
    expect(visible(html(<MacroRings targets={targets} consumed={consumed} partial />))).toContain("Still to eat at most 1,240 kcal");
    expect(html(<MacroRings targets={targets} consumed={over} partial />)).toContain("Calories at least 120 kcal over");
    expect(html(<MacroRings targets={targets} consumed={consumed} />)).not.toMatch(/at most|at least/);

    const woman = { sex: "female" as const, birthYear: 2000 };
    const under = html(<DayNutrients day={nutrientDay(true, 12)} profile={woman} />);
    expect(under).not.toContain("Under your"); expect(under).toContain("At least 12.0 g counted");
    expect(html(<DayNutrients day={nutrientDay(true, 40)} profile={woman} />)).toContain("At or above the 25 g reference");
    expect(html(<DayNutrients day={nutrientDay(false, 12)} profile={woman} />)).toContain("Under the 25 g reference");
    expect(PARTIAL_DAY_LINE).toBe("Includes a partly measured recipe.");
    expect(under).toContain(PARTIAL_DAY_LINE);
    expect(html(<DayNutrients day={nutrientDay(false)} profile={woman} />)).not.toContain(PARTIAL_DAY_LINE);
  });
});
