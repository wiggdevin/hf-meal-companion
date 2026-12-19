/** Renders the W1b fairness audit and crosswalk audit markdown reports (offline only, H5). */
import { fmt, mdTable, pct } from "@/scripts/priors/artifact-io";
import type { FairnessResult } from "@/scripts/priors/fairness";
import type { MappingAudit } from "@/scripts/priors/report";

const points = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}`;
const cell = (t: string) => t.replace(/\|/g, "\\|");
export function renderFairness(r: FairnessResult, enabled: boolean, dropMax: number, gapMax: number): string {
  const verdict = `${r.pass ? "pass" : "fail"}${r.reasons.length ? ` (${r.reasons.join("; ")})` : ""}`;
  return [
    "# W1b population prior: offline fairness audit", "",
    "Race/ethnicity is read offline only (H5: `check-artifact.ts --no-sensitive-axes`).", "",
    ...mdTable(["Group", "Respondents ranked", "National only", "Sex by age", "Change (points)"],
      r.rows.map((x) => [x.label, x.respondents, fmt(x.national), fmt(x.node), points(x.change)])), "",
    `Largest gap: national ${points(r.gapNational)} pt, sex by age ${points(r.gapNode)} pt. `
      + `Gate: drop ≤ ${(dropMax * 100).toFixed(0)} pt, gap ≤ ${(gapMax * 100).toFixed(0)} pt. Result: **${verdict}**. `
      + `Sex by age is ${enabled ? "enabled" : "disabled"}.`, "",
  ].join("\n");
}
export function renderCrosswalk(a: MappingAudit): string {
  const byRel = Object.entries(a.byRelease).map(([k, v]) => `${k} ${pct(v, 2)}`).join(", ");
  return [
    "# W1b FNDDS-to-universe crosswalk audit", "",
    `Coverage: ${pct(a.coverage, 2)} (${byRel}); ${pct(a.foodCoverage, 2)} excl. drinks. `
      + `Exact ${pct(a.matchCounts.exact, 2)}, family ${pct(a.matchCounts.family, 2)}, loose ${pct(a.matchCounts.loose, 2)}. `
      + `${a.mappedKeys} foods mapped.`, "",
    "## Never mapped", "", a.neverMapped.length ? a.neverMapped.map((k) => `\`${k}\``).join(", ") : "None.", "",
    "## Largest unmapped ingredients", "", ...mdTable(["Ingredient", "Share of grams", "Drink"],
      a.unmapped.map((x) => [cell(x.description), pct(x.share, 3), x.drink ? "yes" : ""])), "",
    "## Ties", "", ...mdTable(["Ingredient", "Universe foods", "Share of grams"],
      a.ties.map((x) => [cell(x.description), x.keys.join(", "), pct(x.share, 3)])), "",
    "## Loose matches (review)", "", ...mdTable(["Ingredient", "Universe foods", "Word overlap", "Share of grams"],
      a.loose.map((x) => [cell(x.description), x.keys.join(", "), fmt(x.jaccard, 2), pct(x.share, 3)])), "",
  ].join("\n");
}
