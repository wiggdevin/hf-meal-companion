import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import { classNameValues, readText, ROOT, walkFiles } from "./_helpers";

const COLOR_PREFIXES = new Set(["bg", "text", "border", "ring", "from", "via", "to"]);
const SPECIAL_COLORS = new Set(["white", "black", "transparent", "current", "inherit"]);
const PALETTE_COLOR = /^(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|100|200|300|400|500|600|700|800|900|950)$/;
const TEXT_NON_COLORS = new Set([
  "left", "center", "right", "justify", "start", "end", "wrap", "nowrap", "balance", "pretty",
  "ellipsis", "clip", "xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl", "8xl", "9xl",
]);
const BORDER_NON_COLORS = /^(0|2|4|8|x|y|s|e|t|r|b|l|solid|dashed|dotted|double|hidden|none)$/;

const tokenSet = (css: string, pattern: RegExp) => new Set(Array.from(css.matchAll(pattern), (m) => m[1]));

function colorName(utility: string, knownTextNames: Set<string>): string | null {
  const base = utility.split(":").at(-1)?.replace(/^!|!$/g, "") ?? "";
  const match = /^(bg|text|border|ring|from|via|to)-(.+)$/.exec(base);
  if (!match || !COLOR_PREFIXES.has(match[1])) return null;
  const [, prefix, rawValue] = match;
  const value = rawValue.split("/")[0];
  if (value.startsWith("[")) return null;
  if (prefix === "text" && (TEXT_NON_COLORS.has(value) || knownTextNames.has(value))) return null;
  if (prefix === "border" && BORDER_NON_COLORS.test(value)) return null;
  if (prefix === "ring" && /^(0|1|2|4|8|inset|offset-\d+)$/.test(value)) return null;
  return value.replace(/^(t|r|b|l|x|y)-/, "");
}

describe("Tailwind color utilities", () => {
  it("resolve to a design token or a Tailwind palette color", () => {
    const globals = readText("app/globals.css");
    const themeCss = `${readText("app/design-tokens.css")}\n${globals}`;
    const tokens = tokenSet(themeCss, /--color-([a-z0-9-]+)\s*:/g);
    const sizes = tokenSet(themeCss, /--text-([a-z0-9-]+)\s*:/g);
    const custom = tokenSet(globals, /^\.([a-z][a-z0-9-]*)\s*\{/gm);
    const failures = walkFiles(["app", "components"], [".ts", ".tsx"]).flatMap((path) =>
      classNameValues(path).flatMap((v) => v.split(/\s+/)).flatMap((utility) => {
        const name = colorName(utility, sizes);
        if (name === null || custom.has(utility) || SPECIAL_COLORS.has(name) || PALETTE_COLOR.test(name) || tokens.has(name)) {
          return [];
        }
        return [`${relative(ROOT, path)}: ${utility}`];
      }));
    expect(failures).toEqual([]);
  });
});
