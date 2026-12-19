/** WCAG 2.2 contrast table computed live from app/design-tokens.css and app/globals.css. */
import { blockAfter, readText, ROOT } from "./_helpers";

export { ROOT };
export const GLOBALS_CSS = readText("app/globals.css");
export const MIN = { text: 4.5, large: 3, icon: 3 } as const;
export type Use = keyof typeof MIN;
export type Rgb = readonly [number, number, number];
export type Surface = { id: string; scope: "light" | "matte" | "olive"; shades: Rgb[] };
export type Role = { id: string; use: Use; color: Rgb; scope: Surface["scope"] };
export type Pair = { role: string; surface: string; use: Use; ratio: number; allowed: boolean; why?: string };

export function hexToRgb(hex: string): Rgb {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
  if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`not a hex colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as unknown as Rgb;
}
const channel = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
export const over = (top: Rgb, alpha: number, base: Rgb): Rgb =>
  top.map((c, i) => Math.round(c * alpha + base[i] * (1 - alpha))) as unknown as Rgb;
export const worst = (color: Rgb, shades: Rgb[]): number => Math.min(...shades.map((s) => contrast(color, s)));

const block = (sel: string) => blockAfter(GLOBALS_CSS, `\n${sel}`);
const hexVars = (css: string) => new Map(Array.from(
  css.matchAll(/--color-([a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,6})\b/gi), (m) => [m[1], m[2]] as [string, string]));
const THEME = new Map([...hexVars(readText("app/design-tokens.css")), ...hexVars(GLOBALS_CSS.split(/\n:root \{/)[0])]);
const MATTE = new Map([...THEME, ...hexVars(block(".matte {"))]);
const RESET = new Map([...THEME, ...hexVars(block(".matte-reset,"))]);

export const RESET_ROLES = [
  "charcoal", "graphite", "muted", "text-primary", "text-secondary", "text-muted", "text-faint", "text-hint", "icon",
] as const;
export const resetValues = (): [string, string | undefined, string | undefined][] =>
  RESET_ROLES.map((n) => [n, THEME.get(n)?.toLowerCase(), RESET.get(n)?.toLowerCase()]);

export function token(name: string, scope: Map<string, string> = THEME): Rgb {
  const hex = scope.get(name);
  if (!hex) throw new Error(`no colour token --color-${name}`);
  return hexToRgb(hex);
}
export function gradient(name: string): Rgb[] {
  const match = new RegExp(`--grad-${name}:\\s*linear-gradient\\(([^;]*)\\);`).exec(GLOBALS_CSS);
  if (!match) throw new Error(`no gradient --grad-${name}`);
  return Array.from(match[1].matchAll(/#[0-9a-f]{6}/gi), (m) => hexToRgb(m[0]));
}
const alphaIn = (sel: string, re: RegExp) => {
  const m = re.exec(block(sel));
  if (!m) throw new Error(`no alpha in ${sel}`);
  return Number(m[1]);
};
const rgbMap = (re: RegExp): Record<string, Rgb> =>
  Object.fromEntries(Array.from(GLOBALS_CSS.matchAll(re), (m) => [m[1], [+m[2], +m[3], +m[4]] as Rgb]));

export const SECTIONS = rgbMap(/\[data-section="([a-z]+)"\]\s*\{\s*--section-rgb:\s*(\d+) (\d+) (\d+);/g);
const MEALS = rgbMap(/\.plan-head\[data-meal="([a-z]+)"\]\s*\{\s*--meal-rgb:\s*(\d+) (\d+) (\d+);/g);
export const PANEL_ALPHA = alphaIn(".olive-panel {", /background: rgb\(var\(--section-rgb\) \/ ([\d.]+)\)/);
const BAND_ALPHA = alphaIn(".plan-head {", /rgb\(var\(--meal-rgb\) \/ ([\d.]+)\) 0%/);
const GLYPH_ALPHA = alphaIn(".plan-head-glyph {", /background: rgb\(var\(--meal-rgb\) \/ ([\d.]+)\)/);
const CHIP_ALPHA = alphaIn(".plan-chip {", /background: rgb\(255 255 255 \/ ([\d.]+)\)/);
const WHITE: Rgb = [255, 255, 255];

const ivory = [...gradient("card"), ...gradient("panel"), ...gradient("sheet"), token("surface")];
const matte = gradient("matte");
const bandsOf = (meal: Rgb) => ivory.map((s) => over(meal, BAND_ALPHA, s));
const bands = Object.values(MEALS).flatMap(bandsOf);
const tintOver = (bases: Rgb[]) => Object.values(SECTIONS).flatMap((hue) => bases.map((s) => over(hue, PANEL_ALPHA, s)));

const sf = (id: string, shades: Rgb[], scope: Surface["scope"] = "light"): Surface => ({ id, scope, shades });
export const SURFACES: Surface[] = [
  sf("porcelain ground", [token("paper"), token("background")]),
  sf("white card (.surface, sheets)", ivory),
  sf("lifted card (CardFrame raised)", gradient("card")),
  sf("inset card (nested .surface, CardFrame recess)", gradient("card-inset")),
  sf("tray (.well, trays)", [...gradient("recess"), token("fog")]),
  sf("field", [token("field")]),
  sf("sage wash", [token("sage-wash")]),
  sf("amber wash", [token("yellow-wash")]),
  sf("tomato wash", [token("orange-wash")]),
  sf("red wash", [token("red-wash")]),
  sf(".olive-panel on ivory", tintOver(ivory)),
  sf("plan header band", bands),
  sf("plan header chip", bands.map((b) => over(WHITE, CHIP_ALPHA, b))),
  sf("plan header glyph", Object.values(MEALS).flatMap((m) => bandsOf(m).map((b) => over(m, GLYPH_ALPHA, b)))),
  sf(".matte-reset tray", gradient("recess")),
  sf("ink fill (primary)", [...gradient("ink"), token("primary")], "olive"),
  sf("charcoal matte", [...matte, token("charcoal")], "matte"),
  sf("ink inset (a card inside CardFrame ink)", gradient("card-ink-inset"), "matte"),
  sf(".olive-panel in .matte", tintOver(matte), "matte"),
];

const rl = (id: string, color: Rgb, scope: Surface["scope"] = "light", use: Use = "text"): Role => ({ id, use, color, scope });
export const ROLES: Role[] = [
  rl("text-charcoal / text-text-primary", token("charcoal")),
  rl("text-graphite / text-text-secondary", token("graphite")),
  rl("text-muted / text-text-muted / text-text-hint", token("muted")),
  rl("text-text-faint", token("text-faint")),
  rl("text-alert / text-red-ink", token("alert")),
  rl("text-warning / text-amber / text-yellow-ink", token("yellow-ink")),
  rl(".kcal / .macro-ink-kcal (tomato ink)", token("orange-ink")),
  rl("text-sage-ink / .macro-ink-carbs", token("sage-ink")),
  rl("text-plum / .macro-ink-protein", token("plum")),
  rl("text-primary (ink as text)", token("primary")),
  ...Object.entries(SECTIONS).map(([name, hue]) => rl(`section hue: ${name}`, hue)),
  rl("text-icon (line icons)", token("icon"), "light", "icon"),
  rl("text-on-primary / text-on-selected", token("on-primary"), "olive"),
  rl("text-on-olive on the olive fill", token("on-olive"), "olive"),
  rl("text-on-olive-muted (glyphs only)", token("on-olive-muted"), "olive", "icon"),
  rl(".matte text-charcoal", token("charcoal", MATTE), "matte"),
  rl(".matte text-graphite", token("graphite", MATTE), "matte"),
  rl(".matte text-muted", token("muted", MATTE), "matte"),
  rl(".matte text-text-faint", token("text-faint", MATTE), "matte"),
  rl(".matte text-on-olive", token("on-olive", MATTE), "matte"),
  rl(".matte .kcal / .macro-ink-kcal", token("kcal-on-ink"), "matte"),
  rl(".matte .olive-panel .kcal", token("kcal-on-ink"), "matte"),
  rl(".matte .macro-ink-protein", token("protein-on-ink"), "matte"),
  rl(".matte .macro-ink-carbs", token("gauge-carbs"), "matte"),
  rl(".matte .macro-ink-fat", token("gauge-fat"), "matte"),
  rl(".matte text-icon", token("icon", MATTE), "matte", "icon"),
];

const ONLY_ON: Record<string, string[]> = {
  "text-text-faint": ["white card (.surface, sheets)", "field"],
  ".matte .kcal / .macro-ink-kcal": ["charcoal matte", "ink inset (a card inside CardFrame ink)"],
  ".matte .olive-panel .kcal": [".olive-panel in .matte"],
};
const ok = (role: string, surface: string, use: Use, ratio: number): Pair => ({ role, surface, use, ratio, allowed: true });

export const allowedPairs = (): Pair[] => ROLES.flatMap((role) => SURFACES
  .filter((s) => s.scope === role.scope && s.id !== "plan header glyph")
  .filter((s) => !ONLY_ON[role.id] || ONLY_ON[role.id].includes(s.id))
  .map((s) => ok(role.id, s.id, role.use, worst(role.color, s.shades))));

export function glyphPairs(): Pair[] {
  const inks: Record<string, Rgb> = {
    breakfast: token("yellow-ink"), lunch: token("sage-ink"), dinner: token("primary"), snack: token("plum"), other: token("muted"),
  };
  return Object.entries(MEALS).map(([meal, hue]) =>
    ok(`plan glyph ink: ${meal}`, "plan header glyph", "icon", worst(inks[meal], bandsOf(hue).map((b) => over(hue, GLYPH_ALPHA, b)))));
}

export function noticePairs(): Pair[] {
  const tones: [string, Rgb, Rgb][] = [
    ["info / success", token("sage-wash"), token("sage-ink")], ["attention", token("yellow-wash"), token("yellow-ink")],
    ["error", token("red-wash"), token("red-ink")], ["neutral", token("fog"), token("charcoal")],
  ];
  return tones.flatMap(([tone, wash, ink]) => [
    ok(`notice title (${tone})`, `notice ${tone}`, "text", contrast(ink, wash)),
    ok("notice body (graphite)", `notice ${tone}`, "text", contrast(token("graphite"), wash)),
    ok("notice mark (tone ink)", `notice ${tone}`, "icon", contrast(ink, wash)),
  ]).concat(ok("armed danger label", "btn-danger armed", "text", contrast(token("surface"), token("red-ink"))));
}

const TAG_WASH = Number(/neutral: "bg-charcoal\/(\d+) text-graphite"/.exec(readText("components/ui/Tag.tsx"))![1]) / 100;
const BUBBLE_ALPHAS = Array.from(/--grad-bubble:([^;]*);/.exec(GLOBALS_CSS)![1]
  .matchAll(/rgb\(var\(--section-rgb\) \/ ([\d.]+)\)/g), (m) => Number(m[1]));

export function tagPairs(): Pair[] {
  const ground = [token("paper"), token("background")];
  const bubble = Object.values(SECTIONS).flatMap((hue) =>
    BUBBLE_ALPHAS.flatMap((a) => [...ivory, ...ground].map((s) => over(hue, a, s))));
  const wash = (ink: Rgb, shades: Rgb[]) => shades.map((s) => over(ink, TAG_WASH, s));
  const light: [string, Rgb[]][] = [
    ["white card", ivory], ["tray", [...gradient("recess"), token("fog")]], ["field", [token("field")]],
    ["porcelain ground", ground], ["coach bubble", bubble],
  ];
  return [
    ...light.map(([id, s]) => ok("neutral tag (text-graphite)", `neutral tag on ${id}`, "text",
      worst(token("graphite"), wash(token("charcoal"), s)))),
    ok(".matte neutral tag", "neutral tag in the matte", "text",
      worst(token("graphite", MATTE), wash(token("charcoal", MATTE), [...matte, token("charcoal")]))),
  ];
}

export function forbiddenPairs(): Pair[] {
  const panel = SURFACES.find((s) => s.id === ".olive-panel on ivory")!.shades;
  const rows: [string, string, Use, Rgb, Rgb[], string][] = [
    ["text-on-olive (cream)", ".olive-panel on ivory", "text", token("on-olive"), panel,
      "the Settings protein card bug: cream on a 7 % tint; use ink (`text-charcoal`)"],
    ["text-on-olive (cream)", "white card", "text", token("on-olive"), ivory, "cream is for the olive fill and the matte only"],
    ["text-on-primary", "white card", "text", token("on-primary"), ivory,
      "`text-on-primary` needs the olive fill under it (`btn-primary`, `bg-primary`, a lens)"],
    ["text-on-primary", "tray (.well)", "text", token("on-primary"), gradient("recess"), "`text-on-primary` on a well or pill track"],
    ["gauge carbs (.macro-carbs) as text", "white card", "text", token("gauge-carbs"), ivory,
      "gauge hues are fills and dots; text uses `.macro-ink-*`"],
    ["gauge fat (.macro-fat, text-yellow) as text", "white card", "text", token("gauge-fat"), ivory,
      "use `text-yellow-ink` or `.macro-ink-fat`"],
    ["gauge protein (.macro-protein) as text", "white card", "text", token("gauge-protein"), ivory,
      "teal is a fill and a dot on white; teal text is `text-link` (the darker teal)"],
    ["gauge water (.macro-water) as text", "white card", "text", token("gauge-water"), ivory,
      "slate blue is a fill; water text is ink"],
    ["warm orange rim (text-orange-warm)", "white card", "text", token("orange-warm"), ivory, "rims only"],
    ["white on clay or teal fill (text)", "clay-300 / teal fill (macro bars)", "text", WHITE,
      [token("orange-warm"), token("gauge-protein")], "labels on a clay-300 or teal fill are ink"],
    ["text-text-faint", "hairline fill", "text", token("text-faint"), [token("border")], "faint is for the white card and field"],
  ];
  return rows.map(([role, surface, use, color, shades, why]) => ({ role, surface, use, ratio: worst(color, shades), allowed: false, why }));
}

/** The table DESIGN.md §Contrast embeds: one row per role, its worst allowed surface. */
export function markdownTable(): string {
  const rows = new Map<string, Pair>();
  for (const pair of [...allowedPairs(), ...glyphPairs(), ...noticePairs(), ...tagPairs()]) {
    const cur = rows.get(pair.role);
    if (!cur || pair.ratio < cur.ratio) rows.set(pair.role, pair);
  }
  const fmt = (n: number) => `${n.toFixed(2)}:1`;
  return [
    "| Role | Use | Worst allowed surface | Contrast |", "|---|---|---|---|",
    ...[...rows.values()].map((p) => `| ${p.role} | ${p.use} (≥ ${MIN[p.use]}) | ${p.surface} | ${fmt(p.ratio)} |`), "",
    "| Forbidden pair | On | Contrast | Instead |", "|---|---|---|---|",
    ...forbiddenPairs().map((p) => `| ${p.role} | ${p.surface} | ${fmt(p.ratio)} | ${p.why} |`),
  ].join("\n");
}
