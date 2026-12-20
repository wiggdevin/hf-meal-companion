/** Held-out ranking/calibration metrics, seeded PRNG/shuffle and stratified cluster bootstrap. */
import { sum } from "@/scripts/priors/artifact-io";
import { COHORTS, type Panel } from "@/scripts/priors/panel";

export type PerRespondent = { ndcg5: Float64Array; hit3: Float64Array; hit10: Float64Array; brier: Float64Array; ranked: Uint8Array };
export type CellMass = { predicted: Float64Array; weight: Float64Array; eaten: Float64Array };
export type Summary = { respondents: number; ranked: number; hit3: number; hit10: number; ndcg5: number; brier: number };
export type CalibrationBin = { lo: number; hi: number; mass: number; predicted: number; observed: number };
export const emptyPerRespondent = (n: number): PerRespondent => ({
  ndcg5: new Float64Array(n), hit3: new Float64Array(n), hit10: new Float64Array(n), brier: new Float64Array(n), ranked: new Uint8Array(n),
});
export const emptyCells = (F: number, slots = 1): CellMass => {
  const size = slots * COHORTS.length * F;
  return { predicted: new Float64Array(size), weight: new Float64Array(size), eaten: new Float64Array(size) };
};
const DISCOUNT = [1, 2, 3, 4, 5].map((rank) => 1 / Math.log2(rank + 1));
const combRatio = (N: number, m: number, k: number) =>
  Array.from({ length: k }, (_, j) => Math.max(0, N - m - j) / (N - j)).reduce((a, b) => a * b, 1);

export function scoreRespondents(panel: Panel, table: Float64Array | null, ranked: ReadonlySet<number>,
  include: (i: number) => boolean, out: PerRespondent, cells: CellMass | null, neutralP = 0, slot = 0): void {
  const F = panel.foods.length, base = slot * COHORTS.length * F, N = ranked.size;
  const p = (c: number, f: number) => (table && !Number.isNaN(table[c * F + f]) ? table[c * F + f] : neutralP);
  const rankings = table ? COHORTS.map((_, c) => Int32Array.from(
    Array.from({ length: F }, (_, f) => f).filter((f) => !Number.isNaN(table[c * F + f]))
      .sort((a, b) => table[c * F + b] - table[c * F + a] || a - b))) : null;
  const sumSq = COHORTS.map((_, c) => sum([...ranked].map((f) => p(c, f) ** 2)));
  for (let i = 0; i < panel.n; i += 1) {
    if (!include(i)) continue;
    const c = panel.child[i], eaten = [...panel.eaten[i]].filter((f) => ranked.has(f)), m = eaten.length;
    out.brier[i] = (sumSq[c] - 2 * sum(eaten.map((f) => p(c, f))) + m) / N;
    out.ranked[i] = m > 0 ? 1 : 0;
    if (cells && table) {
      for (const f of ranked) { cells.weight[base + c * F + f] += panel.weight[i]; cells.predicted[base + c * F + f] = p(c, f); }
      for (const f of eaten) cells.eaten[base + c * F + f] += panel.weight[i];
    }
    if (!m) continue;
    const ideal = sum(DISCOUNT.slice(0, Math.min(5, m)));
    if (!rankings) {
      out.hit3[i] = 1 - combRatio(N, m, 3); out.hit10[i] = 1 - combRatio(N, m, 10);
      out.ndcg5[i] = (m / N) * sum(DISCOUNT) / ideal; continue;
    }
    const set = new Set(eaten), top = rankings[c];
    let dcg = 0, hit3 = 0, hit10 = 0;
    for (let r = 0; r < Math.min(10, top.length); r += 1) {
      if (!set.has(top[r])) continue;
      if (r < 5) dcg += DISCOUNT[r];
      if (r < 3) hit3 = 1;
      hit10 = 1;
    }
    out.ndcg5[i] = dcg / ideal; out.hit3[i] = hit3; out.hit10[i] = hit10;
  }
}
export function summarize(panel: Panel, m: PerRespondent, include: (i: number) => boolean): Summary {
  let w = 0, wr = 0, hit3 = 0, hit10 = 0, ndcg = 0, brier = 0, respondents = 0, ranked = 0;
  for (let i = 0; i < panel.n; i += 1) {
    if (!include(i)) continue;
    const wt = panel.weight[i];
    respondents += 1; w += wt; brier += wt * m.brier[i];
    if (!m.ranked[i]) continue;
    ranked += 1; wr += wt; hit3 += wt * m.hit3[i]; hit10 += wt * m.hit10[i]; ndcg += wt * m.ndcg5[i];
  }
  return { respondents, ranked, hit3: hit3 / wr, hit10: hit10 / wr, ndcg5: ndcg / wr, brier: brier / w };
}
function bins(cells: CellMass, bucketOf: (at: number, running: number, total: number) => number): CalibrationBin[] {
  const order = Array.from({ length: cells.weight.length }, (_, at) => at).filter((at) => cells.weight[at] > 0)
    .sort((a, b) => cells.predicted[a] - cells.predicted[b] || a - b);
  const total = sum(order.map((at) => cells.weight[at])), groups: number[][] = Array.from({ length: 10 }, () => []);
  let running = 0;
  for (const at of order) { groups[Math.min(9, bucketOf(at, running, total))].push(at); running += cells.weight[at]; }
  return groups.filter((g) => g.length).map((g) => {
    const mass = sum(g.map((at) => cells.weight[at]));
    return { lo: cells.predicted[g[0]], hi: cells.predicted[g[g.length - 1]], mass: mass / total,
      predicted: sum(g.map((at) => cells.weight[at] * cells.predicted[at])) / mass,
      observed: sum(g.map((at) => cells.eaten[at])) / mass };
  });
}
export const decileBins = (c: CellMass): CalibrationBin[] => bins(c, (_at, run, total) => Math.floor((run / total) * 10));
export const widthBins = (c: CellMass): CalibrationBin[] => bins(c, (at) => Math.floor(c.predicted[at] * 10));
export const ece = (list: readonly CalibrationBin[]): number => sum(list.map((b) => b.mass * Math.abs(b.predicted - b.observed)));
export function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(list: T[], random: () => number): T[] {
  for (let i = list.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}
export function clusterBootstrap(panel: Panel, values: Float64Array, include: (i: number) => boolean,
  reps = 1000, seed = 18): { lo: number; hi: number; mean: number } {
  const K = panel.clusters.length, sumW = new Float64Array(K), sumWV = new Float64Array(K);
  const strata = new Map<number, Set<number>>();
  for (let i = 0; i < panel.n; i += 1) {
    if (!include(i)) continue;
    const k = panel.cluster[i];
    sumW[k] += panel.weight[i]; sumWV[k] += panel.weight[i] * values[i];
    strata.set(panel.stratum[i], (strata.get(panel.stratum[i]) ?? new Set()).add(k));
  }
  const groups = [...strata.entries()].sort((a, b) => a[0] - b[0]).map(([, ks]) => [...ks].sort((a, b) => a - b));
  const random = prng(seed), estimates = Array.from({ length: reps }, () => {
    let w = 0, wv = 0;
    for (const ks of groups) for (let j = 0; j < ks.length; j += 1) {
      const k = ks[Math.floor(random() * ks.length)];
      w += sumW[k]; wv += sumWV[k];
    }
    return wv / w;
  }).sort((a, b) => a - b);
  const all = groups.flat();
  return { lo: estimates[Math.floor(0.025 * reps)], hi: estimates[Math.ceil(0.975 * reps) - 1],
    mean: sum(all.map((k) => sumWV[k])) / sum(all.map((k) => sumW[k])) };
}
