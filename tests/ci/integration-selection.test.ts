import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { integrationTestFiles } from "@/scripts/ci-integration-files";
import integrationConfig from "@/vitest.integration.config";
import { ROOT } from "./_helpers";
// Built from parts so this file itself is not selected for the Integration job.
const SETTING = ["SUPABASE", "TEST", "URL"].join("_"), SKIP_IF = ["describe", "skipIf"].join(".");
describe("integration test selection", () => {
  const root = mkdtempSync(path.join(tmpdir(), "integration-select-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const files: [string, string][] = [
    ["tests/helpers/db.ts", `export const url = process.env.${SETTING};`],
    ["tests/helpers/cycle-a.ts", `import "./cycle-b";\nimport "./db";`], ["tests/helpers/cycle-b.ts", `import "./cycle-a";`],
    ["lib/server/admin.ts", `export const url = process.env.${SETTING};`],
    ["tests/a/direct.test.ts", `const u = process.env.${SETTING};`],
    ["tests/a/helper.test.ts", `import { url } from "../helpers/db";`],
    ["tests/a/alias.test.ts", `import { url } from "@/tests/helpers/db";`],
    ["tests/a/through-cycle.test.ts", `import "../helpers/cycle-b";`],
    ["tests/a/skips.test.ts", `${SKIP_IF}(!process.env.X)("db", () => {});`],
    ["tests/a/app-only.test.ts", `import { url } from "@/lib/server/admin";`],
    ["tests/a/plain.test.ts", `import { expect } from "vitest";`],
    ["lib/colocated.test.ts", `const u = process.env.${SETTING};`],
  ];
  for (const [f, src] of files) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), src);
  }
  it("selects only tests reaching DB settings via test helpers or skipping", () => {
    expect(integrationTestFiles(root)).toEqual(["tests/a/alias.test.ts", "tests/a/direct.test.ts", "tests/a/helper.test.ts",
      "tests/a/skips.test.ts", "tests/a/through-cycle.test.ts"]);
    const selected = integrationTestFiles(ROOT);
    expect(selected).toContain("tests/sync/food-membership-ops-db.test.ts");
    expect(selected.length).toBeGreaterThanOrEqual(88); expect(selected.length).toBeLessThan(300);
    expect(selected.every((file) => file.startsWith("tests/"))).toBe(true);
    expect(integrationConfig.test?.include).toEqual(selected);
  });
});
