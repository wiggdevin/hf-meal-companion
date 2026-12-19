import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { collectConsts, jsxAttr, lineOf, openingOf, parseSource, ROOT, walkFiles } from "./_helpers";

/**
 * WCAG contrast class scan (DESIGN.md §Contrast, contrast-table.ts): (1) `olive-panel` + `text-on-olive*`,
 * (2) `text-on-olive*` anywhere, (3) `text-on-primary/selected` on light surface, (4) `text-on-primary/selected`
 * with no fill in file, (5) gauge hue text or bare `.macro-*`, (6) light surface in `.matte` without `.matte-reset`.
 */
const SOURCE_ROOTS = ["app", "components"];
const ON_OLIVE = /^text-on-olive(-muted)?(\/.*)?$/;
const ON_FILL = /^text-on-(primary|selected)(\/.*)?$/;
const LIGHT_SURFACE = /^(well|surface|olive-panel|pill-in|sheet-surface|attached-sheet|logged-card-in|meal-card-in|chip-off|chip-idle|btn-ink|notice|bg-(fog|field|surface|paper|secondary|background|neutral|white|[a-z]+-wash)(\/.*)?|bg-\[var\(--color-(fog|field|surface|paper|ivory|beige|oat|cream)[a-z-]*\)\](\/.*)?)$/;
const MATTE_LIGHT_SURFACE = /^(well|surface|pill-in|sheet-surface|chip-off|chip-idle|bg-(fog|field|surface|paper|background|white)(\/.*)?|bg-\[var\(--color-(fog|field|surface|paper|ivory|beige|oat|cream)[a-z-]*\)\](\/.*)?)$/;
const FILL_MARKER = /(\bbg-(primary|selected|alert|red|red-ink|charcoal|well-dark|olive-[a-z-]+|sage-ink)\b|\bbtn-primary\b|\bbtn-icon\b|\bchip-on\b|\bday-lens\b|\bsegment-lens\b|\btab-pill\b|--grad-(ink|fab|produce)\b|--color-(primary|selected|alert)\b)/;
const GAUGE_TEXT = /^text-(gauge-[a-z-]+|yellow|orange|orange-warm|sage|green|sky|tangerine|signal|tertiary|clay)(\/.*)?$/;
const BARE_MACRO = /^macro-(kcal|protein|carbs|fat)$/;
const FILL_USE = /^(bg-current|fill-current|stroke-current|border-current)$/;
const ALLOWED: Record<string, string> = {};

function moduleFile(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2))
    : specifier.startsWith(".") ? resolve(dirname(from), specifier) : null;
  return base ? [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).find(existsSync) ?? null : null;
}

type Scope = { source: ts.SourceFile; consts: Map<string, ts.Expression>; imports: Map<string, string>; components: Map<string, string> };
const scopes = new Map<string, Scope>();
function scope(path: string): Scope {
  if (scopes.has(path)) return scopes.get(path)!;
  const source = parseSource(path);
  const imports = new Map<string, string>(), components = new Map<string, string>();
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const file = moduleFile(path, stmt.moduleSpecifier.text);
    const named = stmt.importClause?.namedBindings;
    if (file && named && ts.isNamedImports(named)) {
      for (const el of named.elements) { imports.set(el.name.text, file); components.set(el.name.text, file); }
    }
    if (file && stmt.importClause?.name) components.set(stmt.importClause.name.text, file);
  }
  return scopes.set(path, { source, consts: collectConsts(source), imports, components }).get(path)!;
}

type Emit = { choice: Map<string, boolean>; out: string[] } | null;
function walkExpr(node: ts.Expression, at: Scope, depth: number, onCond: (t: string) => void, emit: Emit): void {
  if (depth > 6) return;
  const add = (text: string) => emit?.out.push(...text.split(/\s+/).filter(Boolean));
  const pick = (cond: ts.Expression) => { const t = cond.getText(at.source); onCond(t); return emit?.choice.get(t) ?? false; };
  const sub = (expr: ts.Expression, d = depth + 1) => walkExpr(expr, at, d, onCond, emit);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return void add(node.text);
  if (ts.isTemplateExpression(node)) { add(node.head.text); node.templateSpans.forEach((s) => { sub(s.expression); add(s.literal.text); }); }
  else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
    || ts.isNonNullExpression(node)) sub(node.expression, depth);
  else if (ts.isConditionalExpression(node)) {
    const arm = pick(node.condition);
    if (!emit) { sub(node.whenTrue); sub(node.whenFalse); } else sub(arm ? node.whenTrue : node.whenFalse);
  } else if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { if (pick(node.left) || !emit) sub(node.right); }
    else { sub(node.left); sub(node.right); }
  } else if (ts.isCallExpression(node)) {
    node.arguments.forEach((a) => sub(a));
    if (ts.isPropertyAccessExpression(node.expression)) sub(node.expression.expression);
  } else if (ts.isArrayLiteralExpression(node)) node.elements.forEach((el) => sub(el as ts.Expression));
  else if (ts.isIdentifier(node)) {
    const local = at.consts.get(node.text);
    if (local) return sub(local);
    const file = at.imports.get(node.text), exported = file ? scope(file).consts.get(node.text) : undefined;
    if (file && exported) walkExpr(exported, scope(file), depth + 1, onCond, emit);
  } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const target = at.consts.get(node.expression.text);
    if (target && ts.isObjectLiteralExpression(target)) {
      for (const prop of target.properties) {
        if (ts.isPropertyAssignment(prop) && prop.name.getText(at.source) === node.name.text) sub(prop.initializer);
      }
    }
  }
}

