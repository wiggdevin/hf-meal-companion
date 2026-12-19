// predev: refresh origin/main (8 s timeout, non-blocking).
import { spawnSync } from "node:child_process";
const run = spawnSync("git", ["fetch", "--quiet", "origin", "main"], { timeout: 8_000, stdio: "ignore" });
if (run.status !== 0) console.warn("dev-fetch: could not refresh origin/main; the old-code banner may be stale.");
