import { readFileSync } from "node:fs";
import { relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { lineOf, parseSource, ROOT, walkFiles } from "./_helpers";

/** One scroller per screen (DESIGN.md §Layout, PRD U6): vertical overscroll containment is overlay-only. */
const OVERLAYS: Record<string, { count: number; why: string }> = {
  "app/globals.css": { count: 1, why: "body: the page itself is the one scroller" },
  "app/jados-train.css": { count: 1, why: "Train's modal sheet body" },
  "components/Sheet.tsx": { count: 1, why: "modal pop-up sheet body" },
  "components/TimeWheelSheet.tsx": { count: 1, why: "picker wheel inside modal pop-up" },
  "components/ui/GlassSelect.module.css": { count: 1, why: "select open list overlay" },
  "components/coach/Transcript.tsx": { count: 1, why: "coach transcript full-screen scroller" },
  "components/shopping/ShopMode.tsx": { count: 1, why: "Shop mode full-screen dialog" },
  "components/cook/CookMode.tsx": { count: 1, why: "Cook mode full-screen dialog" },
  "components/dock/ChatOverlay.module.css": { count: 1, why: "chat overlay transcript" },
  "components/Onboarding/ConversationalOnboarding.module.css": { count: 1, why: "onboarding v2 full-screen shell" },
};
const RATCHET: Record<string, { count: number; why: string }> = {};
const CLASS = /(?:^|[\s:!])overscroll-(?:y-)?(?:contain|none)(?=$|[\s!])/g;
const STYLE_PROP = /^["']?overscrollBehavior(Y|Block)?["']?$/;
const CSS_DECL = /overscroll-behavior(-y|-block)?\s*:\s*([^;}]+)/g;

function containsY(value: string, axisProperty: boolean): boolean {
  const parts = value.replace(/!important/, "").trim().split(/\s+/);
  const y = axisProperty || parts.length === 1 ? parts[0] : parts[1];
  return y === "contain" || y === "none";
}

function cssOffenders(text: string): number[] {
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  return Array.from(plain.matchAll(CSS_DECL)).filter((m) => containsY(m[2], m[1] !== undefined))
    .map((m) => plain.slice(0, m.index).split("\n").length);
}

function tsOffenders(path: string, text: string): number[] {
  const source = parseSource(path, text), lines: number[] = [];
  (function visit(node: ts.Node) {
    const hits = (s: string) => { for (let n = [...s.matchAll(CLASS)].length; n > 0; n--) lines.push(lineOf(source, node)); };
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) hits(node.text);
    else if (ts.isTemplateExpression(node)) [node.head, ...node.templateSpans.map((s) => s.literal)].forEach((p) => hits(p.text));
    else if (ts.isPropertyAssignment(node) && STYLE_PROP.test(node.name.getText(source))) {
      const value = node.initializer.getText(source).replace(/["'`]/g, "");
      if (containsY(value, /Y|Block/.test(node.name.getText(source)))) lines.push(lineOf(source, node));
    }
    ts.forEachChild(node, visit);
  })(source);
  return lines;
}

describe("scroll ownership", () => {
  const found = new Map<string, number[]>();
  for (const path of walkFiles(["app", "components"], [".ts", ".tsx", ".css"], { skipTests: true })) {
    const text = readFileSync(path, "utf8");
    const lines = path.endsWith(".css") ? cssOffenders(text) : tsOffenders(path, text);
    if (lines.length) found.set(relative(ROOT, path), lines);
  }
  const allowed = (path: string) => (OVERLAYS[path]?.count ?? 0) + (RATCHET[path]?.count ?? 0);

  it("contains the vertical overscroll only in overlays that lock the page", () => {
    const extra = [...found.entries()].filter(([p, lines]) => lines.length > allowed(p))
      .map(([p, lines]) => `${p}: overscroll contained at lines ${lines.join(", ")} (allowed ${allowed(p)})`);
    expect(extra, "Inline content grows and the page scrolls; only a page-locking overlay may contain it").toEqual([]);
  });
  it("only ever shrinks its allowlists", () => {
    const stale = [...new Set([...Object.keys(OVERLAYS), ...Object.keys(RATCHET)])]
      .filter((p) => (found.get(p)?.length ?? 0) < allowed(p))
      .map((p) => `${p}: allowed ${allowed(p)}, now ${found.get(p)?.length ?? 0} — lower or remove its entry`);
    expect(stale).toEqual([]);
  });
  it("sees every form it guards, and lets a carousel keep its x axis", () => {
    for (const s of [`<div className="overflow-y-auto overscroll-contain" />`, `<div className={\`md:overscroll-y-none \${x}\`} />`,
      `<div style={{ overscrollBehavior: "contain" }} />`, `<div style={{ overscrollBehaviorY: "none" }} />`]) {
      expect(tsOffenders("a.tsx", s)).toHaveLength(1);
    }
    expect(cssOffenders(".a { overscroll-behavior: contain; } .b { overscroll-behavior: auto none; }")).toHaveLength(2);
    expect(cssOffenders(".a { overscroll-behavior-y: contain; }")).toHaveLength(1);
    for (const s of [`<div className="overflow-x-auto overscroll-x-contain snap-x" />`,
      `<div style={{ overscrollBehaviorX: "contain" }} />`]) expect(tsOffenders("a.tsx", s)).toEqual([]);
    expect(cssOffenders(".a { overscroll-behavior-x: contain; } .b { overscroll-behavior: contain auto; }")).toEqual([]);
  });
});
