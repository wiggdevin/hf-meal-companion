/** NHANES-derived half of the W1b build; invoked only while the NCHS gate is open. */
import { MIN_EFFECTIVE_N, PRIOR_COHORTS, type PriorRow } from "@/lib/foods/universe/prior";
import type { PriorsManifest } from "@/lib/foods/universe/artifact-schema";
import { mean, roundRate, roundTo, sum } from "@/scripts/priors/artifact-io";
import type { createExpander, createMatcher } from "@/scripts/priors/crosswalk";
import { fairnessAudit } from "@/scripts/priors/fairness";
import {
  calibrationOf, foldsFor, FOLDS, innerFitM, liftOf, MS, rankedFrom, runHoldout, summarizeRun,
} from "@/scripts/priors/holdout";
import { emptyPerRespondent, scoreRespondents, summarize } from "@/scripts/priors/metrics";
import { loadDay } from "@/scripts/priors/nhanes";
import { buildPanel, estimateRates, GRAMS_THRESHOLD, JEFFREYS, predictionTable, type Panel, type Rates } from "@/scripts/priors/panel";
import { mappingAudit, type BuildReport } from "@/scripts/priors/report";

export const POPULATION = "U.S. adults 18 and over" as const;
export type NhanesBuild = {
  rows: PriorRow[]; summary: NonNullable<PriorsManifest["nhanes"]>;
  report: Omit<BuildReport, "manifest" | "sizes" | "budget" | "graph" | "representative">;
};
const adult = (p: Panel) => (i: number) => p.adult[i] === 1;
const r6 = (v: number) => roundTo(v, 6);
function finalRows(panel: Panel, rates: Rates, m: number, sexAge: boolean, ranked: ReadonlySet<number>): PriorRow[] {
  const table = predictionTable(rates, sexAge ? m : null), F = panel.foods.length, rows: PriorRow[] = [];
  PRIOR_COHORTS.forEach((cohort, c) => {
    if (c > 0 && !sexAge) return;
    for (let f = 0; f < F; f += 1) {
      const nEff = rates.nEff[c * F + f];
      if (ranked.has(f) && nEff >= MIN_EFFECTIVE_N) {
        rows.push({ cohort, food_key: panel.foods[f], rate: roundRate(table[c * F + f]), n_eff: Math.floor(nEff) });
      }
    }
  });
  return rows.sort((a, b) => PRIOR_COHORTS.indexOf(a.cohort) - PRIOR_COHORTS.indexOf(b.cohort) || a.food_key.localeCompare(b.food_key));
}
function rateAgreement(day1: Rates, day2: Rates, ranked: ReadonlySet<number>) {
  const foods = [...ranked], n = foods.length;
  const rank = (vals: number[]) => {
    const out = new Array<number>(vals.length);
    vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]).forEach(([, i], p) => { out[i] = p; });
    return out;
  };
  const a = foods.map((f) => day1.rate[f]), b = foods.map((f) => day2.rate[f]), ra = rank(a), rb = rank(b);
  return { foods: n, meanAbsDiff: mean(a.map((v, i) => Math.abs(v - b[i]))),
    spearman: 1 - (6 * sum(ra.map((v, i) => (v - rb[i]) ** 2))) / (n * (n * n - 1)) };
}
export function buildNhanes(ws: string, foods: readonly string[],
  expanders: readonly ReturnType<typeof createExpander>[], match: ReturnType<typeof createMatcher>): NhanesBuild {
  const expand = (rel: number, code: string) => expanders[rel].expand(code);
  const day1 = loadDay(ws, 1), panel = buildPanel(day1.respondents, day1.clusters, foods, expand);
  const mapping = mappingAudit(day1.respondents.filter((r) => r.age >= 18), expanders, match, foods);
  const full = estimateRates(panel, adult(panel)), ranked = rankedFrom(full);
  const cFolds = foldsFor(panel, "cluster"), cluster = runHoldout(panel, cFolds);
  const respondent = runHoldout(panel, foldsFor(panel, "respondent"));
  const shipFit = innerFitM(panel, cFolds, Array.from({ length: FOLDS }, (_, k) => k));
  const lift = liftOf(panel, cluster.perModel.sexage_pooled, cluster.perModel.national_pooled);
  const fairness = fairnessAudit(panel, cluster.perModel.national_pooled, cluster.perModel.sexage_pooled);
  const reasons = [
    ...(lift.lo > 0 ? [] : [`cluster-bootstrap lower bound of the NDCG@5 gain is ${lift.lo.toFixed(4)}, not above 0`]),
    ...(lift.signsAgree ? [] : ["the gain's sign differs between 2017-2020 and 2021-2023 (mode-change check)"]),
    ...(fairness.pass ? [] : ["the offline fairness audit fails its gate (docs/priors/w1b-fairness-audit.md)"]),
  ];
  const sexAge = !reasons.length, shipped = sexAge ? "sexage_pooled" : "national_pooled";
  const calibration = calibrationOf(panel, cluster, shipped);
  const day2 = loadDay(ws, 2), panel2 = buildPanel(day2.respondents, day2.clusters, foods, expand);
  const day2Scores = ([["national_pooled", null], ["sexage_pooled", shipFit.m]] as const).map(([model, v]) => {
    const out = emptyPerRespondent(panel2.n);
    scoreRespondents(panel2, predictionTable(full, v), ranked, adult(panel2), out, null, 0);
    return { model, summary: summarize(panel2, out, adult(panel2)) };
  });
  const rows = finalRows(panel, full, shipFit.m, sexAge, ranked);
  const effectiveCounts = Object.fromEntries(PRIOR_COHORTS.filter((c) => rows.some((r) => r.cohort === c)).map((c) => {
    const ns = rows.filter((r) => r.cohort === c).map((r) => r.n_eff).sort((a, b) => a - b);
    return [c, { cells: ns.length, min: ns[0], median: ns[ns.length >> 1], max: ns[ns.length - 1] }];
  }));
  return { rows, summary: {
    population: POPULATION,
    coefficients: { gramsThreshold: GRAMS_THRESHOLD, minEffectiveN: MIN_EFFECTIVE_N, rootPrior: `Beta(${JEFFREYS}, ${JEFFREYS})`,
      shrinkage: shipFit.m, shrinkageGrid: [...MS], shrinkageByFold: cluster.mByFold,
      pooling: "each release's Day 1 dietary sample design, divided by 2 releases",
      cohorts: sexAge ? "national and sex by age" : "national only", sexAgeEnabled: sexAge, sexAgeDisabledBecause: reasons },
    mapping: { coverageAllGrams: r6(mapping.coverage), coverageFoodGrams: r6(mapping.foodCoverage),
      byRelease: { "2017-2020": mapping.byRelease["2017-2020"], "2021-2023": mapping.byRelease["2021-2023"] },
      mappedKeys: mapping.mappedKeys, universeKeys: foods.length, rankedKeys: ranked.size, matches: mapping.matchCounts },
    effectiveCounts, fairnessAuditPass: fairness.pass,
    calibration: { model: shipped, holdout: "cluster", brier: r6(calibration.brier), ece: r6(calibration.ece),
      eceDecile: r6(calibration.eceDecile) },
    reports: { holdout: "docs/priors/w1b-holdout-report.md", fairness: "docs/priors/w1b-fairness-audit.md",
      crosswalk: "docs/priors/w1b-crosswalk-audit.md" },
  }, report: {
    mapping, byM: shipFit.byM, m: shipFit.m, mByFold: cluster.mByFold, mByFoldRespondent: respondent.mByFold,
    rankedByFold: cluster.rankedByFold, cluster: summarizeRun(panel, cluster), respondent: summarizeRun(panel, respondent),
    lift, liftRelease: liftOf(panel, cluster.perModel.sexage_release, cluster.perModel.national_release),
    liftRespondent: liftOf(panel, respondent.perModel.sexage_pooled, respondent.perModel.national_pooled),
    liftAdultRoot: liftOf(panel, cluster.perModel.national_pooled, cluster.perModel.national_all_ages),
    sexAge, reasons, calibration, calibrationNational: calibrationOf(panel, cluster, "national_pooled"),
    calibrationAllAges: calibrationOf(panel, cluster, "national_all_ages"), day2: day2Scores,
    day2Agreement: rateAgreement(full, estimateRates(panel2, adult(panel2)), ranked), fairness,
    respondents: { day1: panel.n, adults: sum([...panel.adult]), day2: sum([...panel2.adult]), clusters: panel.clusters.length },
  } };
}
