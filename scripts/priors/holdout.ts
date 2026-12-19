/** Nested 5-fold cluster and respondent holdouts for the W1b population prior (adults 18+). */
import {
  clusterBootstrap, decileBins, ece, emptyCells, emptyPerRespondent, prng, scoreRespondents, shuffle, summarize,
  widthBins, type CalibrationBin, type CellMass, type PerRespondent, type Summary,
} from "@/scripts/priors/metrics";
import { estimateRates, MIN_EFFECTIVE_N, predictionTable, type Panel, type Rates } from "@/scripts/priors/panel";

export const FOLDS = 5, MS = [0, 25, 50, 100, 200, 400, 800, 1600, 3200] as const;
export const RELEASE_LABELS = ["2017-2020", "2021-2023"] as const;
export const MODELS = ["neutral", "national_all_ages", "national_pooled", "national_release",
  "sexage_pooled", "sexage_release"] as const;
export type ModelName = (typeof MODELS)[number];
export type MFit = { m: number; byM: { m: number; ndcg5: number; brier: number }[] };
export type HoldoutRun = {
  perModel: Record<ModelName, PerRespondent>; cells: Record<ModelName, CellMass>; mByFold: number[]; rankedByFold: number[];
};
export type Scope = "all" | (typeof RELEASE_LABELS)[number];
export const SCOPES: readonly Scope[] = ["all", ...RELEASE_LABELS];
export type ModelReport = { model: ModelName; scope: Scope; summary: Summary };
export type Calibration = { brier: number; ece: number; eceDecile: number; deciles: CalibrationBin[] };
export type Lift = { gain: number; lo: number; hi: number; byRelease: Record<string, number>; signsAgree: boolean };

function deal(count: number, seed: number): Int32Array {
  const fold = new Int32Array(count);
  shuffle(Array.from({ length: count }, (_, i) => i), prng(seed)).forEach((item, pos) => { fold[item] = pos % FOLDS; });
  return fold;
}
export function foldsFor(panel: Panel, kind: "cluster" | "respondent"): Int32Array {
  if (kind === "respondent") return deal(panel.n, 1801);
  const byCluster = deal(panel.clusters.length, 1802);
  return Int32Array.from(panel.cluster, (k) => byCluster[k]);
}
export function rankedFrom(rates: Rates): Set<number> {
  const out = new Set<number>();
  for (let f = 0; f < rates.foods; f += 1) if (rates.rate[f] > 0 && rates.nEff[f] >= MIN_EFFECTIVE_N) out.add(f);
  return out;
}
const neutralOf = (table: Float64Array, ranked: ReadonlySet<number>) =>
  [...ranked].reduce((s, f) => s + (Number.isNaN(table[f]) ? 0 : table[f]), 0) / ranked.size;

