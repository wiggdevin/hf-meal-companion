// @vitest-environment jsdom
/**
 * `html` and `body` both clip sideways (app/globals.css), so in a real browser a 3,000 px element
 * leaves `documentElement.scrollWidth` at the viewport width and only `body.scrollWidth` grows.
 * jsdom has no layout: the widths a browser reports are set here by hand.
 */
import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";

/** The spec imports a package only Bombadil's own bundler resolves, so it is compiled here with stand-ins. */
const spec = ts.transpileModule(readFileSync(`${process.cwd()}/tests/explore/jados.spec.ts`, "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const standIns = {
  always: (rule: () => boolean) => rule, defaultActions: [],
  extract: (read: (state: unknown) => unknown) => ({ get current() { return read({ document, window }); } }),
};
const loaded = {} as { no_sideways_scroll: () => boolean };
new Function("require", "exports", spec)(() => standIns, loaded);
const rule = () => loaded.no_sideways_scroll();

const widths = (el: Element, scroll: number, client = 390) => {
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: scroll });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: client });
};
afterEach(() => { document.body.innerHTML = ""; widths(document.documentElement, 390); widths(document.body, 390); });

describe("the explorer's sideways rule", () => {
  it("holds when nothing is wider than the screen", () => {
    widths(document.documentElement, 390); widths(document.body, 390);
    expect(rule()).toBe(true);
  });
  it("fails when the body cuts off content that is too wide", () => {
    widths(document.documentElement, 390); widths(document.body, 3000);
    expect(rule()).toBe(false);
  });
  it.each(['<main></main>', '<div class="sheet-body"></div>'])("fails when %s holds content that is too wide", (html) => {
    widths(document.documentElement, 390); widths(document.body, 390);
    document.body.innerHTML = html;
    const scroller = document.body.firstElementChild!;
    widths(scroller, 900);
    scroller.getBoundingClientRect = () => ({ width: 390, height: 844 }) as DOMRect;
    expect(rule()).toBe(false);
  });
});
