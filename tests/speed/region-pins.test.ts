/** Scale S1: every route pinning preferredRegion must match vercel.json's sfo1 region. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const routeFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(p);
    return /^route\.(ts|tsx|js)$/.test(entry.name) ? [p] : [];
  });

const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as { regions?: unknown };
const pins = routeFiles(join(ROOT, "app")).flatMap((file) => {
  const text = readFileSync(file, "utf8");
  if (!/\bpreferredRegion\b/.test(text)) return [];
  const literal = /export\s+const\s+preferredRegion\s*=\s*(\[[^\]]*\]|"[^"]*"|'[^']*')/.exec(text)?.[1];
  return [{ route: relative(ROOT, file), literal }];
});

describe("function regions", () => {
  it("vercel.json runs every function in sfo1, beside the us-west-1 database", () => {
    expect(vercel.regions).toEqual(["sfo1"]);
  });

  it("finds the pinned routes, so the next case cannot pass by matching nothing", () => {
    expect(pins.length).toBeGreaterThanOrEqual(10);
  });

  it.each(pins.map((p) => [p.route, p.literal] as const))(
    "%s pins the vercel.json region and no other", (_route, literal) => {
      expect(literal, "preferredRegion must be a string-array literal").toMatch(/^\[/);
      expect(JSON.parse((literal ?? "").replace(/'/g, "\"").replace(/,\s*\]/, "]"))).toEqual(vercel.regions);
    });
});