export function innerFitM(panel: Panel, fold: Int32Array, folds: readonly number[]): MFit {
  const per = new Map(MS.map((v) => [v, emptyPerRespondent(panel.n)]));
  for (const j of folds) {
    const rates = estimateRates(panel, (i) => panel.adult[i] === 1 && folds.includes(fold[i]) && fold[i] !== j);
    const ranked = rankedFrom(rates), np = neutralOf(predictionTable(rates, null), ranked);
    const test = (i: number) => panel.adult[i] === 1 && fold[i] === j;
    for (const v of MS) scoreRespondents(panel, predictionTable(rates, v), ranked, test, per.get(v)!, null, np);
  }
  const scope = (i: number) => panel.adult[i] === 1 && folds.includes(fold[i]);
  const byM = MS.map((m) => { const s = summarize(panel, per.get(m)!, scope); return { m, ndcg5: s.ndcg5, brier: s.brier }; });
  return { m: byM.reduce((a, b) => (b.ndcg5 > a.ndcg5 + 1e-12 || (Math.abs(b.ndcg5 - a.ndcg5) <= 1e-12 && b.m > a.m) ? b : a)).m, byM };
}
export function runHoldout(panel: Panel, fold: Int32Array): HoldoutRun {
  const F = panel.foods.length, slots = FOLDS * RELEASE_LABELS.length;
  const perModel = Object.fromEntries(MODELS.map((n) => [n, emptyPerRespondent(panel.n)])) as Record<ModelName, PerRespondent>;
  const cells = Object.fromEntries(MODELS.map((n) => [n, emptyCells(F, slots)])) as Record<ModelName, CellMass>;
  const mByFold: number[] = [], rankedByFold: number[] = [];
  for (let k = 0; k < FOLDS; k += 1) {
    const m = innerFitM(panel, fold, Array.from({ length: FOLDS }, (_, j) => j).filter((j) => j !== k)).m;
    const train = (i: number) => panel.adult[i] === 1 && fold[i] !== k, test = (i: number) => panel.adult[i] === 1 && fold[i] === k;
    const pooled = estimateRates(panel, train), ranked = rankedFrom(pooled);
    const nat = predictionTable(pooled, null), np = neutralOf(nat, ranked), slot = k * RELEASE_LABELS.length;
    mByFold.push(m); rankedByFold.push(ranked.size);
    scoreRespondents(panel, null, ranked, test, perModel.neutral, null, np);
    const allAges = predictionTable(estimateRates(panel, (i) => fold[i] !== k), null);
    scoreRespondents(panel, allAges, ranked, test, perModel.national_all_ages, cells.national_all_ages, np, slot);
    scoreRespondents(panel, nat, ranked, test, perModel.national_pooled, cells.national_pooled, np, slot);
    scoreRespondents(panel, predictionTable(pooled, m), ranked, test, perModel.sexage_pooled, cells.sexage_pooled, np, slot);
    for (let rel = 0; rel < RELEASE_LABELS.length; rel += 1) {
      const own = estimateRates(panel, (i) => train(i) && panel.release[i] === rel);
      const tOwn = (i: number) => test(i) && panel.release[i] === rel;
      scoreRespondents(panel, predictionTable(own, null), ranked, tOwn, perModel.national_release, cells.national_release, np, slot + rel);
      scoreRespondents(panel, predictionTable(own, m), ranked, tOwn, perModel.sexage_release, cells.sexage_release, np, slot + rel);
    }
  }
  return { perModel, cells, mByFold, rankedByFold };
}
export function scopeFilter(panel: Panel, scope: Scope): (i: number) => boolean {
  if (scope === "all") return (i) => panel.adult[i] === 1;
  const rel = RELEASE_LABELS.indexOf(scope);
  return (i) => panel.adult[i] === 1 && panel.release[i] === rel;
}
export const summarizeRun = (p: Panel, r: HoldoutRun): ModelReport[] =>
  MODELS.flatMap((model) => SCOPES.map((scope) => ({ model, scope, summary: summarize(p, r.perModel[model], scopeFilter(p, scope)) })));
export function calibrationOf(panel: Panel, run: HoldoutRun, model: ModelName): Calibration {
  const deciles = decileBins(run.cells[model]);
  return { brier: summarize(panel, run.perModel[model], scopeFilter(panel, "all")).brier,
    ece: ece(widthBins(run.cells[model])), eceDecile: ece(deciles), deciles };
}
export function liftOf(panel: Panel, child: PerRespondent, parent: PerRespondent): Lift {
  const gain = Float64Array.from({ length: panel.n }, (_, i) => child.ndcg5[i] - parent.ndcg5[i]);
  const ranked = (i: number) => child.ranked[i] === 1, interval = clusterBootstrap(panel, gain, ranked);
  const byRelease = Object.fromEntries(RELEASE_LABELS.map((label, rel) => {
    let w = 0, wg = 0;
    for (let i = 0; i < panel.n; i += 1) {
      if (ranked(i) && panel.release[i] === rel) { w += panel.weight[i]; wg += panel.weight[i] * gain[i]; }
    }
    return [label, wg / w];
  }));
  const signs = Object.values(byRelease).map(Math.sign);
  return { gain: interval.mean, lo: interval.lo, hi: interval.hi, byRelease, signsAgree: signs.every((s) => s === signs[0]) };
}
