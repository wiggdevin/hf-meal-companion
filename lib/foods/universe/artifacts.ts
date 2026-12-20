/** Server loader for W1b artifacts with the NCHS ruling pin gate on the NHANES prior table. */
import "server-only";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseManifest, parsePriorRows, parseSubstituteGraph } from "@/lib/foods/universe/artifact-schema";
import { accountPrior, ARTIFACT_DIR, GRAPH_FILE, MANIFEST_FILE, NHANES_RULING_PATH, NHANES_RULING_SHA256, PRIOR_COUNTRY, PRIOR_FILE, priorFromRows, type AccountPrior, type NeutralReason, type PopulationPrior, type PriorAccount } from "@/lib/foods/universe/prior";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";

const readJson = (path: string): unknown => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; } };
const logged = new Set<string>(), priorCache = new Map<string, { key: string; prior: PopulationPrior }>();
export const rulingHash = (root: string): string | null => {
  const path = join(root, NHANES_RULING_PATH);
  return existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : null;
};
export function nchsGateReason(root: string): NeutralReason | null {
  const hash = rulingHash(root);
  if (hash === null) return "ruling_missing";
  if (hash !== NHANES_RULING_SHA256) return "ruling_changed";
  const manifest = parseManifest(readJson(join(root, ARTIFACT_DIR, MANIFEST_FILE)));
  if (!manifest) return "manifest_invalid";
  return manifest.ruling?.path === NHANES_RULING_PATH && manifest.ruling.sha256 === hash ? null : "manifest_unnamed";
}
export const nchsGateOpen = (root: string) => nchsGateReason(root) === null;
function neutral(reason: NeutralReason): PopulationPrior {
  if (!logged.has(reason)) { logged.add(reason); console.warn(`[population-prior] neutral prior (P_f = 0): ${reason}`); }
  return { status: "neutral", reason };
}
const priorFilesKey = (root: string) =>
  [join(root, NHANES_RULING_PATH), join(root, ARTIFACT_DIR, MANIFEST_FILE), join(root, ARTIFACT_DIR, PRIOR_FILE)]
    .map((p) => { const s = statSync(p, { bigint: true, throwIfNoEntry: false }); return s ? `${s.ino}:${s.size}:${s.mtimeNs}` : "-"; }).join("|");

export function loadPopulationPrior(root: string = process.cwd()): PopulationPrior {
  const key = priorFilesKey(root), cached = priorCache.get(root);
  if (cached?.key === key) return cached.prior;
  const reason = nchsGateReason(root);
  const path = join(root, ARTIFACT_DIR, PRIOR_FILE);
  const rows = !reason && existsSync(path) ? parsePriorRows(readJson(path)) : null;
  const prior = reason ? neutral(reason) : !existsSync(path) ? neutral("artifact_missing") : rows ? priorFromRows(rows) : neutral("artifact_invalid");
  priorCache.set(root, { key, prior: prior.status === "loaded" ? prior : reason || !existsSync(path) ? prior : neutral("artifact_invalid") });
  return priorCache.get(root)!.prior;
}
export const loadAccountPrior = (account: PriorAccount, onDate: string, root: string = process.cwd()): AccountPrior =>
  accountPrior(account.countryCode === PRIOR_COUNTRY ? loadPopulationPrior(root) : { status: "neutral", reason: "country_not_us" }, account, onDate);
export const loadSubstituteGraph = (root: string = process.cwd()): SubstituteGraph | null =>
  parseSubstituteGraph(readJson(join(root, ARTIFACT_DIR, GRAPH_FILE)));
