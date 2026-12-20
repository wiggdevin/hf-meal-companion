import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import { classNameValues, escapeRe, readText, ROOT, walkFiles } from "./_helpers";

const cssBlock = (css: string, selector: string) => new RegExp(`${escapeRe(selector)}\\s*\\{([^}]*)\\}`, "m").exec(css)?.[1] ?? "";

describe("glass surface text", () => {
  it("draws ground text with no halo: the Motion ground is black, and no text may blur", () => {
    const css = readText("app/globals.css");
    expect(css).not.toMatch(/^\.ts\s*\{/m);
    for (const selector of [".ground", ".ground-muted"]) {
      expect(cssBlock(css, selector)).toMatch(/color:\s*var\(--color-on-charcoal/);
      expect(cssBlock(css, selector)).not.toMatch(/text-shadow/);
    }
    expect(css).not.toMatch(/text-shadow:\s*(?!none)[^;]*rgba/);
  });

  it("allows the literal ts class only beside ground or ground-muted", () => {
    const failures = walkFiles(["app", "components"], [".tsx"]).flatMap((path) =>
      classNameValues(path).flatMap((value) => {
        const tokens = value.trim().split(/\s+/);
        return !tokens.includes("ts") || tokens.includes("ground") || tokens.includes("ground-muted")
          ? [] : [`${relative(ROOT, path)}: ${value.trim()}`];
      }));
    expect(failures).toEqual([]);
  });
});
