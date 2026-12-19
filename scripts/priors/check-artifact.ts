/** Named H1-H5 and licence checks for W1b artifacts (plus shared check helpers for W1c). */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  graphRuleIssues, ManifestSchema, PriorTableSchema, schemaIssues, SubstituteGraphSchema,
} from "@/lib/foods/universe/artifact-schema";
import {
  ARTIFACT_DIR, GRAPH_FILE, MANIFEST_FILE, NHANES_RULING_PATH, NHANES_RULING_SHA256, PRIOR_FILE,
} from "@/lib/foods/universe/prior";
import { SUBSTITUTE_TERMS } from "@/lib/foods/universe/substitutes";
import { readJson } from "@/scripts/priors/artifact-io";
import { CLEARED_LICENCES, licenceFindings } from "@/scripts/priors/sources";

export type Artifacts = { prior: unknown; graph: unknown; manifest: unknown };
export const MICRODATA_FIELDS = new RegExp(`\\b(${[
  "SEQN|RIAGENDR|RIDAGEYR|RIDAGEMN|RIDRETH[0-9]|DMDEDUC[0-9]|INDFMPIR|SDMVPSU|SDMVSTRA",
  "WTDRD1(?:PP)?|WTDR2D(?:PP)?|WTINT2YR|WTMEC2YR|DR[12]IFDCD|DR[12]IGRMS|DR[12]DRSTZ|DR[12]_0[0-9]{2}Z?|DR[12]DAY",
].join("|")})\\b`);
export const SENSITIVE = /RIDRETH|\brace\b|\bracial\b|ethnic|hispanic|latino|non-hispanic/i;
export function walk(val: unknown, visit: (key: string | null, leaf: unknown) => void, key: string | null = null): void {
  if (Array.isArray(val)) val.forEach((item) => walk(item, visit, key));
  else if (val && typeof val === "object") for (const [k, v] of Object.entries(val)) { visit(k, undefined); walk(v, visit, k); }
  else visit(key, val);
}
export const rowsOf = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
export function scanPattern(artifacts: Record<string, unknown>, pattern: RegExp, what: string): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(artifacts)) walk(value, (k, leaf) => {
    if (k !== null && leaf === undefined && pattern.test(k)) out.push(`${name}: ${what} key ${k}`);
    if (typeof leaf === "string" && pattern.test(leaf)) out.push(`${name}: ${what} value in ${k}: ${leaf.slice(0, 60)}`);
  });
  return out;
}
export function rulingIssues(manifest: unknown, derived: boolean): string[] {
  const m = (manifest ?? {}) as { ruling?: { path?: unknown; sha256?: unknown } | null; sources?: { kind?: unknown }[] };
  if (!derived) return [];
  const out: string[] = [];
  if (m.ruling?.path !== NHANES_RULING_PATH || m.ruling?.sha256 !== NHANES_RULING_SHA256) {
    out.push(`manifest: NHANES-derived output without ${NHANES_RULING_PATH} at its approved hash`);
  }
  if ((m.sources ?? []).filter((s) => s.kind === "nhanes").length < 2) out.push("manifest: source releases missing");
  return out;
}
export const readArtifactSet = <K extends string>(dir: string, files: Record<K, string>): Record<K, unknown> =>
  Object.fromEntries(Object.entries<string>(files).map(([k, f]) => [k, readJson(join(dir, f))])) as Record<K, unknown>;
export function runCheckCli<T>(argv: readonly string[], defaultDir: string, checks: Readonly<Record<string, unknown>>,
  read: (dir: string) => T, run: (a: T, flags: readonly string[], floor: number) => string[]): number {
  const dirAt = argv.indexOf("--dir"), floorAt = argv.indexOf("--min-effective-n");
  const dir = dirAt >= 0 ? argv[dirAt + 1] : defaultDir;
  const floor = floorAt >= 0 && /^\d+$/.test(argv[floorAt + 1] ?? "") ? Number(argv[floorAt + 1]) : 30;
  const active = argv.filter((arg) => arg in checks), flags = active.length ? active : Object.keys(checks);
  const findings = run(read(dir), flags, floor);
  for (const f of findings) console.error(f);
  console.log(findings.length ? `FAIL: ${findings.length} finding(s)` : `PASS: ${flags.join(" ")}`);
  return findings.length ? 1 : 0;
}
function strictIssues(a: Artifacts): string[] {
  const out = [...schemaIssues("manifest", ManifestSchema, a.manifest), ...schemaIssues("graph", SubstituteGraphSchema, a.graph)];
  const graph = SubstituteGraphSchema.safeParse(a.graph);
  if (graph.success) out.push(...graphRuleIssues(graph.data));
  return a.prior !== null ? [...out, ...schemaIssues("prior", PriorTableSchema, a.prior)] : out;
}
export const checkNoRespondentRows = (a: Artifacts): string[] =>
  [...strictIssues(a), ...scanPattern(a, MICRODATA_FIELDS, "respondent-level")];
