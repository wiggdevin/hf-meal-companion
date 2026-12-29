/** The backup timer's plist is a template: launchd expands no `~`, so the installer fills in this Mac's paths. */
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCRIPT = join(ROOT, "scripts/install-backup-timer.sh");
const template = readFileSync(join(ROOT, "launchd/com.zs.smc-backup.plist"), "utf8");
const bin = mkdtempSync(join(tmpdir(), "timer-test-"));
afterAll(() => rmSync(bin, { recursive: true, force: true }));

describe("backup timer plist", () => {
  it("holds no one Mac's paths", () => {
    expect(template).not.toMatch(/\/Users\//);
    expect(template).toContain("<string>__REPO__/scripts/run-backup-job.sh</string>");
  });
  it("renders for this home and checkout, escaped for XML, without touching launchd", () => {
    // Guard first: a script with no render branch would ignore the argument and install.
    expect(readFileSync(SCRIPT, "utf8")).toContain('if [ "${1:-}" = "render" ]');
    writeFileSync(join(bin, "launchctl"), "#!/bin/sh\nexit 97\n"); chmodSync(join(bin, "launchctl"), 0o755);
    const out = execFileSync("bash", [SCRIPT, "render"],
      { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: "/tmp/a&b|c", NODE_ENV: "test" } });
    expect(out).toContain("<string>/tmp/a&amp;b|c/Library/Logs/smc-backup.log</string>");
    expect(out).toContain(`<string>${ROOT}/scripts/run-backup-job.sh</string>`);
    expect(out).not.toMatch(/__[A-Z]+__/);
  });
  it("refuses to install from a linked worktree, which may be removed later", () => {
    const tree = join(bin, "linked"), home = join(bin, "home");
    mkdirSync(join(tree, "scripts"), { recursive: true }); mkdirSync(join(tree, "launchd")); mkdirSync(home);
    cpSync(SCRIPT, join(tree, "scripts/install-backup-timer.sh"));
    cpSync(join(ROOT, "launchd/com.zs.smc-backup.plist"), join(tree, "launchd/com.zs.smc-backup.plist"));
    writeFileSync(join(tree, ".git"), "gitdir: /nowhere/.git/worktrees/linked\n");
    // HOME is empty, so no version of the script gets past its ZS Vault check to launchd.
    const run = () => execFileSync("bash", [join(tree, "scripts/install-backup-timer.sh")],
      { encoding: "utf8", stdio: "pipe", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, NODE_ENV: "test" } });
    expect(run).toThrow(/linked worktree/);
  });
});
