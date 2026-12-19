import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const SCRIPT = "scripts/readiness/new-user-live.sh";
describe("new-user live readiness", () => {
  it("keeps names out, lists all dry checks offline, and probes /api/sync/ops with unauthenticated POST", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).not.toMatch(/\b(?:Sasha|Devin)\b/i);
    const res = spawnSync("bash", [SCRIPT, "--dry", "321"],
      { cwd: process.cwd(), encoding: "utf8", env: { ...process.env, PATH: "/usr/bin:/bin" } });
    expect(res.status, res.stderr).toBe(0);
    for (const line of ["DRY   1 PR #321 is merged into remote main",
      "DRY   2 remote main SHA equals the Vercel READY deployment SHA",
      "DRY   3 migrations present: 20261026090000 20261026090100 20261026090200",
      "DRY   4 required env names present and retired singleton env names absent",
      "DRY   5 GET /sign-in -> 200 with neutral HTML",
      "DRY   6 GET /api/sync -> 404", "DRY   7 GET /api/targets -> 401", "DRY   8 POST /api/sync/ops -> 401",
    ]) expect(res.stdout).toContain(line);
    expect(res.stdout).not.toMatch(/PASS|FAIL|curl|fetch|zsvault|gh /);
    expect(src).toContain("8 POST /api/sync/ops -> 401"); expect(src).toMatch(/-X POST/);
    for (const bad of [/GET \/api\/sync\/ops/, /ops_code=\$\(http_code/, /sync\/ops[^\n]*[Aa]uthorization/]) expect(src).not.toMatch(bad);
  });
});
