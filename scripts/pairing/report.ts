/** Aggregate build report for W1c pairing artifacts (docs/pairing/w1c-pairing-report.md). */
import type { CoRow, PairingManifest } from "@/lib/foods/pairing/schema";
import type { PairingTable } from "@/lib/foods/pairing/table";
import { coFeature } from "@/scripts/pairing/co-consumption";
import { fmt, mdTable, quantile } from "@/scripts/priors/artifact-io";

export const PAIRING_REPORT = "docs/pairing/w1c-pairing-report.md";
type Sizes = Record<string, { raw: number; gzip: number } | null>;
type ReportInput = {
  co: CoRow[] | null; table: PairingTable; manifest: PairingManifest;
  occasions: number | null; sizes: Sizes; preview: PairingTable | null;
};
const f3 = (v: number) => (Number.isFinite(v) ? fmt(v, 3) : "–");
const band = (b: number) => (b >= 0.7 ? "curated listed (B ≥ 0.7)" : "not listed (0.3 ≤ B < 0.7)");
function nhanesSection({ co, manifest, occasions, preview }: ReportInput): string[] {
  if (!co || !manifest.nhanes) return ["## Co-consumption", "", "NCHS gate shut; Ahn lists withheld (CC BY-NC-SA 3.0).", ""];
  const rows = preview!.rows.filter((r) => r.co !== undefined), neff = co.map((r) => r.n_eff);
  const g = manifest.nhanes.gramsThreshold;
  return [
    "## Co-consumption (NHANES)", "",
    `${manifest.nhanes.occasions}. Occasions: ${occasions ?? "–"}. Shipped (n_eff ≥ 30): ${co.length}/${manifest.nhanes.pairsConsidered} `
      + `(med ${quantile(neff, 0.5)}, p10 ${quantile(neff, 0.1)}, min ${Math.min(...neff)}). Grams: ${g.anchor}/${g.side}/${g.fat}.`, "",
    ...mdTable(["template", "cells", "median co"], ["breakfast", "main", "snack"].map((t) => {
      const own = co.filter((r) => r.template === t);
      return [t, own.length, f3(quantile(own.map(coFeature), 0.5))];
    })), "",
    `**Weight ${manifest.nhanes.weight}**: ${manifest.nhanes.requires}. Target preview (${manifest.nhanes.targetWeight}, not shipped):`, "",
    ...mdTable(["curated band", "rows", "median co", "median pair − B"], [...new Set(rows.map((r) => band(r.b)))].sort().map((n) => {
      const own = rows.filter((r) => band(r.b) === n);
      return [n, own.length, f3(quantile(own.map((r) => r.co!), 0.5)), f3(quantile(own.map((r) => r.pair - r.b), 0.5))];
    })), "",
    `Target moves ${rows.filter((r) => r.pair !== r.b).length} rows (min ${f3(Math.min(...rows.map((r) => r.pair)))}, `
      + `floor ${preview!.floor}; ${rows.filter((r) => r.b === 1 && r.co === 0).length} B=1 rows with co=0 drop to 0.8).`, "",
  ];
}
export function pairingReport(input: ReportInput): string {
  const { table, manifest, sizes } = input;
  return [
    "# W1c pairing table: build report", "",
    `Hash \`${manifest.artifactHash}\`; table ${table.version}; universe ${manifest.universe.version}. `
      + `Weights ${table.weights.co}/${table.weights.jev}/${table.weights.comp} (targets 0.2/${manifest.jev.targetWeight}/0.05). `
      + `Evidence: ${Object.keys(manifest.activation).join(", ") || "none"}. Absent: ${table.absent.join(", ") || "none"}.`,
    `Pairs: ${manifest.curated.pairs} total, ${manifest.curated.scored} scored, ${manifest.curated.excluded} excluded. `
      + `Rows: ${table.rows.length}.`, "",
    ...nhanesSection(input),
    "## Jev & sizes", "",
    `Model \`${manifest.jev.model}\` (${manifest.jev.promptVersion}, ${manifest.jev.rubricVersion}), ${manifest.jev.labels} labels, `
      + `calibration **${manifest.jev.calibration.status}** (${manifest.jev.calibration.reason}), weight ${manifest.jev.weight}.`, "",
    ...mdTable(["file", "bytes", "gzip"], Object.entries(sizes).map(([f, s]) => [f, s ? s.raw : "absent", s ? s.gzip : "–"])), "",
    "## Withheld", "", ...manifest.withheld.map((i) => `- ${i.name}: ${i.reason}`), "",
  ].join("\n");
}
