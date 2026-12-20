import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(__dirname, "../../scripts/check-backup-staleness.sh");
describe("scripts/check-backup-staleness.sh", () => {
  let dest: string;
  beforeEach(() => { dest = mkdtempSync(path.join(tmpdir(), "backup-staleness-")); });
  afterEach(() => { rmSync(dest, { recursive: true, force: true }); });
  const run = (h: number) => execFileSync("bash", [SCRIPT, dest, String(h)], { encoding: "utf8" });
  const expectAlert = (pattern: RegExp) => {
    let threw = false;
    try { run(36); } catch (err) {
      threw = true;
      const e = err as { status: number | null; stderr: Buffer | string };
      expect([e.status !== 0, pattern.test(String(e.stderr))]).toEqual([true, true]);
    }
    expect(threw).toBe(true);
  };
  it("alerts on stale or missing backups", () => {
    expectAlert(/no .*backup/i);
    const stale = path.join(dest, "2020-01-01.sql"), old = new Date(Date.now() - 48 * 3_600_000);
    writeFileSync(stale, "-- stale dump\n");
    utimesSync(stale, old, old);
    expectAlert(/\d+h old, older than the \d+h staleness threshold/); // literal text guards against ENOENT matching
  });
  it.each(["2026-09-13.sql", "2026-09-15T201530Z-0123abcd.sql"])("exits 0 for fresh %s", (name) => {
    writeFileSync(path.join(dest, name), "-- fresh dump\n");
    expect(run(36)).toMatch(/^ok:/i);
  });
});
