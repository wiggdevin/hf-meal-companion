/**
 * JADOS Lane C: the deterministic replay set (plan §03 "Replay current versus proposed rankings on
 * the same account snapshots before changing weights").
 *
 * Fixed synthetic account snapshots (tests/fixtures/jados-ranking/cohorts.ts) → the ranked top three
 * plates per slot, per date, in both food worlds. The current set is the app's own ranking; a
 * proposed set re-scores the same candidates with other weights. Nothing here changes a weight:
 * PROPOSED equals CURRENT until the ranking owner supplies one, so the diff is 0 by construction.
 *
 * Pure and clock-free: no timestamps or durations in the output, so two runs are byte-identical.
 */
import type { Food } from "@/lib/foods";
import { UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { COHORTS, PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches } from "@/tests/fixtures/jados-ranking/oracle";
import {
  closedEligible, CURRENT, dates, openInputsFor, slotsFor, topThree, type ReplayRow, type Weights,
} from "./jados-core";

export const REPLAY_COHORTS = ["open-control", "vegan", "vegetarian", "pescatarian", "gluten", "peanut",
  "shellfish", "avoid-chicken-rice"] as const;
export const REPLAY_DATES = dates("2026-12-14", 5);
export const REPLAY_SLOTS = slotsFor(4);

/** Until the ranking owner proposes weights, the proposed set is the current one. */
export const PROPOSED: Weights = CURRENT;

export type ReplaySlot = { account: string; world: "closed" | "open"; date: string; slot: string; top: ReplayRow[] };
export type ReplaySet = {
  meta: { rankingVersion: string | number; universeVersion: string | number; universeHash: string;
    cohorts: readonly string[]; dates: readonly string[]; slots: number };
  slots: ReplaySlot[];
};

export function buildReplay(weights: Weights = CURRENT): ReplaySet {
  const slots: ReplaySlot[] = [];
  for (const id of REPLAY_COHORTS) {
    const cohort = COHORTS.find((row) => row.id === id)!;
    const closed: Record<string, Food> = Object.fromEntries(closedEligible(cohort, PANTRY).eligible
      .map((food) => [food.id, food]));
    const open = openInputsFor(cohort);
    for (const world of ["closed", "open"] as const) {
      for (const date of REPLAY_DATES) {
        for (const slot of REPLAY_SLOTS) {
          slots.push({ account: id, world, date, slot: slot.id,
            top: world === "closed" ? topThree(date, slot, closed, undefined, weights) : topThree(date, slot, {}, open, weights) });
        }
      }
    }
  }
  return { meta: { rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION, universeHash: UNIVERSE_HASH,
    cohorts: REPLAY_COHORTS, dates: REPLAY_DATES, slots: REPLAY_SLOTS.length }, slots };
}

const orderKey = (slot: ReplaySlot) => slot.top.map((row) => row.key).join(" > ");
const where = (slot: ReplaySlot) => `${slot.account}/${slot.world}/${slot.date}/${slot.slot}`;

export type ReplaySummary = {
  accounts: number; slotDays: number; rankedRows: number; emptySlots: number; hardRuleBreaches: number; avoidHits: number;
  goldenDiffs: number | "no golden"; proposedDiffs: number; proposedTop1Changes: number;
};

/** Counts for the report. A diff is a slot-day whose ordered top three differs. */
export function summarize(current: ReplaySet, proposed: ReplaySet, golden: ReplaySet | null): ReplaySummary {
  const oracle = new Map(COHORTS.map((row) => [row.id, row.oracle]));
  // An Avoid mark covers its family: the first comma segment of the marked name ("Chicken breast", "Rice").
  const family = (name: string) => name.split(",")[0]!.trim().toLowerCase();
  const avoided = new Map(COHORTS.map((row) => [row.id, new Set(row.avoidNames.map(family))]));
  const goldenOrder = golden ? new Map(golden.slots.map((slot) => [where(slot), JSON.stringify(slot.top)])) : null;
  const proposedBy = new Map(proposed.slots.map((slot) => [where(slot), slot]));
  let goldenDiffs = 0;
  let proposedDiffs = 0;
  let top1 = 0;
  let hard = 0;
  let avoidHits = 0;
  for (const slot of current.slots) {
    const names = slot.top.flatMap((row) => row.foods);
    hard += breaches(oracle.get(slot.account) ?? [], names).length;
    avoidHits += names.filter((name) => avoided.get(slot.account)?.has(family(name))).length;
    if (goldenOrder && goldenOrder.get(where(slot)) !== JSON.stringify(slot.top)) goldenDiffs += 1;
    const other = proposedBy.get(where(slot));
    if (!other || orderKey(other) !== orderKey(slot)) proposedDiffs += 1;
    if (!other || other.top[0]?.key !== slot.top[0]?.key) top1 += 1;
  }
  if (golden && golden.slots.length !== current.slots.length) goldenDiffs += Math.abs(golden.slots.length - current.slots.length);
  return {
    accounts: new Set(current.slots.map((slot) => `${slot.account}/${slot.world}`)).size,
    slotDays: current.slots.length,
    rankedRows: current.slots.reduce((sum, slot) => sum + slot.top.length, 0),
    emptySlots: current.slots.filter((slot) => slot.top.length === 0).length,
    hardRuleBreaches: hard,
    avoidHits,
    goldenDiffs: golden ? goldenDiffs : "no golden",
    proposedDiffs, proposedTop1Changes: top1,
  };
}

export function formatSummary(summary: ReplaySummary, meta: ReplaySet["meta"]): string {
  return [
    `replay: ranking ${meta.rankingVersion}, universe ${meta.universeVersion} (${meta.universeHash.slice(0, 12)})`,
    `  accounts (cohort x world)  ${summary.accounts}`,
    `  slot-days                  ${summary.slotDays}`,
    `  ranked rows (top 3)        ${summary.rankedRows}`,
    `  slots with no plate        ${summary.emptySlots}`,
    `  hard-rule breaches         ${summary.hardRuleBreaches}`,
    `  Avoid-family hits          ${summary.avoidHits}`,
    `  diffs vs golden            ${summary.goldenDiffs}`,
    `  current vs proposed diffs  ${summary.proposedDiffs} (top-1 changes ${summary.proposedTop1Changes})`,
  ].join("\n");
}
