import { describe, expect, it } from "vitest";
import { artifactText, canonical, roundRate, sha256 } from "@/scripts/priors/artifact-io";
import { createExpander, createMatcher, familyParts } from "@/scripts/priors/crosswalk";
import { decileBins, ece, emptyCells, emptyPerRespondent, scoreRespondents, widthBins } from "@/scripts/priors/metrics";
import { COHORTS, estimateRates, predictionTable, type Panel } from "@/scripts/priors/panel";
import { ibmToNumber } from "@/scripts/priors/xpt";

function syntheticPanel(n: number): Panel {
  const cluster = Int32Array.from({ length: n }, (_, i) => i % 4);
  return { n, foods: ["a", "b"], clusters: ["s1:1", "s1:2", "s2:1", "s2:2"], strata: ["s1", "s2"], release: new Uint8Array(n),
    cluster, stratum: Int32Array.from(cluster, (k) => (k < 2 ? 0 : 1)),
    child: Int32Array.from({ length: n }, (_, i) => 1 + (i % 12)), adult: new Uint8Array(n).fill(1),
    weight: Float64Array.from({ length: n }, (_, i) => 1 + (i % 5)), auditGroup: new Int32Array(n),
    eaten: Array.from({ length: n }, (_, i) => Int32Array.from(i % 3 === 0 ? [0] : [])) };
}
describe("priors pure pipeline", () => {
  it("decodes IBM floats, matches SR/family, rejects water/processed, and expands sub-recipes", () => {
    for (const [b, exp] of [[[0x41, 0x10, 0, 0, 0, 0, 0, 0], 1], [[0xc2, 0x76, 0xa0, 0, 0, 0, 0, 0], -118.625],
      [[0x2e, 0, 0, 0, 0, 0, 0, 0], null], [[0, 0, 0, 0, 0, 0, 0, 0], 0]] as const) {
      expect(ibmToNumber(Buffer.from(b), 0, 8)).toBe(exp);
    }
    const match = createMatcher([
      { key: "chicken-breast-roasted", ndb: "5064", sr: "Chicken, broilers or fryers, breast, meat only, cooked, roasted", order: 0 },
      { key: "egg-scrambled", ndb: "1132", sr: "Egg, whole, cooked, scrambled", order: 1 },
      { key: "egg-hard-boiled", ndb: "1129", sr: "Egg, whole, cooked, hard-boiled", order: 2 },
      { key: "almond-milk", ndb: "14016", sr: "Beverages, almond milk, unsweetened, shelf stable", order: 3 }]);
    expect(match({ code: "5064", description: "anything" })?.how).toBe("exact");
    expect(match({ code: "5062", description: "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw" })?.keys)
      .toEqual(["chicken-breast-roasted"]);
    expect(match({ code: "1123", description: "Egg, whole, raw, fresh" })?.keys).toEqual(["egg-scrambled", "egg-hard-boiled"]);
    expect(match({ code: "14411", description: "Beverages, water, tap, drinking" })).toBeNull();
    expect(match({ code: "5999", description: "Chicken, broilers or fryers, breast, smoked" })).toBeNull();
    expect(familyParts("Beans, pinto, mature seeds, cooked, boiled, without salt")).toEqual(["bean", "pinto", "mature seed"]);
    const rel = { label: "t", ingredients: new Map([
      ["11111111", [{ code: "5064", description: "chicken", grams: 60 }, { code: "22222222", description: "sub", grams: 40 }]],
      ["22222222", [{ code: "1132", description: "egg", grams: 10 }, { code: "14411", description: "Beverages, water, tap", grams: 10 }]],
    ]) };
    const { expand } = createExpander([rel], match), out = expand("11111111");
    expect([out.shares.get("chicken-breast-roasted"), out.shares.get("egg-scrambled"), out.unmapped, out.drink])
      .toEqual([expect.closeTo(0.6), expect.closeTo(0.2), expect.closeTo(0.2), expect.closeTo(0.2)]);
    expect(expand("99999999").unmapped).toBe(1);
  });
  it("computes weighted rates, shrinkage, n_eff floor, canonical hash, and fold-matched calibration", () => {
    const panel = syntheticPanel(960), rates = estimateRates(panel, () => true);
    let w = 0, wy = 0;
    for (let i = 0; i < panel.n; i += 1) { w += panel.weight[i]; if (i % 3 === 0) wy += panel.weight[i]; }
    expect([rates.rate[0], rates.nEff[0] > 0 && rates.nEff[0] <= panel.n, rates.rate[1]]).toEqual([expect.closeTo(wy / w, 12), true, 0]);
    const table = predictionTable(rates, 200), F = 2, nat = table[0], c = 3, nc = rates.nEff[c * F];
    expect(nat).toBeCloseTo((rates.nEff[0] * rates.rate[0] + 0.5) / (rates.nEff[0] + 1), 12);
    expect(table[c * F]).toBeCloseTo(nc >= 30 ? (nc * rates.rate[c * F] + 200 * nat) / (nc + 200) : nat, 12);
    const small = estimateRates(syntheticPanel(64), () => true), st = predictionTable(small, 200);
    for (let child = 1; child <= 12; child += 1) if (small.nEff[child * F] < 30) expect(st[child * F]).toBe(st[0]);
    const a = [{ cohort: "national", food_key: "banana", rate: roundRate(0.1687512), n_eff: 3473 }];
    const b = [{ n_eff: 3473, rate: 0.168751, food_key: "banana", cohort: "national" }];
    expect([sha256(canonical(a)), JSON.parse(artifactText(a))]).toEqual([sha256(canonical(b)), a]);
    expect(sha256(canonical(a))).not.toBe(sha256(canonical([{ ...b[0], n_eff: 3474 }])));
    const cells = emptyCells(F, 2), out = emptyPerRespondent(panel.n), ranked = new Set([0]);
    scoreRespondents(panel, new Float64Array(COHORTS.length * F).fill(1 / 3), ranked, (i) => i % 2 === 0, out, cells, 0, 0);
    scoreRespondents(panel, new Float64Array(COHORTS.length * F).fill(0.9), ranked, (i) => i % 2 === 1, out, cells, 0, 1);
    const used = [...cells.predicted.keys()].filter((at) => cells.weight[at] > 0);
    expect(new Set(used.map((at) => cells.predicted[at]))).toEqual(new Set([1 / 3, 0.9]));
    expect([decileBins(cells).reduce((s, bin) => s + bin.mass, 0), ece(widthBins(cells)) > 0.2]).toEqual([expect.closeTo(1, 12), true]);
  });
});
