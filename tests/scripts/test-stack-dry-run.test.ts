/** Proves scripts/test-stack.sh --dry-run port-conflict checks and that DRY_RUN=0 ignores fixture overrides. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../scripts/test-stack.sh");
function dryRun(dockerPs: string, extraEnv: Record<string, string> = {}) {
  try {
    const stdout = execFileSync(SCRIPT, ["--dry-run"], { encoding: "utf8", env: { ...process.env, TEST_STACK_DOCKER_PS_OUTPUT: dockerPs, ...extraEnv } });
    return { status: 0, stdout, stderr: "" };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { status: err.status, stdout: err.stdout, stderr: err.stderr };
  }
}

describe("scripts/test-stack.sh --dry-run", () => {
  it.each([
    ["other project container", "supabase_db_posture-ai\t0.0.0.0:56322->5432/tcp\nsupabase_kong_posture-ai\t0.0.0.0:55321->8000/tcp",
      {}, ["supabase_db_posture-ai", "56322", "not mc-care-test"]],
    ["meal-companion dev stack", "supabase_kong_meal-companion\t0.0.0.0:56321->8000/tcp", {}, ["supabase_kong_meal-companion"]],
    ["non-Docker listener", "", { TEST_STACK_PORT_LISTENING_OVERRIDE: "56322" }, ["127.0.0.1:56322", "doesn't explain"]],
  ])("refuses on %s", (_label, ps, env, needles) => {
    const res = dryRun(ps, env);
    expect(res.status).not.toBe(0);
    for (const s of needles) expect(res.stderr).toContain(s);
  });

  it.each([
    ["free ports", "supabase_db_meal-companion\t0.0.0.0:54322->5432/tcp"],
    ["mc-care-test own container", "supabase_db_mc-care-test\t0.0.0.0:56322->5432/tcp"],
  ])("passes on %s", (_label, ps) => {
    const res = dryRun(ps);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("dry run OK");
  });

  it("ignores fixture env vars when DRY_RUN=0", () => {
    const probe = `set -euo pipefail\nsource "${SCRIPT}"\nif assert_no_port_conflict; then echo DRY_RUN_0_RESULT=no-conflict; else echo DRY_RUN_0_RESULT=conflict; fi`;
    const stdout = execFileSync("bash", ["-c", probe], { encoding: "utf8", env: {
      ...process.env, TEST_STACK_DOCKER_PS_OUTPUT: "supabase_db_posture-ai\t0.0.0.0:56322->5432/tcp",
      TEST_STACK_PORT_LISTENING_OVERRIDE: "56321,56322,56320",
    } });
    expect(stdout).toContain("DRY_RUN_0_RESULT=no-conflict");
  });
});
