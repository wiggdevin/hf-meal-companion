/** Nothing imported by browser-side modules may transitively reach a `node:` builtin. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)["'](@\/[^"']+|\.[^"']+)["']/g;

function graphFrom(entry: string): Map<string, string> {
  const seen = new Map<string, string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    const source = readFileSync(path.join(ROOT, file), "utf8");
    seen.set(file, source);
    for (const [, spec] of source.matchAll(IMPORT_RE)) {
      const base = spec.startsWith("@/") ? spec.slice(2) : path.join(path.dirname(file), spec);
      if (base.startsWith("lib/server/")) continue;
      const resolved = [".ts", ".tsx", "/index.ts"]
        .map((ext) => `${base}${ext}`)
        .find((c) => existsSync(path.join(ROOT, c)));
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return seen;
}

const CLIENT_ENTRIES = [
  "lib/log-commit-client.ts", "lib/log-client.ts", "lib/capture-client.ts", "lib/barcode/client.ts",
  "lib/coach-client.ts", "lib/catalog-client.ts", "lib/timing.ts", "lib/warm-client.ts",
  "lib/fetch-with-deadline.ts",
];

describe("the client import graph", () => {
  it.each(CLIENT_ENTRIES)("%s reaches no node: builtin", (entry) => {
    const offenders = [...graphFrom(entry)].filter(([, src]) => /["']node:[a-z_/]+["']/.test(src)).map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it("walks far enough to be worth trusting", () => {
    expect(graphFrom("lib/log-commit-client.ts").size).toBeGreaterThan(5);
  });
});
