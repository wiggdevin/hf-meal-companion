import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sources(path) : /\.tsx?$/.test(entry.name) ? [path] : [];
});

/** Each place that loads a sheet on its own gives the bundler one more copy of it (docs/code-map.md, shared-modules). */
it("loads the health sheet from one place, which comes with the layout", () => {
  const loaders = ["app", "components"].flatMap(sources)
    .filter((path) => /import\(\s*["'][^"']*\/HealthSourcesSheet["']\s*\)/.test(readFileSync(path, "utf8")));
  expect(loaders).toEqual([join("components", "HealthSources.tsx")]);
  expect(readFileSync(join("components", "shared-modules.ts"), "utf8")).toContain('import "@/components/HealthSources";');
});
