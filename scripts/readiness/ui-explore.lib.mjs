/** What ui-explore.mjs hands to Bombadil and reads back; apart so a test can import it without starting a run. */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const tracePath = (output) => join(output, "trace.jsonl");

export const bombadilArgs = ({ debugPort, time, size, output, url }) => ["browser", "test-external",
  "--remote-debugger", `http://127.0.0.1:${debugPort}`, "--create-target",
  "--exit-on-violation", `--time-limit=${time}`, `--width=${size.width}`, `--height=${size.height}`,
  `--output-path=${tracePath(output)}`, url, "tests/explore/jados.spec.ts"];

/** The trace is binary, so its states are counted through Bombadil's own reader, one JSON line each. */
export const countStates = (bombadil, output) => {
  const trace = tracePath(output);
  if (!existsSync(trace)) return 0;
  const read = spawnSync(bombadil, ["trace", trace, "--json"], { encoding: "utf8", maxBuffer: 2 ** 29 });
  return read.status === 0 ? read.stdout.split("\n").filter(Boolean).length : 0;
};
