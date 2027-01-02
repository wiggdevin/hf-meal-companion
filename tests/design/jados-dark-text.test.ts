import { describe, expect, it } from "vitest";
import { readText } from "./_helpers";
import { contrast, hexToRgb } from "./contrast-table";

const css = readText("app/jados.css");
const NAMED: Record<string, string> = { white: "#ffffff" };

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
  it("Community dark segment bar keeps light ink and 44px touch targets on white ground too", () => {
    const communityCss = readText("app/jados-community.css");
    expect(communityCss).not.toMatch(/html\[data-ground="white"\]\s+\.jados\s+\.communityRow\s+\.community-segment-btn/);
    const rule = /\.jados\s+\.communityRow\s+\.community-segment-btn\s*\{([^}]*)\}/.exec(communityCss)?.[1] ?? "";
    expect(rule).toContain("min-height: 44px");
    expect(rule).toContain("min-width: 44px");
    const alpha = /color:\s*rgb\(255 255 255 \/ (0?\.\d+)\)/.exec(rule)?.[1];
    expect(alpha).toBeTruthy();
    const a = Number(alpha);
    const barBg = hexToRgb("#20242e");
    const blended: [number, number, number] = [
      Math.round(255 * a + barBg[0] * (1 - a)),
      Math.round(255 * a + barBg[1] * (1 - a)),
      Math.round(255 * a + barBg[2] * (1 - a)),
    ];
    expect(contrast(blended, barBg)).toBeGreaterThanOrEqual(4.5);
  });
  it("ProgramBuilder dark review card scopes readable light text and >= 3:1 borders over --jados-panel", () => {
    const surfacesCss = readText("app/jados-surfaces.css");
    const panelHex = /--jados-panel:\s*(#[0-9a-f]{6})/i.exec(surfacesCss)?.[1] ?? "";
    expect(panelHex).toMatch(/^#[0-9a-f]{6}$/i);
    const panel = hexToRgb(panelHex);
    const trainCss = readText("app/jados-train.css");
    const card = /\.train-review-card\s*\{([^}]*)\}/.exec(trainCss)?.[1] ?? "";
    const mutedHex = /--color-muted:\s*(#[0-9a-f]{6})/i.exec(card)?.[1] ?? "";
    const hairlineAlpha = /--hairline-card:\s*rgb\(255 255 255 \/ (0?\.\d+)\)/.exec(card)?.[1] ?? "";
    expect(contrast(hexToRgb(mutedHex), panel)).toBeGreaterThanOrEqual(4.5);
    const ha = Number(hairlineAlpha);
    const hairlineRgb: [number, number, number] = [
      Math.round(255 * ha + panel[0] * (1 - ha)),
      Math.round(255 * ha + panel[1] * (1 - ha)),
      Math.round(255 * ha + panel[2] * (1 - ha)),
    ];
    expect(contrast(hairlineRgb, panel)).toBeGreaterThanOrEqual(3);
  });
});
