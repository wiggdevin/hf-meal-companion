import { describe, expect, it } from "vitest";
import { isNutrientCode, MACRO_CODES, NUTRIENT_CODES, NUTRIENT_UNITS, TRACKED_MICROS, type NutrientCode } from "./codes";
import { driReference, lifeStageCounts, percentDri, type DriRow, type LifeStage } from "./dri";
import { formatAmount } from "./format";
import { computeSnapshot, round4, snapshotsEqual, snapshotValue, type SnapshotMeta } from "./snapshot";
import { microCoverage, totalsFor, type NutrientTotal } from "./totals";

const IRON: DriRow = { code: "iron", value: 18, unit: "mg" };
const META: SnapshotMeta = { source: "fdc_sr_legacy", source_version: "2026-04", revision_id: 41 };
const T_META: SnapshotMeta = { source: "fdc_foundation", source_version: "2026-04", revision_id: 7 };
const total = (over: Partial<NutrientTotal>): NutrientTotal => ({
  code: "iron", amount: 9, unit: "mg", itemsWithValue: 2, itemsTotal: 2, coverage: 1, ...over,
});
const snap = (v: Partial<Record<NutrientCode, number | null>>, g: number, m: SnapshotMeta = META) =>
  computeSnapshot(v as Record<NutrientCode, number | null>, g, m);
