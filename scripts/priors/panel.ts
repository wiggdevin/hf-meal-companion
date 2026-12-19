/** In-memory respondent panel, Taylor-linearised ratio variance, Kish n_eff and shrunk rates. */
import {
  ADULT_AGE, MIN_EFFECTIVE_N, PRIOR_AGE_BANDS, PRIOR_AGE_LOWS, PRIOR_COHORTS, PRIOR_SEXES,
} from "@/lib/foods/universe/prior";
import { add, mean } from "@/scripts/priors/artifact-io";
import type { Respondent, Sex } from "@/scripts/priors/nhanes";

export { MIN_EFFECTIVE_N } from "@/lib/foods/universe/prior";
export const GRAMS_THRESHOLD = 10, COHORTS = PRIOR_COHORTS, JEFFREYS = 0.5;
export function childCohort(sex: Sex, age: number): number {
  if (age < ADULT_AGE) return 0;
  const band = PRIOR_AGE_LOWS.reduce<number>((found, low, i) => (age >= low ? i : found), 0);
  return 1 + PRIOR_SEXES.indexOf(sex) * PRIOR_AGE_BANDS.length + band;
}
export type Panel = {
  n: number; foods: readonly string[]; release: Uint8Array; cluster: Int32Array; stratum: Int32Array;
  child: Int32Array; adult: Uint8Array; weight: Float64Array; auditGroup: Int32Array;
  eaten: Int32Array[]; clusters: readonly string[]; strata: readonly string[];
};
export type Expand = (release: number, code: string) => { shares: Map<string, number>; unmapped: number };
export type Rates = { rate: Float64Array; nEff: Float64Array; count: Int32Array; foods: number };

export function stratumClusters(stratumOf: Int32Array): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let k = 0; k < stratumOf.length; k += 1) if (stratumOf[k] >= 0) out.set(stratumOf[k], [...(out.get(stratumOf[k]) ?? []), k]);
  return out;
}
export function taylorVariance(byStratum: ReadonlyMap<number, number[]>, r: number, denom: number,
  yOf: (k: number) => number, xOf: (k: number) => number): number {
  let variance = 0;
  for (const ks of byStratum.values()) {
    if (ks.length < 2) continue;
    const z = ks.map((k) => (yOf(k) - r * xOf(k)) / denom), avg = mean(z);
    variance += (ks.length / (ks.length - 1)) * z.reduce((s, v) => s + (v - avg) ** 2, 0);
  }
  return variance;
}
export function kishN(weights: Iterable<number>): number {
  let s = 0, s2 = 0;
  for (const w of weights) { s += w; s2 += w * w; }
  return s2 > 0 ? (s * s) / s2 : 0;
}
export function buildPanel(respondents: readonly Respondent[], clusters: readonly string[], foods: readonly string[],
  expand: Expand): Panel {
  const foodIndex = new Map(foods.map((k, i) => [k, i])), strata = [...new Set(respondents.map((r) => r.stratum))].sort();
  const stratumIndex = new Map(strata.map((k, i) => [k, i])), n = respondents.length;
  const panel: Panel = { n, foods, clusters, strata, release: new Uint8Array(n), cluster: new Int32Array(n),
    stratum: new Int32Array(n), child: new Int32Array(n), adult: new Uint8Array(n), weight: new Float64Array(n),
    auditGroup: new Int32Array(n), eaten: [] };
  respondents.forEach((item, i) => {
    panel.release[i] = item.release; panel.cluster[i] = item.cluster; panel.stratum[i] = stratumIndex.get(item.stratum)!;
    panel.child[i] = childCohort(item.sex, item.age); panel.adult[i] = item.age >= ADULT_AGE ? 1 : 0;
    panel.weight[i] = item.weight; panel.auditGroup[i] = item.auditGroup;
    const grams = new Map<number, number>();
    for (const [code, amt] of item.foods) for (const [k, sh] of expand(item.release, code).shares) {
      const at = foodIndex.get(k);
      if (at !== undefined) add(grams, at, amt * sh);
    }
    panel.eaten.push(Int32Array.from([...grams].filter(([, g]) => g >= GRAMS_THRESHOLD).map(([at]) => at).sort((a, b) => a - b)));
  });
  return panel;
}
export function estimateRates(panel: Panel, include: (i: number) => boolean): Rates {
  const F = panel.foods.length, C = COHORTS.length, K = panel.clusters.length;
  const W = new Float64Array(C), W2 = new Float64Array(C), count = new Int32Array(C);
  const Wk = new Float64Array(C * K), WY = new Float64Array(C * F), WYk = new Float64Array(C * F * K);
  const stratumOf = new Int32Array(K).fill(-1);
  for (let i = 0; i < panel.n; i += 1) {
    if (!include(i)) continue;
    const w = panel.weight[i], k = panel.cluster[i];
    stratumOf[k] = panel.stratum[i];
    for (const c of panel.child[i] ? [0, panel.child[i]] : [0]) {
      W[c] += w; W2[c] += w * w; count[c] += 1; Wk[c * K + k] += w;
      for (const f of panel.eaten[i]) { WY[c * F + f] += w; WYk[(c * F + f) * K + k] += w; }
    }
  }
  const byStratum = stratumClusters(stratumOf), rate = new Float64Array(C * F), nEff = new Float64Array(C * F);
  for (let c = 0; c < C; c += 1) {
    const kish = W[c] > 0 ? (W[c] * W[c]) / W2[c] : 0;
    for (let f = 0; f < F; f += 1) {
      const r = W[c] > 0 ? WY[c * F + f] / W[c] : 0;
      const v = taylorVariance(byStratum, r, W[c], (k) => WYk[(c * F + f) * K + k], (k) => Wk[c * K + k]);
      rate[c * F + f] = r; nEff[c * F + f] = v > 0 ? Math.min(count[c], (r * (1 - r)) / v) : kish;
    }
  }
  return { rate, nEff, count, foods: F };
}
export function predictionTable(rates: Rates, m: number | null): Float64Array {
  const F = rates.foods, C = COHORTS.length, table = new Float64Array(C * F);
  for (let f = 0; f < F; f += 1) {
    const n0 = rates.nEff[f];
    const national = n0 >= MIN_EFFECTIVE_N ? (n0 * rates.rate[f] + JEFFREYS) / (n0 + 2 * JEFFREYS) : NaN;
    table[f] = national;
    for (let c = 1; c < C; c += 1) {
      const nc = rates.nEff[c * F + f];
      table[c * F + f] = m === null || Number.isNaN(national) || nc < MIN_EFFECTIVE_N ? national
        : (nc * rates.rate[c * F + f] + m * national) / (nc + m);
    }
  }
  return table;
}