function classSets(expr: ts.Expression, from: Scope): string[][] {
  const conds: string[] = [];
  walkExpr(expr, from, 0, (t) => { if (!conds.includes(t)) conds.push(t); }, null);
  const limited = conds.slice(0, 8), results: string[][] = [];
  for (let mask = 0; mask < 2 ** limited.length; mask++) {
    const choice = new Map(limited.map((t, i) => [t, Boolean(mask & (1 << i))])), out: string[] = [];
    walkExpr(expr, from, 0, () => {}, { choice, out });
    results.push(out);
  }
  return results;
}

function classesOf(el: ts.JsxOpeningLikeElement, at: Scope): string[][] {
  const init = jsxAttr(el, "className", at.source)?.initializer;
  if (!init) return [[]];
  if (ts.isStringLiteral(init)) return [init.text.split(/\s+/)];
  return ts.isJsxExpression(init) && init.expression ? classSets(init.expression, at) : [[]];
}

type Finding = { file: string; line: number; rule: string; classes: string };
function scanFile(path: string, matteFiles: ReadonlySet<string> = new Set()): Finding[] {
  const at = scope(path), file = relative(ROOT, path), findings: Finding[] = [];
  const hasFill = FILL_MARKER.test(at.source.getFullText())
    || Array.from(at.imports.values()).some((dep) => FILL_MARKER.test(readFileSync(dep, "utf8")));
  const report = (node: ts.Node, rule: string, classes: string[]) =>
    findings.push({ file, line: lineOf(at.source, node), rule, classes: classes.join(" ") });

  function visit(node: ts.Node, panelAbove: boolean, matteAbove: boolean) {
    let panelHere = panelAbove, matteHere = matteAbove;
    const opening = openingOf(node);
    if (opening) {
      const style = jsxAttr(opening, "style", at.source);
      const painted = Boolean(style && FILL_MARKER.test(style.getText(at.source)));
      const rawSets = classesOf(opening, at);
      const bareSets = rawSets.map((set) => set.map((c) => c.split(":").at(-1)!.replace(/^!|!$/g, "")));
      if (bareSets.some((b) => b.includes("matte-reset"))) matteHere = false;
      else if (bareSets.some((b) => b.includes("matte"))) matteHere = true;
      for (const [i, bare] of bareSets.entries()) {
        if (matteAbove && !bare.includes("matte") && !bare.includes("matte-reset")
          && bare.some((c) => MATTE_LIGHT_SURFACE.test(c))) {
          report(opening, "light surface inside .matte without .matte-reset", rawSets[i]);
        }
        const panel = bare.includes("olive-panel"), onFill = bare.some((c) => ON_FILL.test(c));
        if (bare.some((c) => ON_OLIVE.test(c))) {
          report(opening, (panel || panelAbove) ? "olive-panel + text-on-olive" : "text-on-olive outside the olive fill", rawSets[i]);
        }
        if (onFill && !painted && bare.some((c) => LIGHT_SURFACE.test(c))) report(opening, "text-on-primary on a light surface", rawSets[i]);
        if (onFill && !hasFill) report(opening, "text-on-primary with no primary fill in the file", rawSets[i]);
        if (bare.some((c) => GAUGE_TEXT.test(c))) report(opening, "gauge", rawSets[i]);
        if (bare.some((c) => BARE_MACRO.test(c)) && !bare.some((c) => FILL_USE.test(c))) report(opening, "gauge", rawSets[i]);
        panelHere ||= panel;
      }
    }
    ts.forEachChild(node, (child) => visit(child, panelHere, matteHere));
  }
  visit(at.source, false, matteFiles.has(path));
  return findings;
}

