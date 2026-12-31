import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const FORBIDDEN = ["lib/server/", "lib/foods/facets", "lib/coach/suggest-policy", "lib/ai/payloads"];
const baseOf = (file: string, spec: string) => (spec.startsWith("@/") ? spec.slice(2) : path.join(path.dirname(file), spec));

function moduleSpecifiers(file: string, source: string): string[] {
  const specs: string[] = [];
  const visit = (node: ts.Node) => {
    const mod = (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly)
      || (ts.isExportDeclaration(node) && !node.isTypeOnly) ? node.moduleSpecifier : undefined;
    if (mod && ts.isStringLiteral(mod)) specs.push(mod.text);
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) specs.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return specs;
}

function graphFrom(...entries: string[]): { seen: Set<string>; offenders: string[] } {
  const [seen, offenders] = [new Set<string>(), [] as string[]];
  for (const queue = [...entries]; queue.length > 0;) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of moduleSpecifiers(file, readFileSync(path.join(ROOT, file), "utf8"))) {
      if (!spec.startsWith("@/") && !spec.startsWith(".")) continue;
      const base = baseOf(file, spec);
      if (FORBIDDEN.some((p) => base === p || base.startsWith(p))) offenders.push(`${file} -> ${base}`);
      const hit = [".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => `${base}${e}`).find((c) => existsSync(path.join(ROOT, c)));
      if (hit && !seen.has(hit)) queue.push(hit);
    }
  }
  return { seen, offenders };
}

const clientModules = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const abs = path.join(dir, entry.name);
  if (entry.isDirectory()) return clientModules(abs);
  return /\.tsx?$/.test(entry.name) && /^"use client";/m.test(readFileSync(abs, "utf8")) ? [path.relative(ROOT, abs)] : [];
});

describe("coach client import boundaries", () => {
  it("keeps every use-client coach module out of server recipe evidence and the questions for the model", () => {
    const entries = clientModules(path.join(ROOT, "lib/coach"));
    expect(entries).toContain("lib/coach/apply-entries.ts");
    expect(graphFrom("lib/coach/apply-client.ts").seen.size).toBeGreaterThan(10);
    expect(entries.flatMap((entry) => graphFrom(entry).offenders)).toEqual([]);
  }, 20_000);

  it("gives the phone the cards of the coach's changes, and not their forms, checks and claims", () => {
    const { seen } = graphFrom(...["app", "components", "lib"].flatMap((dir) => clientModules(path.join(ROOT, dir))));
    expect([...seen].filter((file) => file.startsWith("lib/coach/actions/")).map((file) => path.basename(file, ".ts")).sort())
      .toEqual(["apply", "cards", "confirm", "copy", "fields", "shared"]);
  }, 60_000);
});
