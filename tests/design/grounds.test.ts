import { describe, expect, it } from "vitest";
import { DEFAULT_GROUND, GROUNDS, isGroundId, toGroundId } from "@/lib/design/grounds";
import { GROUND_BOOT_SCRIPT } from "@/lib/design/ground-boot";
import { THEME_COLOR, themeColorFor } from "@/lib/design/theme-color";
import { contrast, GLOBALS_CSS, gradient, hexToRgb, MIN, ROLES, token } from "./contrast-table";

const triple = (hex: string) => hexToRgb(hex).join(" ");
const lightRoles = ROLES.filter((r) => r.scope === "light" && r.id !== "text-text-faint");
const blackBlock = /html\[data-ground="black"\] \{([^}]*)\}/.exec(GLOBALS_CSS)?.[1] ?? "";
const blackRole = (name: string) => {
  const m = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(blackBlock);
  if (!m) throw new Error(`black ground has no --color-${name}`);
  return hexToRgb(m[1]);
};

describe("selectable grounds (DESIGN.md §Grounds)", () => {
  it("offers White and Black, Black by default and White equal to the light tokens", () => {
    expect(GROUNDS.map((g) => g.id)).toEqual(["white", "black"]);
    expect(GROUNDS.map((g) => g.base)).toEqual(["#ffffff", "#000000"]);
    expect(DEFAULT_GROUND).toBe("black");
    expect(hexToRgb(GROUNDS[0].base)).toEqual(token("paper"));
    expect(hexToRgb(GROUNDS[0].base)).toEqual(token("background"));
    expect(THEME_COLOR).toBe(GROUNDS[1].base);
    expect(isGroundId("black")).toBe(true);
    expect(isGroundId("neon")).toBe(false);
  });
  it("a stored four-ground id still reads: oat, sage and clay are White, mist is Black", () => {
    for (const [raw, expected] of [["oat", "white"], ["sage", "white"], ["clay", "white"],
      ["mist", "black"], ["black", "black"], ["neon", null], [undefined, null]] as const) {
      expect(toGroundId(raw)).toBe(expected);
    }
  });
  it("the browser chrome colour follows the ground", () => {
    for (const g of GROUNDS) expect(themeColorFor(g.id)).toBe(g.base);
  });
  it("the pre-paint script knows every ground's chrome colour and the legacy ids", () => {
    for (const g of GROUNDS) expect(GROUND_BOOT_SCRIPT).toContain(`"${g.id}":"${g.base}"`);
    expect(GROUND_BOOT_SCRIPT).toContain('"mist":"black"');
    expect(GROUND_BOOT_SCRIPT).toContain('"oat":"white"');
  });
  it("globals.css writes the same colours as grounds.ts", () => {
    for (const g of GROUNDS.slice(1)) {
      const rule = new RegExp(`html\\[data-ground="${g.id}"\\] \\{([^}]*)\\}`).exec(GLOBALS_CSS)?.[1] ?? "";
      for (const line of [`--color-paper: ${g.base};`, `--color-background: ${g.base};`,
        `--ground-lift-rgb: ${triple(g.lift)};`, `--ground-shade-rgb: ${triple(g.shade)};`]) expect(rule, g.id).toContain(line);
    }
    const root = /--ground-lift-rgb: ([\d ]+);\s*--ground-shade-rgb: ([\d ]+);/.exec(GLOBALS_CSS)!;
    expect([root[1], root[2]]).toEqual([triple(GROUNDS[0].lift), triple(GROUNDS[0].shade)]);
    for (const g of GROUNDS) expect(GLOBALS_CSS).toContain(`.ground-swatch-${g.id} {`);
  });
  it("both grounds are flat: no lift and no shade colour apart from the base", () => {
    for (const g of GROUNDS) expect([g.lift, g.shade]).toEqual([g.base, g.base]);
  });
  it("every light text role that may sit on the page meets its threshold on White", () => {
    const white = hexToRgb(GROUNDS[0].base);
    expect(lightRoles.flatMap((r) => {
      const ratio = contrast(r.color, white);
      return ratio < MIN[r.use] ? [`${r.id} on white: ${ratio.toFixed(2)}:1 < ${MIN[r.use]}`] : [];
    })).toEqual([]);
  });
  it("the bare-page text roles on Black meet their thresholds", () => {
    const black = hexToRgb(GROUNDS[1].base);
    const roles: [string, number][] = [
      ["text-primary", MIN.text], ["text-secondary", MIN.text], ["text-muted", MIN.text],
      ["charcoal", MIN.text], ["graphite", MIN.text], ["muted", MIN.text], ["icon", MIN.icon],
    ];
    expect(roles.flatMap(([name, min]) => {
      const ratio = contrast(blackRole(name), black);
      return ratio < min ? [`${name} on black: ${ratio.toFixed(2)}:1 < ${min}`] : [];
    })).toEqual([]);
  });
  it("the card is separated from the White ground by its hairline, and steps off Black (DESIGN.md §Elevation)", () => {
    expect(contrast(token("border"), hexToRgb(GROUNDS[0].base))).toBeGreaterThanOrEqual(1.2);
    expect(gradient("card").flatMap((stop) => {
      const ratio = contrast(stop, hexToRgb(GROUNDS[1].base));
      return ratio < 1.1 ? [`black: ${ratio.toFixed(3)}:1`] : [];
    })).toEqual([]);
  });
});
