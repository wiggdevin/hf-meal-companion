/** Replays JADOS Lane C rankings twice for determinism and checks against golden (`--write` updates). */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReplay, formatSummary, PROPOSED, summarize, type ReplaySet } from "./jados-replay-set";
const GOLDEN = join(process.cwd(), "tests/fixtures/jados-ranking/replay-golden.json");
const readGolden = (): ReplaySet | null => { try { return JSON.parse(readFileSync(GOLDEN, "utf8")) as ReplaySet; } catch { return null; } };
function pass(golden: ReplaySet | null) {
  const current = buildReplay(), summary = summarize(current, buildReplay(PROPOSED), golden);
  const failed = summary.hardRuleBreaches > 0 || summary.avoidHits > 0
    || (summary.goldenDiffs !== "no golden" && summary.goldenDiffs > 0);
  return { text: formatSummary(summary, current.meta), set: current, failed };
}
const write = process.argv.includes("--write"), golden = write ? null : readGolden();
const first = pass(golden), second = pass(golden);
console.log(`[pass 1]\n${first.text}\n[pass 2]\n${second.text}`);
const identical = first.text === second.text && JSON.stringify(first.set) === JSON.stringify(second.set);
console.log(`deterministic: ${identical ? "yes" : "NO"}`);
if (write) {
  writeFileSync(GOLDEN, `${JSON.stringify(first.set, null, 1)}\n`);
  console.log(`wrote ${GOLDEN.slice(process.cwd().length + 1)}`);
}
if (!identical || first.failed) process.exitCode = 1;
