import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import ts from "typescript";

const META_ROOT = import.meta.url.startsWith("file:") ? new URL("../../", import.meta.url).pathname : "";
export const ROOT = META_ROOT && existsSync(join(META_ROOT, "package.json")) ? META_ROOT : process.cwd();
export const readText = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
export const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function walkFiles(
  dirs: readonly string[],
  exts: readonly string[],
  opts: { skipTests?: boolean; skipDir?: RegExp } = {},
): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return opts.skipDir?.test(path) ? [] : walk(path);
      return exts.includes(extname(path)) && (!opts.skipTests || !/\.test\.tsx?$/.test(path)) ? [path] : [];
    });
  return dirs.flatMap((dir) => walk(join(ROOT, dir)));
}

export function parseSource(path: string, text = readFileSync(path, "utf8")): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

export const lineOf = (source: ts.SourceFile, node: ts.Node): number =>
  source.getLineAndCharacterOfPosition(node.getStart()).line + 1;

export const openingOf = (node: ts.Node): ts.JsxOpeningLikeElement | null =>
  ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;

export const jsxAttr = (el: ts.JsxOpeningLikeElement, name: string, source: ts.SourceFile): ts.JsxAttribute | undefined =>
  el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === name);

export function collectConsts(source: ts.SourceFile): Map<string, ts.Expression> {
  const found = new Map<string, ts.Expression>();
  (function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      found.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

export function classNameValues(path: string): string[] {
  const source = parseSource(path);
  const values: string[] = [];
  (function visit(node: ts.Node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "className" && node.initializer) {
      values.push(node.initializer.getText(source).replace(/["'`{}]/g, " "));
    }
    ts.forEachChild(node, visit);
  })(source);
  return values;
}

/** Declarations of the first `{...}` block after `marker`. */
export function blockAfter(css: string, marker: string): string {
  const at = css.indexOf(marker);
  if (at < 0) throw new Error(`marker not found: ${marker}`);
  const open = css.indexOf("{", at);
  return css.slice(open + 1, css.indexOf("}", open));
}
