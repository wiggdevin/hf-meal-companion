import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { collectConsts, jsxAttr, lineOf, openingOf, parseSource, ROOT, walkFiles } from "./_helpers";

/** Button system ratchet (DESIGN.md §Buttons, PRD U4): outside components/ui, reject legacy button recipes. */
type Kind = "height-52" | "pill-in" | "class";
const ALLOWLIST: Record<string, { count: number; why: string }> = {
  "app/design/DesignGallery.tsx": { count: 1, why: "gallery: integrator" },
  "components/coach/editors/BarcodeDraftEditor.tsx": { count: 4, why: "stream D" },
  "components/coach/editors/CaptureDraftEditor.tsx": { count: 2, why: "stream D" },
  "components/coach/editors/EditorPill.tsx": { count: 1, why: "stream D" },
  "components/FavoritesStrip.tsx": { count: 1, why: "stream S" },
  "components/recipes-hub/PutInMeal.tsx": { count: 1, why: "stream T" },
  "components/Sheet.tsx": { count: 1, why: "stream T" },
  "components/ShoppingList.tsx": { count: 2, why: "stream S" },
  "components/ShoppingRow.tsx": { count: 1, why: "stream S" },
};
const BUTTON_TAGS = new Set(["button", "motion.button", "Button"]);
const BUTTON_CLASS = /(?:^|\s|:|!)btn-(?:ink|primary|secondary|tertiary|ghost|danger|icon)(?=$|\s|!)/;
const HEIGHT_52_CLASS = /(?:^|\s|:)!?h-\[52px\](?=$|\s|!)/;

function strings(node: ts.Node, consts: Map<string, ts.Expression>, seen = new Set<ts.Node>()): string[] {
  if (seen.has(node)) return [];
  seen.add(node);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.flatMap((s) => [...strings(s.expression, consts, seen), s.literal.text])];
  }
  if (ts.isIdentifier(node) && consts.has(node.text)) return strings(consts.get(node.text)!, consts, seen);
  const found: string[] = [];
  ts.forEachChild(node, (c) => { found.push(...strings(c, consts, seen)); });
  return found;
}

function sets52(node: ts.Node, consts: Map<string, ts.Expression>, seen = new Set<ts.Node>()): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (ts.isIdentifier(node) && consts.has(node.text)) return sets52(consts.get(node.text)!, consts, seen);
  if (ts.isPropertyAssignment(node) && /^["']?(height|minHeight)["']?$/.test(node.name.getText())) {
    if (["52", "52px"].includes(node.initializer.getText().replace(/["'`]/g, ""))) return true;
  }
  let hit = false;
  ts.forEachChild(node, (c) => { hit = hit || sets52(c, consts, seen); });
  return hit;
}

function offenders(path: string): { line: number; kind: Kind }[] {
  const source = parseSource(path), consts = collectConsts(source), found: { line: number; kind: Kind }[] = [];
  (function visit(node: ts.Node) {
    const push = (kind: Kind) => found.push({ line: lineOf(source, node), kind });
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && BUTTON_CLASS.test(node.text)
      && !ts.isImportDeclaration(node.parent)) push("class");
    if (ts.isTemplateExpression(node)) {
      for (const part of [node.head, ...node.templateSpans.map((s) => s.literal)]) if (BUTTON_CLASS.test(part.text)) push("class");
    }
    const el = openingOf(node);
    const tag = el?.tagName.getText(source);
    if (el && tag && BUTTON_TAGS.has(tag)) {
      const clsInit = jsxAttr(el, "className", source)?.initializer, style = jsxAttr(el, "style", source)?.initializer;
      const classes = clsInit ? strings(clsInit, consts).join(" ") : "";
      if (HEIGHT_52_CLASS.test(classes) || (style && sets52(style, consts))) push("height-52");
      if (/(?:^|\s)pill-in(?=$|\s)/.test(classes)) push("pill-in");
      if (tag !== "Button" && /(?:^|\s)well(?=$|\s)/.test(classes)) push("class");
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

describe("button system", () => {
  const counts = new Map<string, { line: number; kind: Kind }[]>();
  for (const path of walkFiles(["app", "components"], [".ts", ".tsx"], { skipTests: true, skipDir: /components\/ui$/ })) {
    const hits = offenders(path);
    if (hits.length) counts.set(relative(ROOT, path), hits);
  }
  const regenerated = () => [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([p, h]) => `  "${p}": { count: ${h.length}, why: ${JSON.stringify(ALLOWLIST[p]?.why ?? "TODO")} },`).join("\n");

  it("adds no hand-made button recipe outside components/ui", () => {
    const grown = [...counts.entries()].flatMap(([p, hits]) => {
      const allowed = ALLOWLIST[p]?.count ?? 0;
      return hits.length > allowed
        ? [`${p}: ${hits.length} legacy button usages (allowed ${allowed}) at ${hits.map((h) => `${h.line} ${h.kind}`).join(", ")}`] : [];
    });
    expect(grown, `Use components/ui/Button. The allowlist as it reads now:\n${regenerated()}`).toEqual([]);
  });
  it("holds each allowlist entry as a ceiling: fewer usages pass, more fail", () => {
    for (const [p, { count }] of Object.entries(ALLOWLIST)) {
      expect(Number.isInteger(count) && count > 0, `${p}: an allowance is a positive whole count`).toBe(true);
    }
  });
  it("recognises every legacy recipe it guards", () => {
    const sample = join(ROOT, "tests/design/fixtures/legacy-buttons.tsx");
    expect(offenders(sample).map((h) => h.kind).sort()).toEqual(["class", "class", "class", "height-52", "height-52", "pill-in"]);
  });
});

it("lets a full-width button give way beside another, so the last one stays on the screen", () => {
  const rule = readFileSync(join(ROOT, "app/globals.css"), "utf8").match(/\.btn-block \{([^}]*)\}/)?.[1];
  expect(rule).toMatch(/flex-shrink: 1;/);
});
