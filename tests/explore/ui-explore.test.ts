/** Bombadil 0.9.0 takes a trace file, and the trace is binary: `bombadil trace --json` lists its states. */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bombadilArgs, countStates, tracePath } from "../../scripts/readiness/ui-explore.lib.mjs";

const dirs: string[] = [];
const dir = () => { dirs.push(mkdtempSync(join(tmpdir(), "explore-test-"))); return dirs.at(-1)!; };
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Stands in for the binary: answers `trace <file> --json` with one line per state. */
const reader = (states: number, exit = 0) => {
  const path = join(dir(), "bombadil");
  writeFileSync(path, `#!/bin/sh\n[ "$1 $3" = "trace --json" ] || exit 9\n${"echo '{}'\n".repeat(states)}exit ${exit}\n`);
  chmodSync(path, 0o755); return path;
};

describe("ui explore and Bombadil 0.9.0", () => {
  it("asks for the trace as a file inside the run folder", () => {
    const output = dir(), size = { width: 390, height: 844 };
    const args: string[] = bombadilArgs({ debugPort: 1, time: "1s", size, output, url: "http://localhost:3000/" });
    expect(args).toContain(`--output-path=${join(output, "trace.jsonl")}`);
    expect(tracePath(output)).toBe(join(output, "trace.jsonl"));
  });
  it("counts states with the trace reader, not by the newline bytes of the binary file", () => {
    const output = dir();
    writeFileSync(join(output, "trace.jsonl"), Buffer.from("BMBDTRC\n\n\u0001\n\u0002\n\u0003\n\u0004\n"));
    expect(countStates(reader(2), output)).toBe(2);
  });
  it("records no states when there is no trace or it cannot be read", () => {
    const output = dir();
    expect(countStates(reader(2), output)).toBe(0);
    writeFileSync(join(output, "trace.jsonl"), "not a trace");
    expect(countStates(reader(2, 1), output)).toBe(0);
  });
});
