/** Named H1-H5, licence and activation checks for W1c pairing artifacts. */
import { fileURLToPath } from "node:url";
import { activationViolations } from "@/lib/foods/pairing/gate";
import { CoTableSchema, PairingManifestSchema, PairingTableSchema } from "@/lib/foods/pairing/schema";
import {
  CO_FILE, pairKey, PAIRING_DIR, PAIRING_MANIFEST_FILE, pairWithFeatures, TABLE_FILE, type PairRow,
} from "@/lib/foods/pairing/table";
import { schemaIssues } from "@/lib/foods/universe/artifact-schema";
import { MIN_EFFECTIVE_N } from "@/lib/foods/universe/prior";
import { coFeature } from "@/scripts/pairing/co-consumption";
import {
  manifestLicenceIssues, MICRODATA_FIELDS, readArtifactSet, rowsOf, rulingIssues, runCheckCli, scanPattern, SENSITIVE,
} from "@/scripts/priors/check-artifact";

export type PairingArtifacts = { co: unknown; table: unknown; manifest: unknown };
const strictIssues = (a: PairingArtifacts) => [
  ...schemaIssues("manifest", PairingManifestSchema, a.manifest), ...schemaIssues("table", PairingTableSchema, a.table),
  ...(a.co !== null ? schemaIssues("co", CoTableSchema, a.co) : []),
];
export const checkNoRespondentRows = (a: PairingArtifacts): string[] =>
  [...strictIssues(a), ...scanPattern(a, MICRODATA_FIELDS, "respondent-level")];
export const checkMinEffectiveN = (a: PairingArtifacts, floor = MIN_EFFECTIVE_N): string[] =>
  rowsOf(a.co).filter((r) => !(typeof r.n_eff === "number" && r.n_eff >= floor))
    .map((r) => `co: ${String(r.anchor)}/${String(r.side)}/${String(r.template)} has n_eff ${String(r.n_eff)} < ${floor}`);
export const checkNoSensitiveAxes = (a: PairingArtifacts): string[] => scanPattern(a, SENSITIVE, "sensitive");
export function checkAggregateSchema(a: PairingArtifacts): string[] {
  const m = (a.manifest ?? {}) as { nhanes?: unknown };
  const rows = rowsOf((a.table as { rows?: unknown } | null)?.rows) as Partial<PairRow>[];
  const derived = a.co !== null || rows.some((r) => r.co !== undefined) || (m.nhanes !== null && m.nhanes !== undefined);
  const out = [...strictIssues(a), ...rulingIssues(a.manifest, derived)];
  const co = new Map(rowsOf(a.co).map((r) => [pairKey(String(r.anchor), String(r.side), r.template as "main"),
    coFeature(r as { rate: number; base_rate: number })]));
  const w = (a.table as { weights?: { co: number; jev: number; comp: number } } | null)?.weights;
  for (const r of rows) {
    const key = pairKey(String(r.anchor), String(r.side), r.template as "main"), shipped = co.get(key);
    if (r.co !== undefined && (shipped === undefined || Math.abs(shipped - r.co) > 0.0005)) {
      out.push(`table: ${key} co has no matching co-consumption row`);
    }
    if (w && typeof r.b === "number" && r.pair !== pairWithFeatures(r.b, { co: r.co, jev: r.jev, comp: r.comp }, w)) {
      out.push(`table: ${key} pair does not follow the formula`);
    }
  }
  return out;
}
export const checkLicences = (a: PairingArtifacts): string[] => manifestLicenceIssues(a.manifest);
export function checkActivation(a: PairingArtifacts): string[] {
  const t = a.table as Parameters<typeof activationViolations>[0] | null;
  if (!t || !Array.isArray(t.rows) || !t.weights) return ["table: missing"];
  return activationViolations(t, a.manifest as Parameters<typeof activationViolations>[1]).map((issue) => `activation: ${issue}`);
}
export const PAIRING_CHECKS = {
  "--activation": checkActivation, "--no-respondent-rows": checkNoRespondentRows, "--min-effective-n": checkMinEffectiveN,
  "--aggregate-schema": checkAggregateSchema, "--no-sensitive-axes": checkNoSensitiveAxes, "--licences": checkLicences,
} as const;
export const runPairingChecks = (a: PairingArtifacts, flags: readonly string[] = Object.keys(PAIRING_CHECKS)): string[] =>
  [...new Set(flags.flatMap((flag) => PAIRING_CHECKS[flag as keyof typeof PAIRING_CHECKS](a)))];
export const readPairingArtifacts = (dir: string = PAIRING_DIR): PairingArtifacts =>
  readArtifactSet(dir, { co: CO_FILE, table: TABLE_FILE, manifest: PAIRING_MANIFEST_FILE });
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(runCheckCli(process.argv.slice(2), PAIRING_DIR, PAIRING_CHECKS, readPairingArtifacts, runPairingChecks));
}
