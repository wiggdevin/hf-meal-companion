import { describe, expect, it } from "vitest";
import {
  brandMatchScore, combine, eatsStatusScore, ENERGY_MISMATCH_PENALTY, featuresFromRow,
  prepStateMatchScore, qualityClassScore, userPriorScore, WEIGHTS, type Features,
} from "./features";

const ZERO: Features = {
  lexical: 0, trigram: 0, brandMatch: 0, prepStateMatch: 0, userPrior: 0, qualityClass: 0, eatsStatus: 0,
};
const fill = (v: number) => Object.fromEntries(Object.keys(ZERO).map((k) => [k, v])) as Features;

describe("search features", () => {
  it.each<[string, () => void]>([
    ["WEIGHTS sum to 1", () => expect(Number(Object.values(WEIGHTS).reduce((a, b) => a + b, 0).toFixed(4))).toBe(1)],
    ["WEIGHTS match contracts §2", () => expect(WEIGHTS).toEqual({
      lexical: 0.35, trigram: 0.2, brandMatch: 0.15, prepStateMatch: 0.1, userPrior: 0.1, qualityClass: 0.05, eatsStatus: 0.05,
    })],
    ["combine maps 0->0 and 1->1", () => { expect(combine(ZERO)).toBe(0); expect(combine(fill(1))).toBeCloseTo(1, 10); }],
    ["combine weights each feature", () => {
      for (const [k, w] of Object.entries(WEIGHTS) as [keyof Features, number][]) expect(combine({ ...ZERO, [k]: 1 })).toBeCloseTo(w, 10);
    }],
    ["combine clamps to [0,1]", () => expect([combine(fill(9)), combine(fill(-9))]).toEqual([1, 0])],
    ["userPriorScore bounds", () => expect([userPriorScore(0), userPriorScore(20), userPriorScore(100)]).toEqual([0, 1, 1])],
    ["userPriorScore rises with count", () => {
      expect(userPriorScore(1)).toBeCloseTo(Math.log(2) / Math.log(21), 10);
      expect(userPriorScore(5) > userPriorScore(1) && userPriorScore(5) < 1).toBe(true);
    }],
    ["qualityClassScore maps classes", () =>
      expect((["analytical", "survey", "label", "crowd"] as const).map((c) => qualityClassScore(c, []))).toEqual([1, 0.75, 0.5, 0.25])],
    ["qualityClassScore mismatch penalty", () => {
      expect(ENERGY_MISMATCH_PENALTY).toBe(0.25);
      expect(qualityClassScore("survey", ["energy_mismatch"])).toBeCloseTo(0.5, 10);
      expect(qualityClassScore("crowd", ["energy_mismatch", "carb_basis_total"])).toBeCloseTo(0, 10);
      expect(qualityClassScore("crowd", ["energy_mismatch"])).toBeGreaterThanOrEqual(0);
    }],
    ["prepStateMatchScore", () => {
      for (const [a, b, exp] of [["roasted", "roasted", 1], ["raw", "fried", 0], [null, "fried", 0.5], ["raw", null, 0.5],
        [null, null, 0.5], ["roasted", "unknown", 0.5], ["unknown", "roasted", 0.5]] as const) {
        expect(prepStateMatchScore(a, b)).toBe(exp);
      }
    }],
    ["brandMatchScore null query", () => expect(brandMatchScore(null, "Kirkland", 0.9)).toBe(0)],
    ["brandMatchScore equality", () =>
      expect([brandMatchScore("kirkland", "  Kirkland ", 0.1), brandMatchScore("Café Muller", "cafe müller", 0)]).toEqual([1, 1])],
    ["brandMatchScore trigram threshold", () =>
      expect([brandMatchScore("kirkland", "Kirklands Best", 0.72), brandMatchScore("kirkland", "Kirklands Best", 0.6),
        brandMatchScore("kirkland", "Kirklands Best", 0.59), brandMatchScore("kirkland", null, 0),
        brandMatchScore("kirkland", "other", 4)]).toEqual([0.6, 0.6, 0, 0, 0.6])],
    ["eatsStatusScore", () => expect([eatsStatusScore("eats"), eatsStatusScore("avoid"), eatsStatusScore(null)]).toEqual([1, 0, 0.5])],
    ["featuresFromRow", () =>
      expect(featuresFromRow({ f_lexical: 0.4, f_trigram: 0.3, f_brand: 0, f_prep: 0.5, f_prior: 0.1, f_quality: 1, f_eats: 0.5 }))
        .toEqual({ lexical: 0.4, trigram: 0.3, brandMatch: 0, prepStateMatch: 0.5, userPrior: 0.1, qualityClass: 1, eatsStatus: 0.5 })],
  ])("%s", (_, check) => check());
});
