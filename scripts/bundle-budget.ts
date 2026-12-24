// Build job bundle gate (W079): checks gzipped first-load JS and total chunks vs scripts/perf-budget.json.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { gzipSync } from "node:zlib";

export type Budget = { firstLoadKb: number; totalKb: number };
export type RouteSize = { route: string; kb: number };
export type BudgetVerdict = { ok: boolean; routes: RouteSize[]; totalKb: number; errors: string[] };

// Next 16.5 writes the manifest as a script with string tables, no longer as one JSON literal. So run it
// the way Next does (`evalManifest`), and fail when the entry list is missing: a page must never pass as only the shared files.
type ClientManifest = { entryJSFiles?: Record<string, string[]> };
export function entryFiles(manifestSource: string): string[] {
  const scope: { __RSC_MANIFEST?: Record<string, ClientManifest> } = {};
  compileFunction(manifestSource, ["globalThis", "process"])(scope, { env: {} });
  const entries = Object.values(scope.__RSC_MANIFEST ?? {}).map((page) => page.entryJSFiles);
  if (!entries.length || entries.some((e) => !e)) throw new Error("not a client reference manifest");
  return [...new Set(entries.flatMap((e) => Object.values(e!).flat()))];
}

export function checkBudget(routes: RouteSize[], totalKb: number, budget: Budget): BudgetVerdict {
  const sorted = [...routes].sort((a, b) => b.kb - a.kb || a.route.localeCompare(b.route));
  const errors = sorted.length ? [] : ["no app routes found: did next build run?"];
  for (const r of sorted) if (r.kb > budget.firstLoadKb) errors.push(`${r.route}: ${r.kb} KB first load, budget ${budget.firstLoadKb} KB`);
  if (totalKb > budget.totalKb) errors.push(`all client chunks: ${totalKb} KB, budget ${budget.totalKb} KB`);
  return { ok: !errors.length, routes: sorted, totalKb, errors };
}

const walk = (dir: string, name: string): string[] => existsSync(dir)
  ? readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full, name) : d.name === name ? [full] : [];
  }) : [];
const kb = (bytes: number) => Math.round((bytes / 1024) * 10) / 10;

export function measure(nextDir: string): { routes: RouteSize[]; totalKb: number } {
  const gz = new Map<string, number>();
  const size = (f: string) => gz.get(f) ?? gz.set(f, gzipSync(readFileSync(path.join(nextDir, f))).length).get(f)!;
  const manifest = JSON.parse(readFileSync(path.join(nextDir, "build-manifest.json"), "utf8")) as { rootMainFiles?: string[] };
  const [root, appDir] = [manifest.rootMainFiles ?? [], path.join(nextDir, "server", "app")];
  const routes = walk(appDir, "page_client-reference-manifest.js").map((file) => {
    const files = new Set([...root, ...entryFiles(readFileSync(file, "utf8"))]);
    return { route: `/${path.relative(appDir, path.dirname(file)).split(path.sep).join("/")}`,
      kb: kb([...files].reduce((n, f) => n + size(f), 0)) };
  });
  const totalBytes = readdirSync(path.join(nextDir, "static", "chunks"), { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".js"))
    .reduce((n, d) => n + size(path.relative(nextDir, path.join(d.parentPath, d.name))), 0);
  return { routes, totalKb: kb(totalBytes) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const budget = JSON.parse(readFileSync(path.join(repo, "scripts", "perf-budget.json"), "utf8")).bundle as Budget;
  const v = checkBudget(...Object.values(measure(path.join(repo, ".next"))) as [RouteSize[], number], budget);
  for (const r of v.routes) console.log(`${String(r.kb).padStart(8)} KB  ${r.route}`);
  console.log(`${String(v.totalKb).padStart(8)} KB  (all client chunks)`);
  console.log(`budget: ${budget.firstLoadKb} KB per route, ${budget.totalKb} KB in all (gzipped)`);
  if (!v.ok) { for (const e of v.errors) console.error(`over budget: ${e}`); process.exit(1); }
}
