// Integration job skip-ceiling gate (W040): fails above ceiling or on any PG_BIN skip.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { integrationTestFiles } from "./ci-integration-files";
import { errMsg } from "./_root-a-cli";

export type ReportTest = { status: string; fullName?: string; title?: string };
export type ReportFile = { name: string; assertionResults: ReportTest[] };
export type Report = { numTotalTests?: number; testResults?: ReportFile[] };
export type SkipVerdict = { ok: boolean; total: number; skipped: number; byFile: Map<string, string[]>; errors: string[] };
const RAN = new Set(["passed", "failed"]);
export function checkSkips(report: Report, ceiling: number, pgFiles: ReadonlySet<string>, root: string): SkipVerdict {
  const [errors, byFile]: [string[], Map<string, string[]>] = [[], new Map()];
  const files = Array.isArray(report.testResults) ? report.testResults : [];
  let total = 0;
  for (const file of files) for (const t of file.assertionResults ?? []) {
    total += 1;
    if (RAN.has(t.status)) continue;
    const rel = path.relative(root, file.name);
    byFile.set(rel, [...(byFile.get(rel) ?? []), t.fullName ?? t.title ?? "(unnamed)"]);
  }
  const skipped = [...byFile.values()].reduce((s, n) => s + n.length, 0);
  if (!total) errors.push("the report holds no tests");
  if (report.numTotalTests !== undefined && report.numTotalTests !== total) {
    errors.push(`the report lists ${total} tests but counts ${report.numTotalTests}`);
  }
  if (!Number.isInteger(ceiling) || ceiling < 0) errors.push(`invalid ceiling ${ceiling}`);
  if (skipped > ceiling) errors.push(`${skipped} tests skipped, above the ceiling of ${ceiling}`);
  for (const f of pgFiles) {
    const names = byFile.get(f);
    if (names) errors.push(`${f}: ${names.length} tests skipped in a throwaway-Postgres suite (PG_BIN or the database missing)`);
    else if (!files.some((r) => path.relative(root, r.name) === f)) errors.push(`${f}: not in the report`);
  }
  return { ok: !errors.length, total, skipped, byFile, errors };
}
export const pgSuites = (root: string, files: readonly string[]): Set<string> =>
  new Set(files.filter((f) => /\bPG_BIN\b/.test(readFileSync(path.join(root, f), "utf8"))));
export const readCeiling = (root: string): number => {
  const { ceiling } = JSON.parse(readFileSync(path.join(root, "scripts", "ci-skip-ceiling.json"), "utf8")) as { ceiling?: unknown };
  if (typeof ceiling !== "number") throw new Error("scripts/ci-skip-ceiling.json: ceiling is not a number");
  return ceiling;
};
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const [root, reportPath] = [process.cwd(), process.argv[2]];
    if (!reportPath || !existsSync(reportPath)) throw new Error(`no Vitest JSON report at ${reportPath ?? "(none)"}`);
    const v = checkSkips(JSON.parse(readFileSync(reportPath, "utf8")) as Report,
      readCeiling(root), pgSuites(root, integrationTestFiles(root)), root);
    console.log(`Skipped ${v.skipped} of ${v.total} tests:`);
    for (const [f, names] of [...v.byFile].sort(([a], [b]) => a.localeCompare(b))) {
      console.log(`  ${f} (${names.length})\n${names.map((n) => `    - ${n}`).join("\n")}`);
    }
    for (const e of v.errors) console.error(`::error::${e}`);
    if (!v.ok) process.exit(1);
  } catch (e) { console.error(`::error::${errMsg(e)}`); process.exit(1); }
}
