/**
 * JADOS Lane C replay: recompute the ranked top three per slot for the fixed synthetic accounts,
 * compare with the golden file, diff current against proposed weights, and print the counts.
 *
 *   pnpm exec tsx scripts/ranking/jados-replay.ts           # print the summary (two passes)
 *   pnpm exec tsx scripts/ranking/jados-replay.ts --write   # rewrite the golden file
 *
 * The summary is computed twice from scratch and printed twice; the run fails if the two passes
 * differ, if any hard-rule breach is found, or if the current ranking drifts from the golden file.
 * No network, no database, no clock.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReplay, formatSummary, PROPOSED, summarize, type ReplaySet } from "./jados-replay-set";

const GOLDEN = join(process.cwd(), "tests/fixtures/jados-ranking/replay-golden.json");

function readGolden(): ReplaySet | null {
  try {
    return JSON.parse(readFileSync(GOLDEN, "utf8")) as ReplaySet;
  } catch {
    return null;
  }
}

function pass(golden: ReplaySet | null): { text: string; set: ReplaySet; failed: boolean } {
  const current = buildReplay();
  const proposed = buildReplay(PROPOSED);
  const summary = summarize(current, proposed, golden);
  const failed = summary.hardRuleBreaches > 0 || summary.avoidHits > 0 || (summary.goldenDiffs !== "no golden" && summary.goldenDiffs > 0);
  return { text: formatSummary(summary, current.meta), set: current, failed };
}

const write = process.argv.includes("--write");
const golden = write ? null : readGolden();
const first = pass(golden);
const second = pass(golden);
console.log(`[pass 1]\n${first.text}\n[pass 2]\n${second.text}`);
const identical = first.text === second.text && JSON.stringify(first.set) === JSON.stringify(second.set);
console.log(`deterministic: ${identical ? "yes" : "NO"}`);
if (write) {
  writeFileSync(GOLDEN, `${JSON.stringify(first.set, null, 1)}\n`);
  console.log(`wrote ${GOLDEN.slice(process.cwd().length + 1)}`);
}
if (!identical || first.failed) process.exitCode = 1;
