import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sources(path) : /\.tsx?$/.test(entry.name) ? [path] : [];
});

/** Each place that loads a sheet on its own gives the bundler one more copy of it (components/shared-modules.ts). */
it("loads the health sheet from one place, which comes with the layout", () => {
  const loaders = ["app", "components"].flatMap(sources)
    .filter((path) => /import\(\s*["'][^"']*\/HealthSourcesSheet["']\s*\)/.test(readFileSync(path, "utf8")));
  expect(loaders).toEqual([join("components", "HealthSources.tsx")]);
  expect(readFileSync(join("components", "shared-modules.ts"), "utf8")).toContain('import "@/components/HealthSources";');
});

/** Apart, the sheets of Today are eight small files, which compress worse. */
it("loads the sheets of Today as one file", () => {
  const names = [...readFileSync("app/_today/sheets.ts", "utf8").matchAll(/^export \{ default as (\w+) \} from "@\/([^"]+)";$/gm)].map(([, name, from]) => [name!, from!] as const);
  const helpers = readFileSync("app/_today/helpers.tsx", "utf8");
  expect(names.map(([name]) => name)).toEqual(["EditSlotSheet", "LogFoodSheet", "MealSwapSheet", "NoteSheet", "NutrientBreakdown", "ScanConfirmSheet", "SwapSheet", "ScanReadySheet", "RecapSheet"]);
  for (const [name, from] of names) {
    expect(helpers).toMatch(new RegExp(`export const ${name} = (lazySheet|dynamic)\\(from\\("${name}"\\), `));
    expect(helpers).not.toContain(`import("@/${from}")`);
  }
});
