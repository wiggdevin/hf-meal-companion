/** W1b crosswalk mapping audit and aggregate markdown report writers under docs/priors/. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import { add, fmt, mdTable, pct, roundTo } from "@/scripts/priors/artifact-io";
import { DRINK, type Leaf, type Match } from "@/scripts/priors/crosswalk";
import { GAP_GROWTH_MAX, GROUP_DROP_MAX, type FairnessResult } from "@/scripts/priors/fairness";
import { RELEASE_LABELS, type Calibration, type Lift, type ModelReport } from "@/scripts/priors/holdout";
import type { Summary } from "@/scripts/priors/metrics";
import type { Respondent } from "@/scripts/priors/nhanes";
import { renderCrosswalk, renderFairness } from "@/scripts/priors/report-extra";

export { pct };
export type MappingAudit = {
  coverage: number; foodCoverage: number; byRelease: Record<string, number>; mappedKeys: number;
  matchCounts: Record<"exact" | "family" | "loose", number>;
  unmapped: { description: string; share: number; drink: boolean }[];
  ties: { description: string; keys: string[]; share: number }[];
  loose: { description: string; keys: string[]; share: number; jaccard: number }[];
  neverMapped: string[];
};
export type BuildReport = {
  manifest: { artifactHash: string; coefficientVersion: string; universe: { version: string };
    graph: { context: { dishes: number; foods: number } } };
  mapping: MappingAudit; byM: { m: number; ndcg5: number; brier: number }[]; m: number;
  mByFold: number[]; mByFoldRespondent: number[]; rankedByFold: number[];
  cluster: ModelReport[]; respondent: ModelReport[]; lift: Lift; liftRelease: Lift; liftRespondent: Lift; liftAdultRoot: Lift;
  sexAge: boolean; reasons: string[]; calibration: Calibration; calibrationNational: Calibration; calibrationAllAges: Calibration;
  day2: { model: string; summary: Summary }[]; day2Agreement: { foods: number; meanAbsDiff: number; spearman: number };
  fairness: FairnessResult; sizes: { prior: number; graph: number; manifest: number }; budget: number;
  respondents: { day1: number; adults: number; day2: number; clusters: number }; graph: SubstituteGraph; representative: number;
};
export const REPORT_FILES = ["w1b-holdout-report.md", "w1b-fairness-audit.md", "w1b-crosswalk-audit.md"]
  .map((name) => ["docs", "priors", name].join("/"));
const MODEL_LABEL: Record<string, string> = {
  neutral: "Neutral (no prior)", national_all_ages: "National, all ages 2+ (round 1 root)",
  national_pooled: "National adults, pooled", national_release: "National adults, release-specific",
  sexage_pooled: "Sex by age, pooled", sexage_release: "Sex by age, release-specific",
};
export function mappingAudit(respondents: readonly Respondent[], expanders: readonly { leaves: (code: string) => Leaf[] }[],
  match: (ing: Leaf["ingredient"]) => Match | null, universeKeys: readonly string[]): MappingAudit {
  const byCode = expanders.map(() => new Map<string, number>());
  for (const item of respondents) for (const [c, g] of item.foods) add(byCode[item.release], c, item.weight * g);
  const unmapped = new Map<string, number>(), ties = new Map<string, { keys: string[]; share: number }>();
  const loose = new Map<string, { keys: string[]; share: number; jaccard: number }>(), keyed = new Set<string>();
  const counts = { exact: 0, family: 0, loose: 0 }, byRelease: Record<string, number> = {};
  let total = 0, mapped = 0, drink = 0;
  byCode.forEach((codes, rel) => {
    let relTotal = 0, relMapped = 0;
    for (const [code, grams] of [...codes].sort((a, b) => a[0].localeCompare(b[0]))) {
      total += grams; relTotal += grams;
      for (const leaf of expanders[rel].leaves(code)) {
        const amt = grams * leaf.share, found = match(leaf.ingredient), name = leaf.ingredient.description;
        if (!found) { add(unmapped, name, amt); if (DRINK.test(name)) drink += amt; continue; }
        mapped += amt; relMapped += amt; counts[found.how] += amt;
        found.keys.forEach((k) => keyed.add(k));
        if (found.keys.length > 1) ties.set(name, { keys: found.keys, share: (ties.get(name)?.share ?? 0) + amt });
        if (found.how === "loose") {
          loose.set(name, { keys: found.keys, jaccard: found.jaccard, share: (loose.get(name)?.share ?? 0) + amt });
        }
      }
    }
    byRelease[RELEASE_LABELS[rel]] = roundTo(relMapped / relTotal, 6);
  });
  const top = <T extends { share: number }>(e: [string, T][], lim: number) => e
    .map(([description, v]) => ({ description, ...v, share: v.share / total }))
    .sort((a, b) => b.share - a.share || a.description.localeCompare(b.description)).slice(0, lim);
  const mc = { exact: roundTo(counts.exact / total, 6),
    family: roundTo(counts.family / total, 6), loose: roundTo(counts.loose / total, 6) };
  return { coverage: mapped / total, foodCoverage: mapped / (total - drink), byRelease, mappedKeys: keyed.size, matchCounts: mc,
    unmapped: top([...unmapped].map(([n, share]) => [n, { share, drink: DRINK.test(n) }]), 60),
    ties: top([...ties], 40), loose: top([...loose], 80), neverMapped: universeKeys.filter((k) => !keyed.has(k)) };
}
const liftRow = (n: string, l: Lift) => [n, fmt(l.gain), `${fmt(l.lo)} to ${fmt(l.hi)}`,
  RELEASE_LABELS.map((k) => fmt(l.byRelease[k])).join(" / "), l.signsAgree ? "yes" : "no"];
const metricRow = (label: string, scope: string | null, s: Summary) =>
  [label, ...(scope ? [scope] : []), `${s.ranked} of ${s.respondents}`, fmt(s.hit3), fmt(s.hit10), fmt(s.ndcg5), fmt(s.brier)];
function holdout(r: BuildReport): string {
  const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`, totalGzip = r.sizes.prior + r.sizes.graph + r.sizes.manifest;
  const liftHead = ["Comparison", "Gain", "95 % cluster bootstrap", "Gain 2017-2020 / 2021-2023", "Same sign"];
  const mHead = ["Model", "Scope", "Respondents ranked", "hit@3", "hit@10", "NDCG@5", "Brier"];
  return [
    "# W1b population prior: holdout report", "",
    `\`${r.manifest.coefficientVersion}\`, universe ${r.manifest.universe.version}, hash \`${r.manifest.artifactHash}\`.`,
    `Day 1: ${r.respondents.adults} adults (${r.respondents.day1} 2+), ${r.respondents.clusters} PSUs; Day 2: ${r.respondents.day2}. `
      + `Coverage: ${pct(r.mapping.coverage)} (${pct(r.mapping.foodCoverage)} excl. drinks).`, "",
    "## Cluster holdout (5 folds)", "", `Ranked/fold: ${r.rankedByFold.join(", ")}.`, "",
    ...mdTable(mHead, r.cluster.map((x) => metricRow(MODEL_LABEL[x.model], x.scope, x.summary))), "",
    "## Respondent holdout (5 folds)", "",
    ...mdTable(mHead, r.respondent.map((x) => metricRow(MODEL_LABEL[x.model], x.scope, x.summary))), "",
    `## Shrinkage m = ${r.m}`, "", `Cluster ${r.mByFold.join(", ")}; respondent ${r.mByFoldRespondent.join(", ")}.`, "",
    ...mdTable(["m", "NDCG@5", "Brier"], r.byM.map((row) => [row.m, fmt(row.ndcg5), fmt(row.brier)])), "",
    "## Adult root (18+) vs all-ages (2+)", "", ...mdTable(liftHead, [liftRow("Adult over all-ages, cluster", r.liftAdultRoot)]),
    `Adult Brier ${fmt(r.calibrationNational.brier)}, ECE ${fmt(r.calibrationNational.ece)}; `
      + `all-ages Brier ${fmt(r.calibrationAllAges.brier)}, ECE ${fmt(r.calibrationAllAges.ece)}.`, "",
    "## Sex by age lift (NDCG@5)", "", ...mdTable(liftHead, [liftRow("Pooled, cluster", r.lift),
      liftRow("Release, cluster", r.liftRelease), liftRow("Pooled, respondent", r.liftRespondent)]),
    r.sexAge ? "**Sex by age is enabled.**" : `**Sex by age is disabled**: ${r.reasons.join("; ")}.`, "",
    "## Calibration (cluster holdout)", "",
    `Brier ${fmt(r.calibration.brier)}; ECE ${fmt(r.calibration.ece)}; decile ECE ${fmt(r.calibration.eceDecile)}.`, "",
    ...mdTable(["Decile", "Predicted p range", "Mass", "Mean predicted", "Observed"],
      r.calibration.deciles.map((b, i) => [i + 1, `${fmt(b.lo)} to ${fmt(b.hi)}`, pct(b.mass), fmt(b.predicted), fmt(b.observed)])), "",
    "## Day 2 sensitivity", "", ...mdTable(["Model", "Respondents ranked", "hit@3", "hit@10", "NDCG@5", "Brier"],
      r.day2.map(({ model, summary }) => metricRow(MODEL_LABEL[model], null, summary))),
    `Day 1 vs Day 2 (${r.day2Agreement.foods} foods): MAD ${fmt(r.day2Agreement.meanAbsDiff)}, `
      + `Spearman ${fmt(r.day2Agreement.spearman, 3)}.`, "",
    "## Substitute graph & size", "",
    `${r.graph.edges.length} edges / ${new Set(r.graph.edges.map((e) => e.from)).size} foods (${r.representative} rep; `
      + `ctx ${r.manifest.graph.context.dishes} dishes, ${r.manifest.graph.context.foods} foods). Absent: ${r.graph.absent.join(", ")}.`,
    `Gzip: prior ${kb(r.sizes.prior)}, graph ${kb(r.sizes.graph)}, manifest ${kb(r.sizes.manifest)}; `
      + `${kb(totalGzip)} / ${kb(r.budget)} (${totalGzip <= r.budget ? "within" : "OVER"}).`, "",
  ].join("\n");
}
export function writeReports(root: string, report: BuildReport): void {
  mkdirSync(join(root, "docs", "priors"), { recursive: true });
  const [holdoutFile, fairnessFile, crosswalkFile] = REPORT_FILES;
  writeFileSync(join(root, holdoutFile), holdout(report));
  writeFileSync(join(root, fairnessFile), renderFairness(report.fairness, report.sexAge, GROUP_DROP_MAX, GAP_GROWTH_MAX));
  writeFileSync(join(root, crosswalkFile), renderCrosswalk(report.mapping));
}
