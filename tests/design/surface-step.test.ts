import { describe, expect, it } from "vitest";
import { GROUNDS } from "@/lib/design/grounds";
import { escapeRe, readText } from "./_helpers";
import { contrast, GLOBALS_CSS, gradient, hexToRgb, over, PANEL_ALPHA, SECTIONS, token, type Rgb } from "./contrast-table";

/** Surface contrast step (DESIGN.md §Elevation): stacked surfaces differ by >= 1.10:1 at every stop. */
const STEP = 1.1;
const CARD = gradient("card"), INSET = gradient("card-inset"), INK = gradient("matte"), INK_INSET = gradient("card-ink-inset");
const worst = (top: Rgb[], under: Rgb[]) => Math.min(...top.flatMap((a) => under.map((b) => contrast(a, b))));

describe("the contrast step between surfaces", () => {
  it("the lifted card steps off every tinted ground at every stop; on pure white its hairline does it", () => {
    for (const g of GROUNDS) {
      if (g.base.toLowerCase() !== "#ffffff") expect(worst(CARD, [hexToRgb(g.base)]), g.id).toBeGreaterThanOrEqual(STEP);
    }
    expect(contrast(token("border"), hexToRgb("#ffffff"))).toBeGreaterThanOrEqual(1.2);
  });
  it("the inset steps off the card, and the card steps off the inset", () => {
    expect(worst(INSET, CARD)).toBeGreaterThanOrEqual(STEP);
    expect(worst(CARD, INSET)).toBeGreaterThanOrEqual(STEP);
  });
  it("the ink card steps off every ground and the white card; its inset steps down off it", () => {
    for (const g of GROUNDS) expect(worst(INK, [hexToRgb(g.base)]), g.id).toBeGreaterThanOrEqual(STEP);
    for (const [a, b] of [[INK, CARD], [INK_INSET, INK], [INK, INK_INSET]]) expect(worst(a, b)).toBeGreaterThanOrEqual(STEP);
  });
  it("the olive panel steps off the card under it, in every section hue", () => {
    for (const [name, hue] of Object.entries(SECTIONS)) {
      const panel = CARD.map((stop) => over(hue, PANEL_ALPHA, stop));
      expect(Math.min(...CARD.map((stop, i) => contrast(stop, panel[i]))), name).toBeGreaterThanOrEqual(STEP);
    }
  });
  it("--grad-panel stays a literal copy of the card's stops", () => {
    expect(gradient("panel")).toEqual(CARD);
  });
  it("defines the card roles: hairline, padding and radius scales", () => {
    expect(GLOBALS_CSS).toMatch(/--hairline-card: rgb\(var\(--ink-rgb\) \/ 0\.08\);/);
    for (const [size, steps] of [["sm", 3], ["md", 4], ["lg", 5]] as const) {
      expect(GLOBALS_CSS).toContain(`--card-pad-${size}: calc(var(--spacing) * ${steps});`);
    }
    for (const [size, px] of [["sm", 16], ["md", 24], ["lg", 32]] as const) {
      expect(GLOBALS_CSS).toContain(`--card-radius-${size}: ${px}px;`);
    }
    expect(/\n\.surface \{([^}]*)\}/.exec(GLOBALS_CSS)![1]).toMatch(/border: 1px solid rgb\(var\(--ink-rgb\) \/ 0\.14\);/);
  });
});

describe("the guarded rule for legacy nested cards", () => {
  const exempt = escapeRe(":not(.matte, .meal-card-in, .matte-reset, .olive-panel, .card-olive)");
  const stepRule = (sel: string) => new RegExp(`${escapeRe(sel)}${exempt} \\{([^}]*)\\}`).exec(GLOBALS_CSS)?.[1] ?? "";

  it("gives a .surface inside a .surface the inset, and one inside that the card again", () => {
    const inset = stepRule("html[data-card-step] .surface :where(.surface)");
    for (const re of [/background: var\(--grad-card-inset\);/, /border-color: var\(--hairline-card\);/, /box-shadow: none;/]) {
      expect(inset).toMatch(re);
    }
    expect(stepRule("html[data-card-step] .surface .surface :where(.surface)")).toMatch(/background: var\(--grad-card\);/);
  });
  it("runs the same steps in charcoal inside an ink card: the ink inset, then the ink face", () => {
    const inset = stepRule("html[data-card-step] .surface.card-ink :where(.surface)");
    expect(inset).toMatch(/background: var\(--grad-card-ink-inset\);/);
    expect(inset).toMatch(/box-shadow: none;/);
    expect(stepRule("html[data-card-step] .surface.card-ink .surface :where(.surface)")).toMatch(/background: var\(--grad-matte\);/);
  });
  it("is switched on by data-card-step on <html> (app/layout.tsx)", () => {
    expect(readText("app/layout.tsx")).toMatch(/<html[^>]*\bdata-card-step=""/);
  });
});
