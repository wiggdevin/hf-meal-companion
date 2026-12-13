import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, hexToRgb } from "./contrast-table";

const css = readFileSync("app/jados.css", "utf8");
const NAMED: Record<string, string> = { white: "#ffffff" };

/** The last value `token` gets in the rules whose selector is exactly `selector`. */
function value(selector: string, token: string): string {
  let found = "";
  for (const [, name, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (name.replace(/\s+/g, "") !== selector.replace(/\s+/g, "")) continue;
    const hit = [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].filter((m) => m[1] === token).at(-1);
    if (hit) found = hit[2].trim();
  }
  return NAMED[found] ?? found;
}

const ratio = (ink: string, ground: string) => contrast(hexToRgb(ink), hexToRgb(ground));
const OLIVE = "html[data-look] .card-olive";
const BLACK = "html[data-look][data-ground=black]";

describe("words on the dark JADOS faces", () => {
  it("a call-to-action card's title reads on its near-black face", () => {
    const face = value("html[data-look] :is(.card-ink,.card-olive,.meal-card-in.matte)", "background");
    expect(ratio(value(OLIVE, "--color-on-primary"), face)).toBeGreaterThanOrEqual(4.5);
  });
  it("a quiet button's white words read on the tray, in that card and on the bare black page", () => {
    expect(ratio("#ffffff", value(OLIVE, "--color-fog"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio("#ffffff", value(BLACK, "--color-fog"))).toBeGreaterThanOrEqual(4.5);
  });
  it("a section title takes the page's text colour", () => {
    expect(value("html[data-look] .section-title", "color")).toBe("var(--color-text-primary)");
  });
});