const item = (v: Partial<Record<NutrientCode, number | null>>, g: number) => ({ snapshot: snap(v, g, T_META) });
describe("nutrients", () => {
  const base = snap({ protein: 23.1, iron: null }, 140);
  it.each([
    ["20 canonical codes in order", () => expect(NUTRIENT_CODES).toEqual([
      "energy_kcal", "energy_kcal_calc", "protein", "carbohydrate", "fat_total", "fiber_total", "sugars_total",
      "sodium", "potassium", "calcium", "iron", "magnesium", "zinc", "vitamin_c", "vitamin_d", "vitamin_b12",
      "folate_dfe", "vitamin_a_rae", "saturated_fat", "cholesterol"])],
    ["canonical units", () => NUTRIENT_CODES.forEach((c) => expect(["kcal", "g", "mg", "µg"]).toContain(NUTRIENT_UNITS[c]))],
    ["12 seeded micros", () => {
      expect(TRACKED_MICROS).toEqual(["fiber_total", "iron", "calcium", "potassium", "magnesium", "zinc",
        "vitamin_c", "vitamin_d", "vitamin_b12", "folate_dfe", "vitamin_a_rae", "sodium"]);
      expect(TRACKED_MICROS).toHaveLength(12);
    }],
    ["five macro codes", () => expect(MACRO_CODES).toEqual({
      kcal: "energy_kcal", protein: "protein", carbs: "carbohydrate", fat: "fat_total", fiber: "fiber_total" })],
    ["isNutrientCode narrows", () => expect([isNutrientCode("protein"), isNutrientCode("vitamin_k")]).toEqual([true, false])],
    ["percentDri rounds to 1 dp", () => expect([9, 9.9, 4].map((a) => percentDri(total({ amount: a }), IRON))).toEqual([50, 55, 22.2])],
    ["percentDri converts mass units", () => expect(percentDri(total({ code: "vitamin_d", amount: 0.0075, unit: "mg" }),
      { code: "vitamin_d", value: 15, unit: "µg" })).toBe(50)],
    ["percentDri null on missing/zero/bad unit", () => expect([percentDri(undefined, IRON), percentDri(total({}), undefined),
      percentDri(total({}), { ...IRON, value: 0 }), percentDri(total({ unit: "kcal" }), IRON)]).toEqual([null, null, null, null])],
    ["percentDri null when unmeasured", () => expect(percentDri(total({ itemsWithValue: 0, amount: 0 }), IRON)).toBeNull()],
    ["round4 half away from zero", () => expect([0.55355, 0.55354, 1.00005, 12].map(round4)).toEqual([0.5536, 0.5535, 1.0001, 12])],
    ["scales per-100 g to 4 dp", () => {
      const s = snap({ protein: 23.1, energy_kcal: 179 }, 140);
      expect(snapshotValue(s, "protein")).toEqual({ amount: 32.34, unit: "g", basis: "per_100g", ...META });
      expect(snapshotValue(s, "energy_kcal")?.amount).toBe(250.6);
    }],
    ["keeps null and zero distinct", () => {
      const s = snap({ iron: null, sugars_total: 0 }, 200);
      expect([snapshotValue(s, "iron")?.amount, snapshotValue(s, "sugars_total")?.amount]).toEqual([null, 0]);
    }],
    ["omits uncarried codes", () => {
      const s = snap({ protein: 10 }, 100);
      expect([snapshotValue(s, "zinc"), Object.keys(s)]).toEqual([undefined, ["protein"]]);
    }],
    ["keeps supplied unit or canonical fallback", () => {
      const s = snap({ vitamin_d: 1.2, calcium: 30 }, 50, { ...META, units: { vitamin_d: "IU" } });
      expect([snapshotValue(s, "vitamin_d")?.unit, snapshotValue(s, "calcium")?.unit]).toEqual(["IU", "mg"]);
    }],
    ["returns zero at zero grams", () => expect(snapshotValue(snap({ protein: 23.1 }, 0), "protein")?.amount).toBe(0)],
    ["rejects negative grams", () => expect(() => snap({ protein: 1 }, -1)).toThrow(/grams/)],
    ["decimal parity for input double", () =>
      expect(snapshotValue(snap({ fiber_total: 1.2 + 15 * 0.11 }, 212.5), "fiber_total")?.amount).toBe(6.0562)],
    ["true midpoint half away from zero", () =>
      expect([snap({ protein: 2.85 }, 212.5).protein.amount, round4(6.05625)]).toEqual([6.0563, 6.0563])],
    ["exact grams 37 and 212.5", () =>
      expect([snap({ energy_kcal: 159.5 }, 212.5).energy_kcal.amount, snap({ sodium: 195 }, 37).sodium.amount]).toEqual([338.9375, 72.15])],
    ["equal across revisions", () =>
      expect(snapshotsEqual(base, snap({ protein: 23.1, iron: null }, 140, { ...META, source_version: "2026-07", revision_id: 99 })))
        .toBe(true)],
    ["unequal when measurement differs", () =>
      expect(snapshotsEqual(base, snap({ protein: 23.1, iron: 1.2 }, 140))).toBe(false)],
    ["unequal on different code set", () => expect(snapshotsEqual(base, snap({ protein: 23.1 }, 140))).toBe(false)],
    ["respects epsilon", () => {
      const near = snap({ protein: 23.1001, iron: null }, 140);
      expect([snapshotsEqual(base, near, 0.02), snapshotsEqual(base, near, 0.0001)]).toEqual([true, false]);
    }],
    ["totalsFor sums measured amounts", () => expect(totalsFor([item({ protein: 23.1 }, 140), item({ protein: 7.5 }, 200)])
      .get("protein")).toEqual({ code: "protein", amount: 47.34, unit: "g", itemsWithValue: 2, itemsTotal: 2, coverage: 1 })],
    ["totalsFor skips null in sum", () => expect(totalsFor([item({ iron: 2.5 }, 100), item({ iron: null }, 100)])
      .get("iron")).toEqual({ code: "iron", amount: 2.5, unit: "mg", itemsWithValue: 1, itemsTotal: 2, coverage: 0.5 })],
    ["totalsFor denominator is all items", () => {
      const t = totalsFor([item({ zinc: 1.2 }, 100), item({ protein: 4 }, 100), item({ protein: 4 }, 100), item({ protein: 4 }, 100)]);
      expect(t.get("zinc")).toMatchObject({ itemsWithValue: 1, itemsTotal: 4, coverage: 0.25 });
    }],
    ["totalsFor counts measured zero", () => expect(totalsFor([item({ sugars_total: 0 }, 250)])
      .get("sugars_total")).toMatchObject({ amount: 0, itemsWithValue: 1, coverage: 1 })],
    ["totalsFor empty for no items", () => expect(totalsFor([]).size).toBe(0)],
    ["microCoverage 0% for empty list", () => expect(microCoverage(new Map(), [])).toEqual({ covered: 0, tracked: 0, pct: 0 })],
  ])("%s", (_n, fn) => fn());
  it.each([
    ["em dash for unmeasured", [["iron", null, "mg", "—"], ["energy_kcal", null, "kcal", "—"]]],
    ["measured zero", [["sugars_total", 0, "g", "0.0 g"], ["energy_kcal", 0, "kcal", "0 kcal"]]],
    ["kcal whole number", [["energy_kcal", 250.64, "kcal", "251 kcal"], ["energy_kcal_calc", 1999.4, "kcal", "1999 kcal"]]],
    ["macro tenth", [["protein", 32.34, "g", "32.3 g"], ["fiber_total", 18.05, "g", "18.1 g"]]],
    ["micro one decimal", [["sodium", 1240.25, "mg", "1240.3 mg"], ["vitamin_d", 1.2, "µg", "1.2 µg"]]],
    ["canonical unit fallback", [["calcium", 30, "", "30.0 mg"]]],
  ] as const)("formatAmount: %s", (_n, rows) => rows.forEach(([c, a, u, want]) => expect(formatAmount(c, a, u)).toBe(want)));
  it.each([
    ["only measured micro", [item({ iron: 2.5, calcium: null, protein: 10 }, 100)], undefined, { covered: 1, tracked: 12, pct: 8 }],
    ["7 of 12 as 58%", [item({ fiber_total: 4, iron: 1, calcium: 20, potassium: 100, magnesium: 12, zinc: 1, vitamin_c: 3 }, 100)],
      undefined, { covered: 7, tracked: 12, pct: 58 }],
    ["narrower code list", [item({ iron: 2.5 }, 100)], ["iron", "zinc"] as NutrientCode[], { covered: 1, tracked: 2, pct: 50 }],
  ])("microCoverage: %s", (_n, items, codes, want) => expect(microCoverage(totalsFor(items), codes)).toEqual(want));
});

