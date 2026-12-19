// Guard docs/features.md and docs/architecture.md against stale backticked file paths (pnpm lint:docs).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const archOnly = args[0] === "--architecture";
const featuresFile = archOnly ? "" : (args[0] ?? "docs/features.md");
const PATH_RE = /`(@\/)?([\w./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|sql|py|sh|css|svg|json|md|yml|yaml))`/g;
const root = process.cwd();
const linesOf = (f: string) => readFileSync(path.resolve(root, f), "utf8").split("\n");

const found: string[] = [];
const labels: string[] = [];
if (!archOnly) {
  const rows = linesOf(featuresFile).flatMap((line, i) => {
    const c = line.startsWith("| F-") ? line.split("|").map((s) => s.trim()) : [];
    if (c.length < 8) return [];
    const paths = [...[c[2], c[3], c[6], c[7]].join(" ").matchAll(PATH_RE)].map((m) => m[2]);
    return [{ line: i + 1, id: c[1], disp: c[5].toLowerCase(), paths }];
  });
  if (!rows.length) { console.error(`${featuresFile}: no feature rows found — has the table shape changed?`); process.exit(1); }
  for (const r of rows) for (const p of r.paths) {
    const there = existsSync(path.join(root, p));
    if (r.disp === "planned" && there) found.push(`${featuresFile}:${r.line} ${r.id} reads "planned" but \`${p}\` exists.`);
    if (r.disp === "exists" && !there) found.push(`${featuresFile}:${r.line} ${r.id} reads "exists" but \`${p}\` does not.`);
  }
  labels.push(`${featuresFile}: ${rows.length} rows`);
}
if (archOnly || !args.length) {
  const file = archOnly ? (args[1] ?? path.join("docs", "architecture.md")) : path.join("docs", "architecture.md");
  linesOf(file).forEach((line, i) => {
    for (const m of line.matchAll(PATH_RE)) {
      if (!existsSync(path.join(root, m[2]))) found.push(`${file}:${i + 1} names \`${m[2]}\` but it does not exist.`);
    }
  });
  labels.push(`${file} paths`);
}
for (const p of found) console.error(p);
console.error(`${labels.join("; ")}, ${found.length} problem(s).`);
process.exit(found.length === 0 ? 0 : 1);
