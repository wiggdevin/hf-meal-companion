import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "../../..");
const LOCAL_IMPORT = /(?:import|export)\s+(?:type\s+)?(?:[\w*{},\s]+\s+from\s+)?["'](@\/[^"']+)["']/g;
function reachableSources(entry: string): string[] {
  const pending = [resolve(ROOT, entry)];
  const seen = new Set<string>();
  for (let file = pending.pop(); file; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, spec] of readFileSync(file, "utf8").matchAll(LOCAL_IMPORT)) {
      const stem = resolve(ROOT, spec.slice(2));
      const imported = [`${stem}.ts`, `${stem}.tsx`, resolve(stem, "index.ts")].find(existsSync);
      if (imported) pending.push(imported);
    }
  }
  return [...seen].map((file) => relative(ROOT, file));
}

describe("facet cache read import graph", () => {
  it("never reaches a lib/ai module", () => {
    expect(reachableSources("lib/foods/facets.ts").filter((f) => f.startsWith("lib/ai/"))).toEqual([]);
  });
  it.each(["lib/foods/facet-warm.ts", "scripts/warm-facets.ts", "scripts/annotate-policy-categories.ts"])(
    "makes %s use the shared catalog mapper",
    (entry) => { expect(reachableSources(entry)).toContain("lib/foods/catalog-ingredients.ts"); });
});
