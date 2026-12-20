/** §8.4 card-reachability gate: static value-import graph from Next.js route entries + manifest state assertions. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { CARD_MANIFEST, CARD_MANIFEST_SHARDS, type CardManifestEntry } from "./manifest";

const ROOT = path.resolve(__dirname, "../..");
const RESOLUTIONS = [".tsx", ".ts", "/index.tsx", "/index.ts"];
const CANDIDATE = /(Card|Panel|Section|Prompt|Warning|Rings|Grid|DayStrip|LoggedExtras|AvoidRules|MyFoods|RecipesSection|.*Sheet)\.tsx$/;
const ROUTE_ENTRIES = new Set(["page", "layout", "template", "default", "error", "loading", "not-found"]);
const TITLE_CALLEES = new Set(["it", "test", "describe"]);
const parseSrc = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
    }
  };
  ["app", "components", "lib"].forEach(walk);
  return out;
}

const isRouteEntry = (f: string) => f.startsWith("app/") && f.endsWith(".tsx") && ROUTE_ENTRIES.has(path.posix.basename(f, ".tsx"));

function isValueEdge(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isImportDeclaration(node)) {
    const c = node.importClause;
    if (!c) return true;
    if (c.isTypeOnly) return false;
    return c.namedBindings && ts.isNamedImports(c.namedBindings) && !c.name ? c.namedBindings.elements.some((e) => !e.isTypeOnly) : true;
  }
  if (node.isTypeOnly) return false;
  return node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.some((e) => !e.isTypeOnly) : true;
}

function buildGraph() {
  const files = sourceFiles();
  const set = new Set(files);
  const resolve = (spec: string, from: string) => {
    const base = spec.startsWith("@/") ? spec.slice(2)
      : spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)) : null;
    return base ? RESOLUTIONS.map((s) => base + s).find((p) => set.has(p)) ?? (set.has(base) ? base : null) : null;
  };
  const importsOf = (file: string) => {
    const edges = new Set<string>();
    const add = (lit: ts.Expression | undefined) => {
      if (lit && ts.isStringLiteral(lit)) { const t = resolve(lit.text, file); if (t) edges.add(t); }
    };
    const visit = (n: ts.Node) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && isValueEdge(n)) add(n.moduleSpecifier);
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) add(n.arguments[0]);
      ts.forEachChild(n, visit);
    };
    visit(parseSrc(file, readFileSync(path.join(ROOT, file), "utf8")));
    return [...edges];
  };
  const edges = new Map(files.map((f) => [f, importsOf(f)]));
  const roots = files.filter(isRouteEntry);
  const reachable = new Set(roots);
  for (const stack = [...roots]; stack.length;) {
    for (const next of edges.get(stack.pop()!) ?? []) if (!reachable.has(next)) { reachable.add(next); stack.push(next); }
  }
  return { files, set, roots, reachable, candidates: files.filter((f) => CANDIDATE.test(f)) };
}

const headChain = (expr: ts.Expression): string | null => {
  if (ts.isIdentifier(expr)) return expr.text;
  if (!ts.isPropertyAccessExpression(expr)) return null;
  const base = headChain(expr.expression);
  return base === null ? null : `${base}.${expr.name.text}`;
};
const collectStrings = (n: ts.Node, out: string[]) => {
  if (ts.isStringLiteralLike(n) || n.kind === ts.SyntaxKind.TemplateHead
    || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail) out.push((n as ts.LiteralLikeNode).text);
  ts.forEachChild(n, (c) => collectStrings(c, out));
};
const titleCache = new Map<string, string[]>();
function titles(spec: string): string[] {
  if (titleCache.has(spec)) return titleCache.get(spec)!;
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const chain = headChain(n.expression);
      if (chain !== null && TITLE_CALLEES.has(chain.split(".")[0])) {
        if (chain.endsWith(".each")) n.arguments.forEach((a) => collectStrings(a, out));
        else if (n.arguments[0]) collectStrings(n.arguments[0], out);
      } else if (ts.isCallExpression(n.expression)) {
        const inner = headChain(n.expression.expression);
        if (inner !== null && TITLE_CALLEES.has(inner.split(".")[0]) && inner.endsWith(".each") && n.arguments[0]) {
          collectStrings(n.arguments[0], out);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(parseSrc(spec, readFileSync(path.join(ROOT, spec), "utf8")));
  titleCache.set(spec, out);
  return out;
}
const namesState = (spec: string, state: string) => {
  const pat = new RegExp(`(^|\\W)${state.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`, "i");
  return titles(spec).some((t) => pat.test(t.replace(/\s+/g, " ")));
};

const started = Date.now();
const graph = buildGraph();
const elapsedMs = Date.now() - started;
const manifestPaths = new Set(CARD_MANIFEST.map((e) => e.path));
const SHARD_FILES = readdirSync(path.join(__dirname, "manifest")).filter((n) => n.endsWith(".ts")).map((n) => `manifest/${n}`);

describe("the card import graph", () => {
  it("starts from every route file and reaches the app's own modules", () => {
    expect(graph.roots.length).toBeGreaterThan(0);
    expect(graph.roots.every(isRouteEntry)).toBe(true);
    expect(graph.roots).not.toContain("app/coach/CoachScreen.tsx");
    expect(graph.reachable.size).toBeGreaterThan(graph.roots.length);
    expect(graph.reachable.has("components/SlotCard.tsx")).toBe(true);
    expect(graph.reachable.has("app/coach/CoachScreen.tsx")).toBe(true);
  });
  it("finds the candidate cards the pattern names", () => { expect(graph.candidates.length).toBeGreaterThan(20); });
  it.each(graph.candidates)("%s is reachable from a route", (c) => { expect(graph.reachable.has(c)).toBe(true); });
  // Inline array so `titles()` reads each deleted card name directly out of the `.each` call.
  it.each(["components/EstimatorCard.tsx", "components/BodyDataCard.tsx", "components/ScaleWarning.tsx", "components/WeekGrid.tsx"])(
    "%s is absent, not merely unmounted", (deleted) => { expect(graph.set.has(deleted)).toBe(false); });
});

describe.skipIf(process.env.PERF !== "1")("the card import graph (perf)", () => {
  it("builds offline and inside the five-second budget", () => { expect(elapsedMs).toBeLessThan(5_000); });
});

describe("a type-only edge is not a mount", () => {
  const edge = (s: string) => isValueEdge(parseSrc("x.ts", s).statements[0] as ts.ImportDeclaration | ts.ExportDeclaration);
  it("ignores type-only edges and keeps runtime edges", () => {
    for (const s of ['import type { A } from "./a";', 'import { type A, type B } from "./a";',
      'export type { A } from "./a";', 'export { type A } from "./a";']) expect(edge(s)).toBe(false);
    for (const s of ['import "./a";', 'import A from "./a";', 'import A, { type B } from "./a";',
      'import { type A, b } from "./a";', 'export * from "./a";', 'export { a } from "./a";']) expect(edge(s)).toBe(true);
  });
});

describe("a titled assertion, not a mention", () => {
  it("reads plain titles, `.each` cases, and matches whole words only", () => {
    const found = titles("tests/cards/inventory.test.ts");
    expect(found).toContain("%s is reachable from a route");
    expect(found).toContain("components/EstimatorCard.tsx");
    expect(namesState("tests/cards/inventory.test.ts", "reachable")).toBe(true);
    expect(namesState("tests/cards/inventory.test.ts", "achabl")).toBe(false);
  });
});

describe("the card manifest", () => {
  it.each(graph.candidates)("%s has a manifest entry", (c) => { expect(manifestPaths.has(c)).toBe(true); });
  it("aggregates every shard file, has no wildcards, and names each card once", () => {
    expect(SHARD_FILES.length).toBeGreaterThan(0);
    expect(Object.keys(CARD_MANIFEST_SHARDS).sort()).toEqual(SHARD_FILES.map((f) => path.basename(f, ".ts")).sort());
    expect(CARD_MANIFEST).toEqual(Object.values(CARD_MANIFEST_SHARDS).flat());
    for (const file of ["manifest.ts", ...SHARD_FILES]) {
      for (const lit of readFileSync(path.join(__dirname, file), "utf8").match(/"[^"\n]*"/g) ?? []) expect(lit, file).not.toContain("*");
    }
    expect(CARD_MANIFEST.some((e) => e.path.includes("*"))).toBe(false);
    for (const e of CARD_MANIFEST) expect(Object.keys(e).sort()).toEqual(["card", "path", "renderTest", "states"]);
    const keys = CARD_MANIFEST.map((e) => `${e.path}#${e.card}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it.each(CARD_MANIFEST.map((e): [string, CardManifestEntry] => [e.path, e]))(
    "%s is in the tree, reachable, and names its states and spec", (_p, e) => {
      expect(graph.set.has(e.path) && graph.reachable.has(e.path)).toBe(true);
      expect(e.card.trim().length > 0 && e.states.length > 0 && e.states.every((s) => s.trim().length > 0)).toBe(true);
      expect(new Set(e.states).size).toBe(e.states.length);
      expect(e.renderTest).toMatch(/\.test\.tsx?$/);
    });
  it.each(CARD_MANIFEST.flatMap((e) => e.states.map((s): [string, string, string] => [e.card, s, e.renderTest])))(
    "%s's %s state is asserted under a title in %s", (_c, state, spec) => { expect(namesState(spec, state)).toBe(true); });
});
