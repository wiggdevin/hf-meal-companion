import { relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { lineOf, parseSource, ROOT, walkFiles } from "./_helpers";

/** JSX `style` objects and `CSSProperties` constants may not hardcode typography, colours or borders. */
const GUARDED = /^(fontSize|fontWeight|letterSpacing|color|border(Top|Right|Bottom|Left|Block|Inline)?(Start|End)?(Color|Width|Style)?)$/;
const ALLOWED: Record<string, string> = {
  "components/MealCardActions.tsx:color":
    "Clear and Delete labels blend from the fill colour to cream as the swipe travels (color-mix by drag strength).",
};

function offenders(path: string): string[] {
  const source = parseSource(path), objects = new Map<string, ts.ObjectLiteralExpression>();
  (function collect(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      let init: ts.Expression = node.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
      if (ts.isObjectLiteralExpression(init)) objects.set(node.name.text, init);
    }
    ts.forEachChild(node, collect);
  })(source);

  const found: string[] = [], seen = new Set<ts.Node>();
  function properties(obj: ts.ObjectLiteralExpression) {
    if (seen.has(obj)) return;
    seen.add(obj);
    for (const prop of obj.properties) {
      if (ts.isSpreadAssignment(prop)) { style(prop.expression); continue; }
      if (!prop.name) continue;
      const name = prop.name.getText(source).replace(/["']/g, "");
      if (GUARDED.test(name)) found.push(`${relative(ROOT, path)}:${lineOf(source, prop)}:${name}`);
    }
  }
  function style(expr: ts.Expression) {
    if (ts.isObjectLiteralExpression(expr)) properties(expr);
    else if (ts.isIdentifier(expr) && objects.has(expr.text)) properties(objects.get(expr.text)!);
    else if (ts.isConditionalExpression(expr)) { style(expr.whenTrue); style(expr.whenFalse); }
    else if (ts.isBinaryExpression(expr)) { style(expr.left); style(expr.right); }
    else if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) style(expr.expression);
  }
  (function visit(node: ts.Node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "style" && node.initializer
      && ts.isJsxExpression(node.initializer) && node.initializer.expression) style(node.initializer.expression);
    if (ts.isVariableDeclaration(node) && node.type && /CSSProperties/.test(node.type.getText(source)) && node.initializer) {
      style(node.initializer);
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

describe("inline styles", () => {
  const all = walkFiles(["app", "components"], [".ts", ".tsx"], { skipTests: true }).flatMap(offenders);
  const key = (hit: string) => { const [path, , prop] = hit.split(":"); return `${path}:${prop}`; };
  it("never set font size, weight, tracking, colour or borders in components", () => {
    expect(all.filter((hit) => !(key(hit) in ALLOWED))).toEqual([]);
  });
  it("keeps every allowlist entry in use", () => {
    const used = new Set(all.map(key));
    expect(Object.keys(ALLOWED).filter((entry) => !used.has(entry))).toEqual([]);
  });
});
