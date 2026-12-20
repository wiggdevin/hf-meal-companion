import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ciJob, ROOT } from "./_helpers";
describe("CI integration-suite wiring", () => {
  it("wires disposable setup before tests and exports local credentials only", () => {
    const job = ciJob("integration"), helper = readFileSync(path.join(ROOT, "scripts", "ci-local-supabase.py"), "utf8");
    expect(job).toContain("runs-on: ubuntu-latest");
    const steps = [job.indexOf("python3 -m unittest discover -s tests/ci"),
      job.indexOf("python3 scripts/ci-local-supabase.py start"), job.search(/^        run: pnpm test:integration$/m)];
    expect(steps[0]).toBeGreaterThanOrEqual(0);
    expect(steps[1]).toBeGreaterThan(steps[0]);
    expect(steps[2]).toBeGreaterThan(steps[1]);
    expect(job.slice(0, steps[2])).not.toMatch(/continue-on-error:|\bif:|\|\|\s*(true|exit 0)/);
    expect(job).toMatch(/if: always\(\)[\s\S]*supabase stop --no-backup/);
    for (const name of ["SUPABASE_TEST_URL", "SUPABASE_TEST_ANON_KEY", "SUPABASE_TEST_SERVICE_ROLE_KEY", "SUPABASE_TEST_DB_URL"]) {
      expect(helper).toContain(`"${name}": values[`);
      expect(job).not.toContain(`secrets.${name}`);
    }
    expect(helper).toContain("exported, pg = local_environment(status)");
    expect(helper).toContain('open(os.environ["GITHUB_ENV"]');
  });
});
