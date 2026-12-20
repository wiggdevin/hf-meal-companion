import { mdTable } from "../_shared";
import { matrix, rates, ratio } from "./scoring";
import { BATCH_TOKEN_LIMIT, costUsd, SPEND_LIMIT_USD, type ActionThresholds, type Observation, type Usage } from "./types";

const CANDIDATES = [0.5, 0.7, 0.8, 0.9, 0.95, 0.99] as const;
export const HOLDOUT_NEGATIVE_FLOOR = 5;
const hold = (rows: Observation[]) => rows.filter((r) => r.split === "holdout"), fmt = (v: number) => v.toFixed(3);
const isFacet = (k: string) => k !== "not_human_food" && !k.startsWith("portion:");
const metric = (rows: Observation[], t: number) => {
  const r = rates(matrix(rows.filter((x) => x.split === "dev"), { present: t, absent: -1 }));
  return `${t.toFixed(2)}=${r.precision.toFixed(2)}/${r.recall.toFixed(2)}/${r.fpr.toFixed(2)}`;
};
const calibration = (rows: Observation[]) => [0, 0.2, 0.4, 0.6, 0.8].map((s) => {
  const bin = rows.filter((x) => x.p >= s && (s === 0.8 ? x.p <= 1 : x.p < s + 0.2));
  return `${s.toFixed(1)}:${bin.length}/${ratio(bin.reduce((a, b) => a + b.p, 0), bin.length).toFixed(2)}/`
    + `${ratio(bin.filter((x) => x.truth).length, bin.length).toFixed(2)}`;
}).join(" ");

export function reportSource(
  observed: Record<string, Observation[]>, thresholds: Record<string, ActionThresholds>, model: string, usage: Usage,
  counts: { dev: number; holdout: number; operational: number; privacy: number },
): { markdown: string; passing: boolean } {
  const spend = costUsd(usage), keys = Object.keys(observed);
  let passing = keys.every((k) => thresholds[k]);
  const f1s = keys.filter((k) => !k.startsWith("portion:")).map((k) => {
    const r = rates(matrix(hold(observed[k]), thresholds[k].exclude));
    return ratio(2 * r.precision * r.recall, r.precision + r.recall);
  });
  const holdRows = keys.flatMap((k) => (["mark", "exclude"] as const).map((action) => {
    const pair = thresholds[k][action], m = matrix(hold(observed[k]), pair), r = rates(m);
    if (action === "exclude" && r.fpr > 0.05) passing = false;
    return [k, action, `${fmt(pair.absent)} / ${fmt(pair.present)}`, `${m.tp} ${m.fp} ${m.tn} ${m.fn} ${m.up} ${m.un}`,
      fmt(r.precision), fmt(r.recall), fmt(r.fpr), fmt(r.coverage)];
  }));
  const weak = keys.filter((k) => {
    const r = rates(matrix(hold(observed[k]), thresholds[k].exclude));
    return r.recall < 0.8 || r.coverage < 0.8;
  });
  const covRows = keys.filter(isFacet).map((k) => {
    const rows = hold(observed[k]), pos = rows.filter((r) => r.truth).length, neg = rows.length - pos;
    if (neg < HOLDOUT_NEGATIVE_FLOOR) passing = false;
    return [k, String(pos), String(neg), neg < HOLDOUT_NEGATIVE_FLOOR ? `below ${HOLDOUT_NEGATIVE_FLOOR}` : "covered"];
  });
  const ok = passing && spend < SPEND_LIMIT_USD;
  const macroF1 = ratio(f1s.reduce((s, v) => s + v, 0), f1s.length).toFixed(3);
  const lines = [
    "# Jev food-facet evaluation — 2026-09-20", "",
    `- DEV ${counts.dev}; HOLDOUT ${counts.holdout}; the splits are judged in separate requests.`,
    `- Rubric 1; served model: \`${model}\`.`,
    `- Live refresh usage this run: ${usage.inputTokens.toLocaleString()} input + ${usage.outputTokens.toLocaleString()}`
      + ` output tokens across ${usage.requests} requests; spend: **$${spend.toFixed(6)}** (< $2; output rate $0/MTok).`,
    `- Batch ceiling: ≤ ${BATCH_TOKEN_LIMIT.toLocaleString()} serialized-token estimate per request.`,
    `- Operational fixtures skipped (not sent or fitted): ${counts.operational}; privacy canaries checked: ${counts.privacy}.`,
    `- Informational HOLDOUT macro-F1 at frozen exclude thresholds: ${macroF1} (not a launch gate).`,
    "- Calibration cells are `bin-start:n/mean-p/empirical-positive-rate`.", "", "## Frozen thresholds and HOLDOUT", "",
    ...mdTable(["Question", "Action", "absent / present", "TP FP TN FN U+ U-", "precision", "recall", "FPR", "coverage"],
      ["---", "---", "---:", "---:", "---:", "---:", "---:", "---:", "---:"], holdRows),
    "", "## DEV candidate thresholds", "", ...mdTable(["Question", "precision / recall / FPR by threshold"], ["---", "---"],
      keys.map((k) => [k, CANDIDATES.map((t) => metric(observed[k], t)).join("; ")])),
    "", "## HOLDOUT calibration", "",
    ...mdTable(["Question", "bins"], ["---", "---"], keys.map((k) => [k, calibration(hold(observed[k]))])),
    "", "## Weak numbers and recommendation", "",
    !weak.length ? "No HOLDOUT question fell below 0.80 recall or 0.80 coverage."
      : `${weak.map((k) => `\`${k}\``).join(", ")} fell below 0.80 recall or coverage.`
        + " Keep unknown as unverified and do not tune on HOLDOUT.",
    "", "## HOLDOUT facet label coverage", "",
    `At least ${HOLDOUT_NEGATIVE_FLOOR} explicit hard negatives are required per facet; fewer cannot support an FPR claim.`, "",
    ...mdTable(["Facet", "positive", "negative", "status"], ["---", "---:", "---:", "---"], covRows), "",
    `Gate: **${ok ? "PASS" : "FAIL"}** — committed thresholds score every HOLDOUT exclude-action FPR at ≤ 0.05`
      + ` and every facet has at least ${HOLDOUT_NEGATIVE_FLOOR} explicit hard negatives.`,
  ];
  return { markdown: `${lines.join("\n")}\n`, passing: ok };
}
