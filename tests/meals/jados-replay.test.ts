/**
 * JADOS Lane C: the replay set is deterministic, matches its golden file, holds no hard-rule
 * breach, and the proposed weights (identity until the ranking owner proposes some) change nothing.
 * Regenerate the golden file only on a deliberate ranking change:
 *   pnpm exec tsx scripts/ranking/jados-replay.ts --write
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildReplay, PROPOSED, summarize, type ReplaySet } from "@/scripts/ranking/jados-replay-set";
import { AVOID_WORDS } from "@/tests/fixtures/jados-ranking/cohorts";

const golden = JSON.parse(readFileSync(join(__dirname, "../fixtures/jados-ranking/replay-golden.json"), "utf8")) as ReplaySet;
const current = buildReplay();

describe("JADOS replay set", () => {
  it("recomputes byte-identical to the golden file", () => {
    expect(JSON.parse(JSON.stringify(current))).toEqual(golden);
  });

  it("is deterministic across two builds", () => {
    expect(JSON.stringify(buildReplay())).toBe(JSON.stringify(current));
  });

  it("holds zero hard-rule breaches, zero Avoid-family hits and no empty slot", () => {
    const summary = summarize(current, buildReplay(PROPOSED), golden);
    expect(summary.hardRuleBreaches).toBe(0);
    expect(summary.emptySlots).toBe(0);
    expect(summary.goldenDiffs).toBe(0);
    const avoidHits = current.slots.flatMap((slot) => {
      const word = AVOID_WORDS[slot.account];
      if (!word) return [];
      // The Avoid family is the first comma segment of the marked name ("chicken breast", "rice").
      return slot.top.flatMap((row) => row.foods)
        .filter((name) => ["chicken breast", "rice"].includes(name.split(",")[0]!.trim().toLowerCase()));
    });
    expect(avoidHits).toEqual([]);
  });

  it("current versus proposed weights: 0 diffs while PROPOSED is the identity", () => {
    const summary = summarize(current, buildReplay(PROPOSED), golden);
    expect(summary.proposedDiffs).toBe(0);
    expect(summary.proposedTop1Changes).toBe(0);
  });

  it("the diff counter sees a reorder (non-vacuity)", () => {
    const flipped = buildReplay({ scale: (plate) => (plate.key.length % 2 === 0 ? 1 : 0.1) });
    const summary = summarize(current, flipped, golden);
    expect(summary.proposedDiffs).toBeGreaterThan(0);
  });
});