export const checkMinEffectiveN = (a: Artifacts, floor = 30): string[] =>
  rowsOf(a.prior).filter((r) => !(typeof r.n_eff === "number" && r.n_eff >= floor))
    .map((r) => `prior: ${r.cohort}/${r.food_key} has n_eff ${String(r.n_eff)} < ${floor}`);
export const checkAggregateSchema = (a: Artifacts): string[] => {
  const m = (a.manifest ?? {}) as { nhanes?: unknown };
  return [...strictIssues(a), ...rulingIssues(a.manifest, a.prior !== null || (m.nhanes !== null && m.nhanes !== undefined))];
};
export const checkNoSensitiveAxes = (a: Artifacts): string[] => scanPattern(a, SENSITIVE, "sensitive");
type TermSources = Record<string, { sources?: string[]; licences?: string[] } | undefined>;
export function manifestLicenceIssues(manifest: unknown): string[] {
  const m = (manifest ?? {}) as { sources?: { id: string; name: string; url: string; licence: string }[];
    ruling?: { sha256?: unknown } | null };
  return licenceFindings(m.sources ?? [], m.ruling?.sha256 === NHANES_RULING_SHA256)
    .map((f) => `licence: ${f.source}: ${f.problem}`);
}
export function checkLicences(a: Artifacts): string[] {
  const m = (a.manifest ?? {}) as { sources?: { id: string; licence: string }[];
    graph?: { absent?: string[]; terms?: TermSources } };
  if (!m.sources?.length) return ["manifest: no sources"];
  const out = manifestLicenceIssues(a.manifest);
  const licenceOf = new Map(m.sources.map((s) => [s.id, s.licence]));
  const absent = new Set(m.graph?.absent ?? []), terms = m.graph?.terms ?? {};
  for (const term of SUBSTITUTE_TERMS) {
    const entry = terms[term];
    if (absent.has(term)) { if (entry) out.push(`licence: graph term ${term} is absent but names sources`); continue; }
    if (!entry?.sources?.length) { out.push(`licence: graph term ${term} names no source`); continue; }
    const lics = entry.sources.map((id) => licenceOf.get(id));
    if (lics.some((l) => l === undefined)) out.push(`licence: graph term ${term} names an unlisted source`);
    if (lics.some((l) => l === "nchs-dua")) out.push(`licence: graph term ${term} uses NHANES data`);
    const named = [...new Set(lics.filter((l): l is string => !!l))].sort();
    if (named.join() !== [...new Set(entry.licences ?? [])].sort().join()) {
      out.push(`licence: graph term ${term} licences ${JSON.stringify(entry.licences)} differ from its sources'`);
    }
    for (const l of entry.licences ?? []) {
      if (!(CLEARED_LICENCES as readonly string[]).includes(l)) out.push(`licence: graph term ${term}: ${l} not cleared`);
    }
  }
  return out;
}
export const CHECKS = {
  "--no-respondent-rows": checkNoRespondentRows, "--min-effective-n": checkMinEffectiveN,
  "--aggregate-schema": checkAggregateSchema, "--no-sensitive-axes": checkNoSensitiveAxes, "--licences": checkLicences,
} as const;
export const runChecks = (a: Artifacts, flags: readonly string[] = Object.keys(CHECKS), floor = 30): string[] =>
  [...new Set(flags.flatMap((f) => (f === "--min-effective-n" ? checkMinEffectiveN(a, floor) : CHECKS[f as keyof typeof CHECKS](a))))];
export const readArtifacts = (dir: string): Artifacts =>
  readArtifactSet(dir, { prior: PRIOR_FILE, graph: GRAPH_FILE, manifest: MANIFEST_FILE });
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(runCheckCli(process.argv.slice(2), ARTIFACT_DIR, CHECKS, readArtifacts, runChecks));
}
