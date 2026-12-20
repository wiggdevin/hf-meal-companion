/** Verifies the pinned FNDDS release across zip, CSVs, ledger, active version and DB fingerprint. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { readJson, sha256, sha256File } from "@/scripts/priors/artifact-io";
import { FNDDS_DIR, FNDDS_FILES, FNDDS_RELEASE } from "@/scripts/priors/input-sources";

export const FDC_LEDGER_ROOT = join(homedir(), "Backups", "usda", "fdc");
export type CatalogVersion = { id: number; source: string; version_label: string; is_active: boolean };
export type FingerprintRow = { fdcId: string; description: string; contentHash: string; nutrients: string[]; portions: string[] };
export type ReleaseEvidence = {
  zipSha256: string | null; files: Record<string, [string | null, string | null]>; ledgerSha256: string | null;
  versions: CatalogVersion[]; zipRows: FingerprintRow[]; dbRows: FingerprintRow[];
};
export const num = (v: unknown): string => (v === null || v === undefined ? "null" : String(Number(v)));
export const nutrientKey = (code: string, amount: unknown) => `${code}=${num(amount)}`;
export const portionKey = (seq: unknown, label: string, grams: unknown, isDefault: unknown) =>
  `${Number(seq)}|${label}|${num(grams)}|${isDefault === true}`;
export const contentHashOf = (desc: string) => createHash("md5").update(`${desc}|`).digest("hex");

const line = (r: FingerprintRow) => [r.fdcId, r.description, r.contentHash,
  [...r.nutrients].sort().join(";"), [...r.portions].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).join(";")].join("\t");
export const fingerprint = (rows: readonly FingerprintRow[]): string =>
  sha256([...rows].sort((a, b) => Number(a.fdcId) - Number(b.fdcId) || a.fdcId.localeCompare(b.fdcId)).map(line).join("\n"));
export const zipRowsFromHelper = (out: string): FingerprintRow[] => out.split("\n").filter(Boolean).map((text) => {
  const r = JSON.parse(text) as { fdcId: string; description: string;
    nutrients: [string, string | null][]; portions: [number, string, string, boolean][] };
  return { fdcId: r.fdcId, description: r.description, contentHash: contentHashOf(r.description),
    nutrients: r.nutrients.map(([c, a]) => nutrientKey(c, a)), portions: r.portions.map(([s, l, g, d]) => portionKey(s, l, g, d)) };
});
export function readZipRows(csvDir: string): FingerprintRow[] {
  const venv = join(process.cwd(), ".venv", "bin", "python"), python = existsSync(venv) ? venv : "python3";
  return zipRowsFromHelper(execFileSync(python, [join(process.cwd(), "scripts/priors/fndds_release_rows.py"), csvDir],
    { encoding: "utf8", maxBuffer: 1 << 28 }));
}
export function fingerprintDiff(zip: readonly FingerprintRow[], db: readonly FingerprintRow[]) {
  const inZip = new Map(zip.map((r) => [r.fdcId, line(r)])), inDb = new Map(db.map((r) => [r.fdcId, line(r)]));
  return { missing: [...inZip.keys()].filter((id) => !inDb.has(id)).length,
    extra: [...inDb.keys()].filter((id) => !inZip.has(id)).length,
    changed: [...inZip].filter(([id, val]) => inDb.has(id) && inDb.get(id) !== val).length };
}
export function releaseFindings(ev: ReleaseEvidence, pin: typeof FNDDS_RELEASE = FNDDS_RELEASE):
  { findings: string[]; versionId: number | null } {
  const findings: string[] = [];
  if (ev.zipSha256 !== pin.zipSha256) {
    findings.push(`release: workspace zip ${pin.zip} hashes to ${ev.zipSha256 ?? "(missing)"}, pinned ${pin.zipSha256}`);
  }
  for (const [file, [own, member]] of Object.entries(ev.files)) {
    if (!own || own !== member) findings.push(`release: ${file} is not the file inside the pinned zip`);
  }
  if (ev.ledgerSha256 !== pin.zipSha256) {
    findings.push(`release: the catalog import ledger for ${pin.versionLabel} records ${ev.ledgerSha256 ?? "nothing"} `
      + `for ${pin.catalogSource}, pinned ${pin.zipSha256}`);
  }
  const matching = ev.versions.filter((v) => v.source === pin.catalogSource && v.version_label === pin.versionLabel);
  if (matching.length !== 1) {
    findings.push(`release: the catalog has ${matching.length} ${pin.catalogSource} version(s) labelled ${pin.versionLabel}`);
  } else if (!matching[0].is_active) {
    findings.push(`release: catalog version ${matching[0].id} (${pin.versionLabel}) is not the active ${pin.catalogSource} version`);
  }
  if (!ev.zipRows.length || fingerprint(ev.zipRows) !== fingerprint(ev.dbRows)) {
    const d = fingerprintDiff(ev.zipRows, ev.dbRows);
    findings.push(`release: the target database's ${pin.catalogSource} ${pin.versionLabel} revisions do not match the pinned zip `
      + `(${d.missing} missing, ${d.extra} extra, ${d.changed} changed dish(es))`);
  }
  return { findings, versionId: !findings.length && matching.length === 1 ? Number(matching[0].id) : null };
}
export const postWriteFindings = (before: number, after: { findings: string[]; versionId: number | null }): string[] =>
  after.versionId === before ? []
    : [`release changed during the import: version ${before} before, ${after.versionId ?? "none proven"} after`, ...after.findings];

const fileSha = (p: string) => (existsSync(p) ? sha256File(p) : null);
const memberSha = (zip: string, name: string): string | null => {
  try {
    return createHash("sha256").update(execFileSync("unzip", ["-p", zip, `*/${name}`],
      { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] })).digest("hex");
  } catch { return null; }
};
export function readReleaseFiles(ws: string, ledgerRoot = FDC_LEDGER_ROOT): Omit<ReleaseEvidence, "versions" | "dbRows"> {
  const zip = join(ws, FNDDS_RELEASE.zip), hasZip = existsSync(zip);
  const files = Object.fromEntries(Object.values(FNDDS_FILES).map((f) =>
    [f, [fileSha(join(ws, f)), hasZip ? memberSha(zip, basename(f)) : null] as [string | null, string | null]]));
  const ledger = readJson<Record<string, unknown>>(join(ledgerRoot, FNDDS_RELEASE.versionLabel, "checksums.json"));
  const raw = ledger?.[FNDDS_RELEASE.catalogSource];
  const zipRows = Object.values(FNDDS_FILES).every((f) => existsSync(join(ws, f))) ? readZipRows(join(ws, FNDDS_DIR)) : [];
  return { zipSha256: fileSha(zip), files, ledgerSha256: typeof raw === "string" ? raw : null, zipRows };
}
