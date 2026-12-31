import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkBudget, entryFiles, measure } from "../../scripts/bundle-budget";
import { ciWorkflow } from "./_helpers";
describe("bundle budget", () => {
  it("reads the script manifest Next 16.5 writes, and never measures an unreadable one as empty", () => {
    // The layout of a page_client-reference-manifest.js from a 16.5.3 build, with short names.
    const src = (entries: string) => `(() => {
const p0 = "/_next/static/chunks/", p1 = "static/chunks/";
const s = [p0+"a.js",p1+"a.js",p1+"b.js",p1+"c.js",p1+"d.js"];
const r = (...a) => { const parts = []; for (let i = 0; i < a.length; i += 2) parts.push(s.slice(a[i], a[i] + a[i + 1])); return parts.length === 1 ? parts[0] : [].concat(...parts); };
const l = [r(0,1)];
const e = (id, chunks, async = false) => ({ id, name: "*", chunks, async });
const m = {"moduleLoading":{"prefix":""},"clientModules":{"[project]/app/error.tsx":e(1,l[0])}${entries}};
(globalThis.__RSC_MANIFEST ??= {})["/log/page"] = m;
})();
`;
    expect(entryFiles(src(',"entryJSFiles":{"[project]/app/layout":r(1,2),"[project]/app/log/page":r(1,1,3,2)}')))
      .toEqual(["static/chunks/a.js", "static/chunks/b.js", "static/chunks/c.js", "static/chunks/d.js"]);
    expect(globalThis).not.toHaveProperty("__RSC_MANIFEST");
    expect(() => entryFiles(src(""))).toThrow("not a client reference manifest");
    expect(() => entryFiles(src(',"entryJSFiles":{}'))).toThrow("not a client reference manifest");
    expect(() => entryFiles("")).toThrow("not a client reference manifest");
  });
  it("reads entry chunks once each, enforces budgets, and wires both Build gates", () => {
    const src = 'globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\n'
      + 'globalThis.__RSC_MANIFEST["/foods/page"] = {"entryJSFiles":{"[project]/app/layout":["a.js","b.js"],'
      + '"[project]/app/foods/page":["b.js","c.js"]}};\n';
    expect(entryFiles(src)).toEqual(["a.js", "b.js", "c.js"]);
    const budget = { firstLoadKb: 100, totalKb: 300 };
    expect(checkBudget([{ route: "/", kb: 90 }], 200, budget).ok).toBe(true);
    const over = checkBudget([{ route: "/a", kb: 50 }, { route: "/b", kb: 120 }], 310, budget);
    expect([over.ok, over.routes[0].route]).toEqual([false, "/b"]);
    expect(over.errors).toEqual(["/b: 120 KB first load, budget 100 KB", "all client chunks: 310 KB, budget 300 KB"]);
    expect(checkBudget([], 0, { firstLoadKb: 1, totalKb: 1 }).ok).toBe(false);
    const ci = ciWorkflow();
    expect(ci).toMatch(/^ {8}run: pnpm exec tsx scripts\/bundle-budget\.ts$/m);
    expect(ci).toMatch(/^ {10}node scripts\/page-gate\/gate\.mjs http:\/\/localhost:3000$/m);
  });
  it("leaves out the file for old browsers, unless a page needs it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "next-build-")), file = (name: string) => `static/chunks/${name}.js`;
    try {
      mkdirSync(path.join(dir, "static/chunks"), { recursive: true });
      const write = (name: string, kb: number) => writeFileSync(path.join(dir, file(name)), randomBytes(kb * 1024));
      write("main", 20); write("lazy", 10); write("old", 5);
      const manifest = (polyfillFiles?: string[]) => writeFileSync(path.join(dir, "build-manifest.json"), JSON.stringify({ rootMainFiles: [file("main")], polyfillFiles }));
      manifest([file("old")]);
      expect([Math.round(measure(dir).totalKb), Math.round(measure(dir).oldBrowserKb)]).toEqual([30, 5]);
      manifest([file("old"), file("old"), "static/elsewhere.js"]);
      expect(Math.round(measure(dir).totalKb), "listed twice, or not among the chunks").toBe(30);
      manifest([file("old"), file("main")]);
      expect(Math.round(measure(dir).totalKb)).toBe(30);
      manifest();
      expect(Math.round(measure(dir).totalKb)).toBe(35);
      mkdirSync(path.join(dir, "server/app"), { recursive: true });
      writeFileSync(path.join(dir, "server/app/page_client-reference-manifest.js"), `globalThis.__RSC_MANIFEST = {}; globalThis.__RSC_MANIFEST["/page"] = {"entryJSFiles":{"[project]/app/page":["${file("old")}"]}};`);
      manifest([file("old")]);
      expect([measure(dir).routes.length, Math.round(measure(dir).totalKb)], "a page needs it").toEqual([1, 35]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
