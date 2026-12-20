import { describe, expect, it } from "vitest";
import { ciJob, ciWorkflow } from "./_helpers";
describe("required CI checks", () => {
  it("keeps one job per required check name and wires Quality, Integration, and unit shards strictly", () => {
    const wf = ciWorkflow(), gate = ciJob("quality"), integration = ciJob("integration"), unit = ciJob("unit");
    for (const name of ["Quality", "Integration", "Build"]) {
      expect(wf.match(new RegExp(`^    name: ${name}$`, "gm"))?.length).toBe(1);
    }
    for (const t of ["name: Quality", 'test "${{ needs.static.result }}" = success',
      'test "${{ needs.unit.result }}" = success']) expect(gate).toContain(t);
    expect(gate).toMatch(/needs: \[static, unit\]/);
    expect(gate).toMatch(/if: always\(\)/);
    expect(gate).not.toMatch(/continue-on-error|!= failure|\|\|\s*(true|exit 0)/);
    expect(integration).toContain("name: Integration");
    expect(integration).toMatch(/^        run: pnpm test:integration$/m);
    expect(integration).not.toMatch(/continue-on-error|strategy:|--shard/);
    const shards = unit.match(/shard: \[([\d, ]+)\]/)?.[1].split(",").map((n) => Number(n.trim())) ?? [];
    expect(shards.length).toBeGreaterThan(1);
    expect(shards).toEqual(shards.map((_, i) => i + 1));
    expect(unit).toMatch(new RegExp(`^        run: pnpm test --shard=\\$\\{\\{ matrix\\.shard \\}\\}/${shards.length}$`, "m"));
    expect(unit).toMatch(/fail-fast: false/);
    expect(unit).not.toMatch(/continue-on-error/);
  });
});
