import { describe, expect, it } from "vitest";
import { blockAfter, readText } from "./_helpers";
import {
  allowedPairs, contrast, forbiddenPairs, glyphPairs, hexToRgb, markdownTable, MIN, noticePairs,
  resetValues, ROLES, SECTIONS, SURFACES, tagPairs,
} from "./contrast-table";

const show = (n: number) => Number(n.toFixed(2));

describe("WCAG contrast maths", () => {
  it("matches the published reference values", () => {
    expect(show(contrast(hexToRgb("#000000"), hexToRgb("#ffffff")))).toBe(21);
    expect(show(contrast(hexToRgb("#767676"), hexToRgb("#ffffff")))).toBe(4.54);
    expect(show(contrast(hexToRgb("#777"), hexToRgb("#fff")))).toBe(4.48);
  });
});

describe("the contrast table", () => {
  it("covers every surface and every section hue", () => {
    const surfaces = SURFACES.map((s) => s.id);
    for (const id of [
      "porcelain ground", "white card (.surface, sheets)", "tray (.well, trays)", "field", "sage wash",
      "amber wash", "tomato wash", "red wash", ".olive-panel on ivory", "ink fill (primary)", "charcoal matte",
      ".olive-panel in .matte", ".matte-reset tray", "plan header band", "plan header chip",
    ]) expect(surfaces).toContain(id);
    expect(Object.keys(SECTIONS).sort()).toEqual(["body", "coach", "foods", "settings", "today"]);
    expect(ROLES.length).toBeGreaterThan(20);
  });
  it("every allowed text role meets its threshold on every surface it may sit on", () => {
    expect([...allowedPairs(), ...glyphPairs(), ...noticePairs(), ...tagPairs()]
      .filter((p) => p.ratio < MIN[p.use])
      .map((p) => `${p.role} on ${p.surface}: ${show(p.ratio)}:1 < ${MIN[p.use]}:1 (${p.use})`)).toEqual([]);
  });
  it("checks the neutral Tag (the AI label) on every surface it rides on, light and matte", () => {
    expect(tagPairs().map((p) => p.surface)).toEqual([
      "neutral tag on white card", "neutral tag on tray", "neutral tag on field",
      "neutral tag on porcelain ground", "neutral tag on coach bubble", "neutral tag in the matte",
    ]);
  });
  it("every forbidden pair really fails, so the list stays true", () => {
    expect(forbiddenPairs().filter((p) => p.ratio >= MIN[p.use])
      .map((p) => `${p.role} on ${p.surface} passes at ${show(p.ratio)}:1 — drop it from the forbidden list`)).toEqual([]);
  });
  it("the protein card's panel text is ink, not cream (the 2026-10-04 bug)", () => {
    const panel = /\n\.olive-panel \{([^}]*)\}/.exec(readText("app/globals.css"))![1];
    expect(panel).toMatch(/color: var\(--color-text-primary\)/);
    expect(panel).not.toMatch(/on-olive/);
  });
  it("a chosen chip lies on the fill its own text is made for, on a dark card too", () => {
    expect(/\n\.chip-on \{([^}]*)\}/.exec(readText("app/globals.css"))![1]).toMatch(/background: var\(--color-selected\); color: var\(--color-on-selected\)/);
  });
  it("a choice that is not taken can be read on a dark card, on the white ground too", () => {
    const dark = blockAfter(readText("app/jados.css"), "\nhtml[data-look] :is(.card-ink,.matte,.card-olive) {"), hex = (name: string) => hexToRgb(new RegExp(`--color-${name}: (#[0-9a-f]{6})`).exec(dark)![1]);
    expect(contrast(hex("text-secondary"), hex("fog"))).toBeGreaterThanOrEqual(MIN.text);
  });
  it(".matte-reset and .notice map every text role back to its ink value", () => {
    for (const [role, light, reset] of resetValues()) expect(reset, role).toBe(light);
  });
  it("DESIGN.md §Contrast embeds the current table", () => {
    const embedded = /<!-- contrast-table:start -->\n([\s\S]*?)\n<!-- contrast-table:end -->/.exec(readText("DESIGN.md"))?.[1];
    expect(embedded, "regenerate with: npx tsx tests/design/print-contrast-table.ts").toBe(markdownTable());
  });
});