describe("reference values follow the person", () => {
  const DAY = "2026-06-15", of = (sex: "female" | "male" | "unspecified" | null, age: number | null, stages: LifeStage[] = []) =>
    driReference({ sex, birthYear: age === null ? null : 2026 - age }, DAY, stages);
  const CODES = ["fiber_total", "iron", "calcium", "potassium", "magnesium", "zinc", "vitamin_c", "vitamin_d", "vitamin_b12", "folate_dfe", "vitamin_a_rae", "sodium"];
  const women = { fiber_total: 25, iron: 18, calcium: 1000, potassium: 2600, magnesium: 310, zinc: 8, vitamin_c: 75, vitamin_d: 15,
    vitamin_b12: 2.4, folate_dfe: 400, vitamin_a_rae: 700, sodium: 1500 };
  const men = { ...women, fiber_total: 38, iron: 8, potassium: 3400, magnesium: 400, zinc: 11, vitamin_c: 90, vitamin_a_rae: 900 };
  const pregnant = { ...women, fiber_total: 28, iron: 27, potassium: 2900, magnesium: 350, zinc: 11, vitamin_c: 85, vitamin_b12: 2.6, folate_dfe: 600, vitamin_a_rae: 770 };
  const nursing = { ...women, fiber_total: 29, iron: 9, potassium: 2800, zinc: 12, vitamin_c: 120, vitamin_b12: 2.8, folate_dfe: 500, vitamin_a_rae: 1300 };
  const older = { fiber_total: 21, iron: 8, calcium: 1200, magnesium: 320 };
  it.each([
    ["women 19", of("female", 19), women, "women aged 19 to 30"], ["women 30", of("female", 30), women, "women aged 19 to 30"],
    ["women 31", of("female", 31), { ...women, magnesium: 320 }, "women aged 31 to 50"],
    ["women 51", of("female", 51), { ...women, ...older }, "women aged 51 to 70"],
    ["women 71", of("female", 71), { ...women, ...older, vitamin_d: 20 }, "women aged over 70"],
    ["men 19", of("male", 19), men, "men aged 19 to 30"], ["men 50", of("male", 50), { ...men, magnesium: 420 }, "men aged 31 to 50"],
    ["men 70", of("male", 70), { ...men, magnesium: 420, fiber_total: 30 }, "men aged 51 to 70"],
    ["men 71", of("male", 71), { ...men, magnesium: 420, fiber_total: 30, calcium: 1200, vitamin_d: 20 }, "men aged over 70"],
    ["pregnancy 25", of("female", 25, ["pregnancy"]), pregnant, "pregnancy at ages 19 to 30"],
    ["pregnancy 35, no sex", of(null, 35, ["pregnancy"]), { ...pregnant, magnesium: 360 }, "pregnancy at ages 31 to 50"],
    ["breastfeeding 25", of("female", 25, ["breastfeeding"]), nursing, "breastfeeding at ages 19 to 30"],
    ["breastfeeding 35", of("female", 35, ["breastfeeding"]), { ...nursing, magnesium: 320 }, "breastfeeding at ages 31 to 50"],
    ["both, the higher", of("female", 25, ["pregnancy", "breastfeeding"]), { ...nursing, iron: 27, potassium: 2900, magnesium: 350, folate_dfe: 600 },
      "pregnancy or breastfeeding at ages 19 to 30, whichever is higher"],
    ["pregnancy recorded, over 50", of("female", 55, ["pregnancy"]), { ...women, ...older }, "women aged 51 to 70"],
    ["no sex, the higher", of("unspecified", 25), { ...men, iron: 18 }, "women or men aged 19 to 30, whichever is higher"],
  ])("%s", (_n, { rows, note }, want, who) => {
    expect([Object.fromEntries(rows!.map((r) => [r.code, r.value])), rows!.map((r) => r.code), note])
      .toEqual([want, CODES, `Reference values for ${who}.`]);
    for (const r of rows!) expect(r.unit).toBe(NUTRIENT_UNITS[r.code]);
  });
  it("compares nobody under 19 or without a birth year, and counts the age on the day shown", () => {
    expect([of("male", 18), of("female", null)]).toEqual([
      { rows: null, note: "The reference values here are for adults aged 19 and over." },
      { rows: null, note: "Add your birth year in Settings to compare with reference values." }]);
    const born = { sex: "male" as const, birthYear: 1976 };
    expect([driReference(born, "2026-12-31").note, driReference(born, "2027-01-01").note])
      .toEqual(["Reference values for men aged 31 to 50.", "Reference values for men aged 51 to 70."]);
  });
  it("asks about a life stage only where the table has one", () => {
    const asks = (sex: "female" | "male" | null, age: number | null) => lifeStageCounts({ sex, birthYear: age === null ? null : 2026 - age }, DAY);
    expect([asks("female", 19), asks("female", 50), asks(null, 30), asks("male", 30), asks("female", 18), asks("female", 51), asks("female", null)])
      .toEqual([true, true, true, false, false, false, false]);
  });
});
