/** Phase 19 R2 / §7: transitive read-only graph under lib/rebalance/ and direct-import + one-predicate checks on UI files. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const DEEP = ["lib/rebalance/panel-client.ts", "lib/rebalance/panel.ts", "lib/rebalance/copy.ts", "lib/rebalance/balance.ts",
  "lib/rebalance/classify.ts", "lib/rebalance/missed.ts", "lib/rebalance/intake.ts", "lib/plan/panel-slots.ts"];
const SHALLOW = ["components/today/RebalancePanel.tsx", "components/today/RebalancePanelFace.tsx", "lib/today/open-slot-card.ts"];
const FORBIDDEN = ["lib/plan-day-client", "lib/coach/actions/", "lib/log-commit-client", "lib/log-client", "lib/log-note-client",
  "lib/log-time-client", "lib/water-client", "lib/foods/prefs-client", "lib/health/weigh-in-client", "lib/sync/account-sync",
  "lib/sync/outbox", "lib/sync/idb", "lib/sync/plan-day-queue", "lib/sync/schedule-settings", "lib/sync/plan-days",
  "lib/sync/merge", "lib/sync/post-sync"];
const SAFE: Record<string, Set<string>> = {
  "lib/store": new Set(["loadStore", "getDay", "defaultStore", "defaultSettings", "getFoods"]),
  "lib/sync/client": new Set(["SYNCED_EVENT"]),
};
const baseOf = (file: string, spec: string) => (spec.startsWith("@/") ? spec.slice(2) : path.join(path.dirname(file), spec));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function importsOf(file: string) {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: { spec: string; names: string[]; typeOnly: boolean }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const b = n.importClause?.namedBindings;
      const names = b && ts.isNamedImports(b) ? b.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : [];
      found.push({ spec: n.moduleSpecifier.text, names, typeOnly: n.importClause?.isTypeOnly === true });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}
function check(file: string, imp: { spec: string; names: string[]; typeOnly: boolean }): string | null {
  if (imp.typeOnly) return null;
  const base = baseOf(file, imp.spec);
  if (FORBIDDEN.some((p) => base === p || base.startsWith(p))) return `${file} -> ${base}`;
  const unsafe = SAFE[base] ? imp.names.filter((n) => !SAFE[base].has(n)) : [];
  return unsafe.length ? `${file} -> ${base}: ${unsafe.join(", ")}` : null;
}
function graphFrom(entry: string) {
  const seen = new Set<string>(), offenders: string[] = [], queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const imp of importsOf(file)) {
      if (imp.typeOnly) continue;
      const off = check(file, imp);
      if (off) { offenders.push(off); continue; }
      const base = baseOf(file, imp.spec);
      if (SAFE[base] || (!imp.spec.startsWith("@/") && !imp.spec.startsWith("."))) continue;
      const res = [".ts", ".tsx", "/index.ts", "/index.tsx"].map((ext) => base + ext).find((c) => existsSync(path.join(ROOT, c)));
      if (res && !seen.has(res)) queue.push(res);
    }
  }
  return { seen, offenders };
}

describe("rebalance panel: read-only import graph and one predicate", () => {
  it("imports no writer transitively under lib/rebalance/, covers all files, and keeps UI free of direct writers", () => {
    for (const e of [...DEEP, ...SHALLOW]) expect(existsSync(path.join(ROOT, e)), `${e} should exist`).toBe(true);
    expect(DEEP.flatMap((e) => graphFrom(e).offenders)).toEqual([]);
    expect(graphFrom("lib/rebalance/panel-client.ts").seen.size).toBeGreaterThan(5);
    const files = readdirSync(path.join(ROOT, "lib/rebalance")).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"));
    for (const n of files) expect(DEEP).toContain(`lib/rebalance/${n}`);
    expect(SHALLOW.flatMap((f) => importsOf(f).map((i) => check(f, i)).filter((o): o is string => !!o))).toEqual([]);
  }, 20_000);

  it("keeps kcal-vs-target decisions inside classifyDay/dayBalance, never UI files", () => {
    const K = "(kcal|Kcal|recorded|planned|left|consumed)", T = "(target|Target|\\bT\\b|toleranceFor|tolerance)";
    const compare = new RegExp(`${K}[^;\\n]*[<>]=?[^;\\n]*${T}|${T}[^;\\n]*[<>]=?[^;\\n]*${K}`);
    for (const file of SHALLOW) {
      const code = strip(read(file));
      expect({ file, lines: code.split("\n").filter((l) => compare.test(l.replace(/=>/g, " arrow "))) }).toEqual({ file, lines: [] });
      expect({ file, tolerance: /toleranceFor|BALANCE_TOLERANCE/.test(code) }).toEqual({ file, tolerance: false });
    }
    const client = read("lib/rebalance/panel-client.ts");
    expect(/import\s*{[^}]*\bclassifyDay\b[^}]*}\s*from\s*"\.\/classify"/.test(client)).toBe(true);
    expect(/import\s*{[^}]*\bdayBalance\b[^}]*}\s*from\s*"\.\/balance"/.test(client)).toBe(true);
  });
});
