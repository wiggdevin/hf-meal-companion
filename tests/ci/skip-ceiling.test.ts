import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkSkips, pgSuites, readCeiling, type Report } from "@/scripts/ci-skip-ceiling";
import { integrationTestFiles } from "@/scripts/ci-integration-files";
import { ciJob, ROOT } from "./_helpers";
const PG = "tests/migrations/pg.test.ts", OTHER = "tests/a/other.test.ts";
const report = (files: Record<string, string[]>): Report => {
  const testResults = Object.entries(files).map(([name, statuses]) => ({
    name: path.join(ROOT, name), assertionResults: statuses.map((status, i) => ({ status, fullName: `${name} #${i}` })),
  }));
  return { numTotalTests: testResults.reduce((n, f) => n + f.assertionResults.length, 0), testResults };
};
describe("skip ceiling check and wiring", () => {
  it("evaluates ceilings, PG skips, missing suites, and empty/inconsistent reports", () => {
    const pg = new Set([PG]);
    const v = checkSkips(report({ [PG]: ["passed", "passed"], [OTHER]: ["passed", "skipped"] }), 1, pg, ROOT);
    expect([v.errors, v.skipped, v.byFile.get(OTHER)]).toEqual([[], 1, [`${OTHER} #1`]]);
    expect(checkSkips({}, 5, new Set(), ROOT).errors).toContain("the report holds no tests");
    expect(checkSkips({ ...report({ [OTHER]: ["passed"] }), numTotalTests: 4 }, 5, new Set(), ROOT).ok).toBe(false);
    for (const [files, max, msg] of [
      [{ [PG]: ["passed"], [OTHER]: ["skipped", "todo", "pending"] }, 2, "3 tests skipped, above the ceiling of 2"],
      [{ [PG]: ["skipped", "passed"], [OTHER]: ["passed"] }, 50, /pg\.test\.ts: 1 tests skipped in a throwaway-Postgres suite/],
      [{ [OTHER]: ["passed"] }, 5, `${PG}: not in the report`],
    ] as [Record<string, string[]>, number, string | RegExp][]) {
      const bad = checkSkips(report(files), max, pg, ROOT);
      expect(bad.ok).toBe(false);
      if (typeof msg === "string") expect(bad.errors).toContain(msg);
      else expect(bad.errors.join("\n")).toMatch(msg);
    }
  });
  it("finds the five throwaway-Postgres suites, orders CI steps unconditionally, and matches docs", () => {
    const suites = pgSuites(ROOT, integrationTestFiles(ROOT));
    for (const name of ["coach-undo-sql", "coach-undo-receipt-sql", "recipe-energy-rule-db",
      "health-ingest-record-db", "media-owner-paths-db"]) expect(suites).toContain(`tests/migrations/${name}.test.ts`);
    const job = ciJob("integration");
    const steps = [job.indexOf('echo "PG_BIN=$bindir" >> "$GITHUB_ENV"'), job.search(/^        run: pnpm test:integration$/m),
      job.indexOf("VITEST_JSON_REPORT: ${{ runner.temp }}/integration-report.json"),
      job.indexOf('run: pnpm exec tsx scripts/ci-skip-ceiling.ts "${{ runner.temp }}/integration-report.json"')];
    expect(steps[0]).toBeGreaterThan(0);
    for (let i = 1; i < steps.length; i += 1) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(job.slice(0, job.indexOf("- name: Stop local Supabase"))).not.toMatch(/continue-on-error:|\bif:|\|\|\s*(true|exit 0)/);
    const ceiling = readCeiling(ROOT);
    expect(Number.isInteger(ceiling)).toBe(true);
    expect(readFileSync(path.join(ROOT, "docs", "ci", "skipped-tests.md"), "utf8")).toContain(`## Ceiling: ${ceiling}`);
  });
});
