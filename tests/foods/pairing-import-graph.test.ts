import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { walkFiles, withTempDir } from "./_priors_helpers";

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](@\/[^"']+|\.{1,2}\/[^"']+)["']/g;
const FORBIDDEN = /^scripts\/|^lib\/ai\/(typesafe|call|payloads)\.ts$/;
function graphFrom(entry: string, root = "."): Set<string> {
  const seen = new Set<string>(), queue = [entry];
  while (queue.length) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, spec] of readFileSync(path.join(root, file), "utf8").matchAll(IMPORT_RE)) {
      const base = spec.startsWith("@/") ? spec.slice(2) : path.join(path.dirname(file), spec);
      const hit = [".ts", ".tsx", "/index.ts", ""].map((e) => `${base}${e}`)
        .find((c) => /\.tsx?$/.test(c) && existsSync(path.join(root, c)));
      if (hit && !seen.has(hit)) queue.push(hit);
    }
  }
  return seen;
}
const tsFiles = (dir: string) => walkFiles(dir, undefined, (n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n));
const ENTRIES = [...tsFiles("lib/meals"), "lib/foods/pairing/table.ts", "lib/foods/pairing/gate.ts",
  "lib/foods/pairing/schema.ts", "lib/foods/pairing/artifacts.ts"];
describe("acceptance 3: no runtime path to the Jev labels", () => {
  it("walks a real graph, catches transport imports, and keeps app/lib/components off scripts/pairing", () => {
    expect([ENTRIES.length > 15, graphFrom("lib/meals/plate.ts").size > 20]).toEqual([true, true]);
    expect([...graphFrom("lib/coach/suggest.ts")].some((f) => FORBIDDEN.test(f))).toBe(true);
    expect(["app", "lib", "components"].flatMap(tsFiles)
      .filter((f) => /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'][^"']*scripts\/pairing/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it.each(ENTRIES)("%s reaches neither scripts/ nor the Jev transport", (entry) => {
    expect([...graphFrom(entry)].filter((f) => FORBIDDEN.test(f))).toEqual([]);
  });
  it("catches every import form referencing scripts/ or Jev transport", () => {
    for (const line of [`import "@/scripts/pairing/jev-labels";`, `import "../../scripts/pairing/jev-labels";`,
      `const x = require("@/scripts/pairing/jev-labels");`, `export { run } from "@/scripts/pairing/jev-labels";`,
      `export * from "@/lib/ai/typesafe";`, `const x = await import("@/lib/ai/typesafe");`, `import {\n  a,\n} from "@/lib/ai/call";`]) {
      withTempDir("w1c-graph-", (root) => {
        for (const f of ["lib/meals/entry.ts", "scripts/pairing/jev-labels.ts", "lib/ai/typesafe.ts", "lib/ai/call.ts"]) {
          mkdirSync(path.join(root, path.dirname(f)), { recursive: true });
          writeFileSync(path.join(root, f), "export const run = 1;\n");
        }
        writeFileSync(path.join(root, "lib/meals/entry.ts"), `${line}\n`);
        expect([...graphFrom("lib/meals/entry.ts", root)].filter((f) => FORBIDDEN.test(f)), line).not.toEqual([]);
      });
    }
  });
});
