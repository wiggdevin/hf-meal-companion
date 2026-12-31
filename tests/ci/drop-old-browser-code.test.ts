import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dropOldBrowserCode } from "../../scripts/drop-old-browser-code.mjs";

let made: string[] = [];
function build(manifest: object, files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "next-build-"));
  made = [...made, dir];
  mkdirSync(path.join(dir, "static/chunks"), { recursive: true });
  writeFileSync(path.join(dir, "build-manifest.json"), JSON.stringify(manifest));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}
const read = (dir: string, name: string) => readFileSync(path.join(dir, name), "utf8");
const [OLD, MAIN] = ["static/chunks/old.js", "static/chunks/main.js"];
afterEach(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); made = []; });

describe("old-browser code", () => {
  it("empties the old-browser file and keeps it in its place", () => {
    const dir = build({ polyfillFiles: [OLD], rootMainFiles: [MAIN] }, { [OLD]: "old()", [MAIN]: "main()" });
    expect(dropOldBrowserCode(dir, "old()")).toEqual([OLD]);
    expect(read(dir, OLD)).toMatch(/^\/\*[^*]*\*\/\n$/);
    expect(read(dir, MAIN)).toBe("main()");
  });
  it("stops the build when the file is anything else than what Next ships, and changes nothing", () => {
    const other = build({ polyfillFiles: [OLD, MAIN], rootMainFiles: [] }, { [OLD]: "old()", [MAIN]: "main()" });
    expect(() => dropOldBrowserCode(other, "old()")).toThrow("main.js is not only for old browsers");
    expect(read(other, OLD)).toBe("old()");
    const used = build({ polyfillFiles: [OLD], rootMainFiles: [OLD] }, { [OLD]: "old()" });
    expect(() => dropOldBrowserCode(used, "old()")).toThrow("not only for old browsers");
    expect(() => dropOldBrowserCode(build({}, {}), "old()")).toThrow("The build manifest changed");
  });
  it("runs after the build, on the file that the installed Next ships", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: { build: string } };
    expect(pkg.scripts.build).toContain("next build && node scripts/drop-old-browser-code.mjs");
    expect(() => createRequire(path.resolve("package.json")).resolve("next/dist/build/polyfills/polyfill-nomodule.js")).not.toThrow();
  });
});
