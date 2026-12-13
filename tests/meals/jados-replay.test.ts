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
    expect(summary.avoidHits).toBe(0);
    // Non-vacuity: the Avoid cohort is in the set, and its marked names are what the counter reads.
    expect(current.slots.some((slot) => slot.account === "avoid-chicken-rice" && slot.top.length > 0)).toBe(true);
  });

  it("current versus proposed weights: 0 diffs while PROPOSED is the identity", () => {
    const summary = summarize(current, buildReplay(PROPOSED), golden);
    expect(summary.proposedDiffs).toBe(0);
    expect(summary.proposedTop1Changes).toBe(0);
  });

  it("the breach and Avoid counters see a forged bad row (non-vacuity)", () => {
    const row = { key: "forged", name: "forged", score: 1, foods: ["Chicken breast", "Shrimp, cooked"],
      macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 } };
    const forged: ReplaySet = { meta: current.meta, slots: [
      { account: "avoid-chicken-rice", world: "open", date: "2026-12-14", slot: "x", top: [row] },
      { account: "shellfish", world: "open", date: "2026-12-14", slot: "x", top: [row] }] };
    const summary = summarize(forged, forged, null);
    expect(summary.avoidHits).toBe(1);
    expect(summary.hardRuleBreaches).toBeGreaterThan(0);
  });

  it("the diff counter sees a reorder (non-vacuity)", () => {
    const flipped = buildReplay({ scale: (plate) => (plate.key.length % 2 === 0 ? 1 : 0.1) });
    const summary = summarize(current, flipped, golden);
    expect(summary.proposedDiffs).toBeGreaterThan(0);
  });
});
