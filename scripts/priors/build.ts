/** W1b offline build: population prior + substitute graph artifacts and reports (`--check` verifies hash). */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import type { PriorsManifest } from "@/lib/foods/universe/artifact-schema";
import {
  ARTIFACT_DIR, GRAPH_FILE, MANIFEST_FILE, NHANES_RULING_PATH, NHANES_RULING_SHA256, PRIOR_FILE,
} from "@/lib/foods/universe/prior";
import {
  artifactText, buildGateReason, canonical, checkOrWrite, gzipBytes, readJson, sha256, sourceReceipts,
} from "@/scripts/priors/artifact-io";
import { buildNhanes } from "@/scripts/priors/build-nhanes";
import { runChecks } from "@/scripts/priors/check-artifact";
import { buildContext } from "@/scripts/priors/context";
import { buildSubstituteGraph, representativeCodes, TERM_SOURCES } from "@/scripts/priors/graph";
import { loadCrosswalk, loadNutrients } from "@/scripts/priors/inputs";
import { REPORT_FILES, writeReports } from "@/scripts/priors/report";
import { licenceFindings, SOURCES, WITHHELD } from "@/scripts/priors/sources";
import { resolveWorkspace } from "@/scripts/priors/workspace";

export const COEFFICIENT_VERSION = "prior-2.0.0", SIZE_BUDGET_GZIP = 150 * 1024;
const fail = (msg: string): never => { console.error(`build refused: ${msg}`); process.exit(1); };
function regressions(prev: unknown, next: PriorsManifest): string[] {
  const b = prev as { metricsVersion?: number; nhanes?: PriorsManifest["nhanes"] } | null;
  if (b?.metricsVersion !== next.metricsVersion || !b.nhanes || !next.nhanes) return [];
  return [
    ...(b.nhanes.mapping.coverageAllGrams - next.nhanes.mapping.coverageAllGrams > 0.01 ? ["mapping coverage fell"] : []),
    ...(next.nhanes.calibration.brier - b.nhanes.calibration.brier > 0.005 ? ["Brier worsened"] : []),
    ...(next.nhanes.calibration.ece - b.nhanes.calibration.ece > 0.005 ? ["ECE worsened"] : []),
  ];
}
function main(): void {
  const root = process.cwd(), checkOnly = process.argv.includes("--check"), ws = resolveWorkspace(root);
  const gate = buildGateReason(root);
  if (gate) console.warn(`NCHS gate shut (${gate}): no NHANES-derived output`);
  const inputs = SOURCES.filter((s) => !gate || s.kind !== "nhanes"), licence = licenceFindings(inputs, !gate);
  if (licence.length) fail(licence.map((i) => `${i.source}: ${i.problem}`).join("; "));
  const sources = sourceReceipts(inputs, ws), { universe, match, fndds, expanders } = loadCrosswalk(ws);
  const nhanes = gate ? null : buildNhanes(ws, universe.refs.map((r) => r.key), expanders, match);
  const codes2021 = [...fndds["2021-2023"].ingredients.keys()], rep = representativeCodes(codes2021, expanders[1].expand);
  const nutrients = loadNutrients(ws, new Set(universe.items.map((i) => String(i.entry.fdcId))));
  const ctx = buildContext(codes2021, expanders[1].expand), graph = buildSubstituteGraph(universe.items, nutrients, rep, ctx);
  const licOf = new Map(sources.map((s) => [s.id, s.licence]));
  const terms = Object.fromEntries(Object.entries(TERM_SOURCES).map(([t, ids]) =>
    [t, { sources: ids, licences: [...new Set(ids.map((id) => licOf.get(id) ?? "missing"))] }]));
  const rows = nhanes?.rows ?? null, priorText = rows ? artifactText(rows) : null, graphText = artifactText(graph);
  const manifest: PriorsManifest = {
    schema: 3, metricsVersion: 2, coefficientVersion: COEFFICIENT_VERSION,
    artifactHash: sha256(`${rows ? canonical(rows) : "null"}\n${canonical(graph)}`),
    ruling: gate ? null : { path: NHANES_RULING_PATH, sha256: NHANES_RULING_SHA256 },
    prior: rows ? { file: PRIOR_FILE, sha256: sha256(priorText!), rows: rows.length } : null,
    graph: { file: GRAPH_FILE, sha256: sha256(graphText), version: graph.version, edges: graph.edges.length,
      absent: graph.absent, terms, context: { dishes: ctx.dishes, foods: ctx.foods } },
    universe: { version: UNIVERSE_VERSION, hash: UNIVERSE_HASH },
    sources, withheld: [...WITHHELD], licenceCheck: "pass", nhanes: nhanes?.summary ?? null,
  };
  const manifestText = artifactText(manifest), findings = runChecks({ prior: rows, graph, manifest });
  if (findings.length) fail(findings.join("; "));
  const sizes = { prior: priorText ? gzipBytes(priorText) : 0, graph: gzipBytes(graphText), manifest: gzipBytes(manifestText) };
  const dir = join(root, ARTIFACT_DIR), previous = readJson<{ artifactHash?: string }>(join(dir, MANIFEST_FILE));
  if (!checkOnly) { const reg = regressions(previous, manifest); if (reg.length) fail(reg.join("; ")); }
  checkOrWrite(dir, manifest.artifactHash, checkOnly,
    { [PRIOR_FILE]: priorText, [GRAPH_FILE]: graphText, [MANIFEST_FILE]: manifestText }, previous);
  if (nhanes) writeReports(root, { ...nhanes.report, manifest, sizes, budget: SIZE_BUDGET_GZIP, graph, representative: rep.size });
  else for (const file of REPORT_FILES) rmSync(join(root, file), { force: true });
  console.log(`artifact hash ${manifest.artifactHash}; prior ${rows?.length ?? 0} rows; graph ${graph.edges.length} edges; `
    + `gzip ${sizes.prior + sizes.graph + sizes.manifest} bytes (graph ${sizes.graph}); ctx ${ctx.dishes} dishes, `
    + `${ctx.foods} foods; sex by age ${nhanes?.summary.coefficients.sexAgeEnabled ? "enabled" : "disabled"}`);
}
main();