function definingFile(file: string, name: string, depth = 0): string {
  if (depth > 4 || file.endsWith(".tsx")) return file;
  for (const stmt of parseSource(file).statements) {
    if (!ts.isExportDeclaration(stmt) || !stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const target = moduleFile(file, stmt.moduleSpecifier.text), clause = stmt.exportClause;
    if (target && (!clause || (ts.isNamedExports(clause) && clause.elements.some((e) => e.name.text === name)))) {
      const found = definingFile(target, name, depth + 1);
      if (found.endsWith(".tsx")) return found;
    }
  }
  return file;
}

function matteScopedFiles(files: readonly string[]): Set<string> {
  const inside = new Set<string>(), queue: { file: string; root: string }[] = [];
  const renders = (path: string, startInMatte: boolean, found: (file: string) => void) => {
    const at = scope(path);
    const flags = (el: ts.JsxOpeningLikeElement) => {
      const sets = classesOf(el, at).map((set) => set.map((c) => c.split(":").at(-1)!));
      return { reset: sets.some((b) => b.includes("matte-reset")), matte: sets.some((b) => b.includes("matte")) };
    };
    let rootMatte = startInMatte;
    (function findRoot(node: ts.Node, underJsx: boolean) {
      const opening = openingOf(node);
      if (opening && !underJsx) { const f = flags(opening); if (f.matte && !f.reset) rootMatte = true; }
      ts.forEachChild(node, (c) => findRoot(c, underJsx || opening !== null));
    })(at.source, false);
    (function visit(node: ts.Node, inMatte: boolean, underJsx: boolean) {
      const opening = openingOf(node);
      let here = opening && !underJsx ? rootMatte : inMatte;
      if (opening) {
        const f = flags(opening);
        here = f.reset ? false : f.matte ? true : here;
        const file = ts.isIdentifier(opening.tagName) ? at.components.get(opening.tagName.text) : undefined;
        if (here && file && ts.isIdentifier(opening.tagName)) found(definingFile(file, opening.tagName.text));
      }
      ts.forEachChild(node, (c) => visit(c, here, underJsx || opening !== null));
    })(at.source, startInMatte, false);
  };
  const owned = (file: string, root: string) => {
    const folder = dirname(root);
    return SOURCE_ROOTS.some((name) => folder === join(ROOT, name)) ? dirname(file) === folder : file.startsWith(`${folder}/`);
  };
  const add = (root: string) => (file: string) => {
    if (inside.has(file) || !/\.tsx$/.test(file)) return;
    inside.add(file);
    if (owned(file, root)) queue.push({ file, root });
  };
  for (const file of files) renders(file, false, add(file));
  while (queue.length) { const next = queue.shift()!; renders(next.file, true, add(next.root)); }
  return inside;
}

describe("contrast scan", () => {
  const files = walkFiles(SOURCE_ROOTS, [".ts", ".tsx"], { skipTests: true });
  const matteFiles = matteScopedFiles(files);
  const findings = files.flatMap((file) => scanFile(file, matteFiles));
  const key = (f: Finding) => `${f.file}:${f.rule}`;

  it("finds no class combination known to fail contrast", () => {
    const unexpected = findings.filter((f) => !ALLOWED[key(f)]).map((f) => `${f.file}:${f.line} ${f.rule} — ${f.classes}`);
    expect([...new Set(unexpected)]).toEqual([]);
  });
  it("every allowlisted file still needs its entry", () => {
    const used = new Set(findings.map(key));
    expect(Object.keys(ALLOWED).filter((entry) => !used.has(entry))).toEqual([]);
  });
  it("catches the protein card bug and its cousins in a fixture", () => {
    const rules = scanFile(join(ROOT, "tests/design/fixtures/contrast-offenders.tsx")).map((f) => f.rule);
    for (const rule of ["olive-panel + text-on-olive", "text-on-olive outside the olive fill",
      "text-on-primary on a light surface", "text-on-primary with no primary fill in the file"]) expect(rules).toContain(rule);
    expect(rules.filter((rule) => rule === "gauge")).toHaveLength(2);
  });
  it("catches a light chip inside a .matte ancestor in ANOTHER file, including arbitrary bg-[var(--color-fog)]", () => {
    const shell = join(ROOT, "tests/design/fixtures/matte-shell.tsx");
    const chip = join(ROOT, "tests/design/fixtures/matte-chip.tsx");
    const scoped = matteScopedFiles([shell]);
    expect(scoped.has(chip)).toBe(true);
    expect(scanFile(chip, scoped).filter((f) => f.rule === "light surface inside .matte without .matte-reset")).toHaveLength(2);
    expect(scanFile(chip).map((f) => f.rule)).not.toContain("light surface inside .matte without .matte-reset");
  });
});
