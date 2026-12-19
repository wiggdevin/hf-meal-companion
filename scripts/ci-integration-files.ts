// Select test files under tests/ that skip or reach SUPABASE_TEST_* through tests/ imports.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const [SKIP, DB_SETTINGS] = [/\b(?:skipIf|runIf)\(|\.skip\b|\bskip\(/, /SUPABASE_TEST_/];
const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
const EXTS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];

export function integrationTestFiles(root: string): string[] {
  const testsDir = path.join(root, "tests");
  const cache = new Map<string, string>();
  const read = (f: string) => cache.get(f) ?? cache.set(f, readFileSync(f, "utf8")).get(f)!;
  const resolve = (spec: string, from: string) => {
    const base = spec.startsWith("@/") ? path.join(root, spec.slice(2))
      : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
    return base ? EXTS.map((ext) => base + ext).find((f) => existsSync(f) && statSync(f).isFile()) ?? null : null;
  };
  const namesDb = (f: string, seen: Set<string>): boolean => {
    if (seen.has(f)) return false;
    seen.add(f);
    const src = read(f);
    return DB_SETTINGS.test(src) || [...src.matchAll(IMPORT)].some((m) => {
      const target = resolve(m[1], f);
      return !!target?.startsWith(testsDir + path.sep) && namesDb(target, seen);
    });
  };
  return readdirSync(testsDir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && /\.test\.tsx?$/.test(d.name))
    .map((d) => path.join(d.parentPath, d.name))
    .filter((f) => SKIP.test(read(f)) || namesDb(f, new Set()))
    .map((f) => path.relative(root, f)).sort();
}
