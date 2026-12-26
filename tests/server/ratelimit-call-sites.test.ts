/** Scale S2: static inventory of every `enforceRateLimit` call site in app/ and lib/. */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MODEL_PATH = path.join(ROOT, "lib/ai/call.ts");
const IMPORT = /(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const lastFn = (s: string, i: number) => [...s.slice(0, i).matchAll(/export (?:async )?function (\w+)\(/g)].map((h) => h[1]).pop();
const EXPENSIVE = [
  "app/api/coach/route.ts", "app/api/coach/transcribe/route.ts", "app/api/log/propose/route.ts", "app/api/plan/inspire/route.ts",
  "app/api/plan/document/route.ts", "app/api/plan/ideas/route.ts", "app/api/media/sign/route.ts", "app/api/export/route.ts",
  "app/api/foods/barcode/route.ts", "app/api/foods/facets/warm/route.ts", "app/api/health/ingest/route.ts",
  "app/api/sync/ops/route.ts", "app/api/log/commit/route.ts", "app/api/shopping/build/rank/route.ts",
];
const SINGLE_READ_GETS = [
  "app/api/constraints/route.ts GET", "app/api/constraints/review/route.ts GET", "app/api/foods/diet/route.ts GET",
  "app/api/proposals/route.ts GET", "app/api/sync/changes/route.ts GET", "app/api/warm/route.ts GET",
];
const REVIEWED_STATIC_KEYS = [
  'lib/server/places.ts "places:nominatim"', 'lib/server/places.ts "places:overpass"', 'lib/server/product-search.ts "products:shops"',
  'app/api/cron/food-recalls/route.ts "cron:food-recalls"',
  // Kroger counts the calls of the whole app in a day.
  'lib/server/kroger.ts "kroger:stores"', 'lib/server/kroger.ts "kroger:products"', 'lib/server/kroger.ts "kroger:cart"',
];
const appLibFiles = ["app", "lib"].flatMap((dir) => (readdirSync(path.join(ROOT, dir), { recursive: true }) as string[])
  .map((f) => path.join(dir, f)).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)));
const resolve = (from: string, spec: string): string | null => {
  const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2))
    : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]
    .find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
};
const reachingModel: Set<string> = (() => {
  const importers = new Map<string, Set<string>>(); const parsed = new Set<string>();
  for (const queue = appLibFiles.map((f) => path.join(ROOT, f)); queue.length; ) {
    const file = queue.pop()!;
    if (parsed.has(file)) continue;
    parsed.add(file);
    for (const m of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const next = resolve(file, m[1] ?? m[2]);
      if (!next) continue;
      importers.set(next, (importers.get(next) ?? new Set()).add(file));
      if (!parsed.has(next)) queue.push(next);
    }
  }
  const reached = new Set([MODEL_PATH]);
  for (const todo = [MODEL_PATH]; todo.length; ) {
    for (const imp of importers.get(todo.pop()!) ?? []) if (!reached.has(imp)) { reached.add(imp); todo.push(imp); }
  }
  return reached;
})();
const reachesModel = (file: string) => reachingModel.has(path.join(ROOT, file));
const topLevelArgs = (list: string): string[] => {
  const args: string[] = []; let depth = 0, cur = "";
  for (const ch of list) {
    depth += "([{".includes(ch) ? 1 : ")]}".includes(ch) ? -1 : 0;
    if (ch === "," && depth === 0) { args.push(cur.trim()); cur = ""; } else cur += ch;
  }
  return cur.trim() ? [...args, cur.trim()] : args;
};
const sites = appLibFiles.filter((f) => f !== "lib/server/ratelimit.ts").flatMap((file) => {
  const src = read(file);
  return [...src.matchAll(/enforceRateLimit\(([\s\S]*?)\);/g)].map((m) => {
    const a = m[1];
    const key = a.startsWith("`") ? a.slice(0, a.indexOf("`", 1) + 1)
      : a.startsWith('"') ? a.slice(0, a.indexOf('"', 1) + 1) : a.split(",")[0];
    return { file, line: src.slice(0, m.index).split("\n").length, key, call: m[0] };
  });
});
const files = [...new Set(sites.map((s) => s.file))];

