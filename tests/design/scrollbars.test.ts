import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readText, ROOT, walkFiles } from "./_helpers";

/** No scrollbars anywhere (DESIGN.md §Layout); scrolling itself stays untouched. */
const css = readText("app/globals.css");

describe("scrollbars", () => {
  it("are hidden on html, body and every element", () => {
    expect(/html,\s*body,\s*\*\s*\{[^}]*scrollbar-width:\s*none;/.exec(css)).not.toBeNull();
    expect(/html::-webkit-scrollbar,\s*body::-webkit-scrollbar,\s*\*::-webkit-scrollbar\s*\{[^}]*display:\s*none;/.exec(css))
      .not.toBeNull();
  });

  it("are hidden without taking scrolling away", () => {
    for (const pattern of [/html,\s*body,\s*\*\s*\{([^}]*)\}/, /\*::-webkit-scrollbar\s*\{([^}]*)\}/]) {
      expect(pattern.exec(css)![1]).not.toMatch(/(^|[^-])overflow(-[xy])?\s*:|pointer-events|touch-action/);
    }
  });

  it("are never brought back by a stylesheet or a class", () => {
    const offenders = walkFiles(["app", "components"], [".css", ".ts", ".tsx"], { skipTests: true }).flatMap((path) => {
      const text = readFileSync(path, "utf8");
      const found = [
        ...text.matchAll(/scrollbar-width\s*:\s*(?!none)[a-z]+/g),
        ...text.matchAll(/\[scrollbar-width:(?!none)[a-z]+\]/g),
        ...text.matchAll(/scrollbar-gutter\s*:\s*stable/g),
        ...text.matchAll(/::-webkit-scrollbar(-thumb|-track)?\s*\{(?![^}]*display:\s*none)[^}]*\}/g),
      ];
      return found.map((match) => `${relative(ROOT, path)}: ${match[0]}`);
    });
    expect(offenders).toEqual([]);
  });
});
