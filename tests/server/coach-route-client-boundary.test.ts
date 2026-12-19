import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
const ROOT = resolve(__dirname, "../..");
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"']*?\sfrom\s+)?["']([^"']+)["']/gm;
const LEADING_COMMENTS = /^(?:\s*\/\/.*\n|\s*\/\*[\s\S]*?\*\/)*/;
const resolveSpec = (spec: string, from: string) => {
  const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  return base ? [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]
    .find((c) => existsSync(c) && /\.(ts|tsx)$/.test(c)) ?? null : null;
};
function clientModulesReached(entry: string): string[] {
  const seen = new Set<string>();
  const client: string[] = [];
  for (const stack = [join(ROOT, entry)]; stack.length > 0; ) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    if (/^\s*["']use client["']/.test(src.replace(LEADING_COMMENTS, ""))) { client.push(file.slice(ROOT.length + 1)); continue; }
    for (const m of src.matchAll(IMPORT)) { const next = resolveSpec(m[1], file); if (next) stack.push(next); }
  }
  return client;
}
it("coach route capture stamp reaches no \"use client\" module and stamps from server clock", async () => {
  expect(clientModulesReached("lib/server/coach-attachments.ts")).not.toContain("lib/coach/apply-shared.ts");
  expect([clientModulesReached("lib/capture/draft-eaten-at.ts"), clientModulesReached("lib/zoned-time.ts")]).toEqual([[], []]);
  const { stampCapture } = await import("@/lib/capture/draft-eaten-at");
  expect(stampCapture({ localDate: "2026-11-21", tz: "America/Los_Angeles" }, "2026-11-21T19:30:00Z", "UTC",
    Date.parse("2026-11-21T20:00:00Z"))).toEqual({ capturedAt: "2026-11-21T19:30:00.000Z", capturedTz: "America/Los_Angeles" });
});