describe("rate-limit call-site inventory (scale S2)", () => {
  it("keeps model-reaching and expensive routes guarded and fail closed", () => {
    expect(sites.length).toBeGreaterThan(80);
    const aiRoutes = files.filter(reachesModel);
    for (const f of ["app/api/coach/route.ts", "app/api/log/propose/route.ts", "app/api/plan/inspire/route.ts",
      "app/api/plan/document/route.ts", "app/api/coach/transcribe/route.ts"]) expect(aiRoutes).toContain(f);
    expect(aiRoutes.filter((f) => read(f).includes('"fail_open"'))).toEqual([]);
    for (const f of EXPENSIVE) { expect(files, f).toContain(f); expect(read(f), f).not.toContain('"fail_open"'); }
    const routes = (readdirSync(path.join(ROOT, "app"), { recursive: true }) as string[])
      .filter((f) => /(^|\/)route\.ts$/.test(f)).map((f) => path.join("app", f)).filter(reachesModel);
    expect(routes.length).toBeGreaterThan(15);
    const missing = routes.flatMap((file) => {
      const src = read(file);
      const hs = [...src.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)\(/g)];
      return hs.filter((h, i) => !/enforceRateLimit\(|await (limits|authorized|guarded|handle)\(/
        .test(src.slice(h.index, hs[i + 1]?.index ?? src.length))).map((h) => `${file} ${h[1]}`);
    });
    expect(missing).toEqual([]);
  });
  it("restricts fail_open, W047 instance guards, policy args, and static keys", () => {
    const found = appLibFiles.flatMap((f) => [...read(f).matchAll(/"fail_open"/g)].map((m) => `${f} ${lastFn(read(f), m.index)}`))
      .filter((s) => !s.startsWith("lib/server/ratelimit.ts"));
    expect([...new Set(found)].sort()).toEqual([...SINGLE_READ_GETS].sort());
    const allowed = ["app/api/constraints/review/route.ts", "app/api/constraints/route.ts", "app/api/foods/diet/route.ts"];
    for (const file of allowed) {
      const src = read(file); const start = src.indexOf("export async function GET(");
      const end = src.indexOf("export async function", start + 1); const body = src.slice(start, end === -1 ? src.length : end);
      expect(body, `${file} GET`).toMatch(/enforceInstanceRateLimit\(`[a-z:-]+:pre:ip:\$\{requestIp\(req\)\}`/);
      expect(body, `${file} GET`).toMatch(/enforceRateLimit\(`[a-z:-]+:\$\{userId\}`, \d+, \d+, "fail_open"\)/);
      expect(body, `${file} GET`).not.toMatch(/enforceRateLimit\(`[^`]*:ip:/);
    }
    const users = appLibFiles.filter((f) => f !== "lib/server/ratelimit.ts" && read(f).includes("enforceInstanceRateLimit(")).sort();
    expect(users).toEqual(allowed);
    for (const f of users) {
      const src = read(f);
      expect([...src.matchAll(/enforceInstanceRateLimit\(/g)].every((m) => lastFn(src, m.index) === "GET"), f).toBe(true);
    }
    const odd = sites.filter((s) => {
      const args = topLevelArgs(s.call.slice("enforceRateLimit(".length, -2));
      return args.length > 3 && !/^("fail_open"|"fail_closed"|failure)$/.test(args[3]);
    }).map((s) => `${s.file}:${s.line}`);
    expect(odd).toEqual([]);
    const isStatic = (k: string) => (k.startsWith('"') || k.startsWith("`")) && !k.includes("${");
    const reviewed = sites.filter((s) => isStatic(s.key) && REVIEWED_STATIC_KEYS.includes(`${s.file} ${s.key}`));
    expect(reviewed.map((s) => `${s.file} ${s.key}`).sort()).toEqual([...REVIEWED_STATIC_KEYS].sort());
    const statics = sites.filter((s) => isStatic(s.key) && !reviewed.includes(s)).map((s) => `${s.file}:${s.line} ${s.key}`);
    expect(statics.filter((s) => !/ ["`]jobs:[a-z-]+["`]$/.test(s))).toEqual([]);
    expect(statics.every((s) => s.startsWith("app/api/jobs/"))).toBe(true);
  });
});
