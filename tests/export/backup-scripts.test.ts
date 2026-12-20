import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

it.each([
  ["keeps backup publication, credentials, retention and restore guards safe", "backup_scripts_test.py"],
  ["verifies media backup checksums, private files, traversal safety and failure preservation",
    "../../scripts/test_backup_storage.py"],
])("%s", (_label, rel) => {
  expect(execFileSync("python3", ["-B", path.resolve(__dirname, rel)],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })).toBe("");
}, 30_000);
