import { describe, expect, it } from "vitest";
import type { FoodSearchHit } from "@/lib/server/catalog";
import {
  calibrate, CALIBRATION_FALLBACK as FB, gateDecision, relevanceMetrics as rm, resolveLabels,
  TOP1_GATE, TOP3_GATE, type LabelledQuery,
} from "./eval";
import { AUTO_RESOLVE as AR, shouldAutoResolve as sar } from "./thresholds";

const h = (id: number, score: number): FoodSearchHit => ({
  catalogFoodId: id, revisionId: id * 10, description: `food ${id}`, brand: null, source: "fdc_sr_legacy",
  qualityClass: "analytical", qualityFlags: [], prepState: null, score, prefStatus: null, policyCategories: [],
  policy: { verdict: "unverified" }, kcalPer100g: null, per100g: null,
  portions: [{ id: null, label: "100 g", grams: 100, kcal: null }], defaultPortion: null,
});
const l = (q: string, sourceId: string): LabelledQuery => ({ q, source: "fdc_sr_legacy", sourceId });

describe("eval and thresholds", () => {
  const { minScore: ms, minMargin: mm } = AR.generic;
  it.each<[string, () => void]>([
    ["R1 gates 0.82 / 0.95", () => expect([TOP1_GATE, TOP3_GATE]).toEqual([0.82, 0.95])],
    ["passes at 0.836 / 1.0", () => expect(gateDecision({ top1: 0.836, top3: 1 })).toEqual({ pass: true, reasons: [] })],
    ["resolveLabels swaps FDC id and blanks unknown", () =>
      expect(resolveLabels([l("chicken", "171077"), l("beef", "999999"), l("rice", "")],
        new Map([["fdc_sr_legacy:171077", 7]])).map((x) => x.sourceId)).toEqual(["7", "", ""])],
    ["relevanceMetrics counts over resolved labels only", () => {
      const m = rm([l("a", "1"), l("b", "2"), l("c", "3"), l("d", "")],
        [[h(1, 0.9), h(9, 0.2)], [h(9, 0.9), h(2, 0.5)], [h(8, 0.9), h(7, 0.5), h(6, 0.4), h(3, 0.1)], [h(4, 0.9)]]);
      expect([m.n, m.misses.map((x) => x.q)]).toEqual([3, ["c"]]);
      expect(m.top1).toBeCloseTo(1 / 3, 10);
      expect(m.top3).toBeCloseTo(2 / 3, 10);
    }],
    ["relevanceMetrics refuses mismatched length", () => expect(() => rm([l("a", "1")], [])).toThrow(/one run per labelled query/)],
    ["calibrate picks smallest pair meeting precision", () => {
      const runs = [[h(1, 0.7), h(9, 0.4)], [h(2, 0.62), h(9, 0.6)], [h(9, 0.68), h(3, 0.3)]];
      const { minScore: s, minMargin: mg } = calibrate([l("a", "1"), l("b", "2"), l("c", "3")], runs).generic;
      const top = runs.filter((r) => r[0].score >= s && r[0].score - r[1].score >= mg);
      expect([s + mg < 1, top.length > 0, top.every((r) => r[0].catalogFoodId !== 9)]).toEqual([true, true, true]);
    }],
    ["calibrate falls back when none eligible", () =>
      expect(calibrate([l("a", "1"), l("b", "2")], [[h(9, 0.9), h(1, 0.1)], [h(8, 0.9), h(2, 0.1)]]).generic).toEqual(FB)],
    ["calibrate separates branded and generic", () => {
      const out = calibrate([l("Kirkland Signature oil", "1"), l("olive oil", "2")],
        [[h(1, 0.99), h(9, 0.1)], [h(9, 0.99), h(2, 0.1)]]);
      expect(out.branded).not.toEqual(FB);
      expect(out.generic).toEqual(FB);
    }],
    ["thresholds stay inside [0,1]", () => expect(["branded", "generic"].every((k) => {
      const { minScore: s, minMargin: mg } = AR[k as "branded" | "generic"];
      return s > 0 && s <= 1 && mg >= 0 && mg <= 1;
    })).toBe(true)],
  ])("%s", (_, check) => check());
  it.each<[string, number, number, number, RegExp]>([
    ["top-1 alone", 0.819, 1, 1, /top-1 81\.9 % below the gate/],
    ["top-3 alone", 0.836, 0.949, 1, /top-3 94\.9 % below the gate/],
    ["both gates", 0.819, 0.949, 2, /top-1 81\.9 %.*top-3 94\.9 %/],
  ])("fails on %s", (_, top1, top3, count, re) => {
    const d = gateDecision({ top1, top3 });
    expect([d.pass, d.reasons.length]).toEqual([false, count]);
    expect(d.reasons.join(" | ")).toMatch(re);
  });
  it.each<[string, { score: number }[], "generic" | "branded", boolean]>([
    ["single hit", [{ score: 0.99 }], "generic", false], ["empty result", [], "generic", false],
    ["low score", [{ score: ms - 0.01 }, { score: 0 }], "generic", false],
    ["low margin", [{ score: ms }, { score: ms - (mm - 0.01) }], "generic", false],
    ["both clear", [{ score: ms }, { score: ms - mm }], "generic", true],
    ["branded threshold", [{ score: 1 }, { score: 1 - AR.branded.minMargin }], "branded", true],
  ])("shouldAutoResolve: %s", (_, rows, cls, exp) => expect(sar(rows, cls)).toBe(exp));
});
