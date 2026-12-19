/** Deterministic JADOS Lane C replay set (top 3 plates per cohort, world, date and slot). */
import type { Food } from "@/lib/foods";
import { UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { COHORTS, PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches } from "@/tests/fixtures/jados-ranking/oracle";
import { closedEligible, CURRENT, dates, openInputsFor, slotsFor, topThree, type ReplayRow, type Weights } from "./jados-core";

export const REPLAY_COHORTS = ["open-control", "vegan", "vegetarian", "pescatarian", "gluten", "peanut",
  "shellfish", "avoid-chicken-rice"] as const;
export const REPLAY_DATES = dates("2026-12-14", 5);
export const REPLAY_SLOTS = slotsFor(4);
export const PROPOSED: Weights = CURRENT;
export type ReplaySlot = { account: string; world: "closed" | "open"; date: string; slot: string; top: ReplayRow[] };
export type ReplaySet = {
  meta: { rankingVersion: string | number; universeVersion: string | number; universeHash: string;
    cohorts: readonly string[]; dates: readonly string[]; slots: number };
  slots: ReplaySlot[];
};
export type ReplaySummary = {
  accounts: number; slotDays: number; rankedRows: number; emptySlots: number; hardRuleBreaches: number; avoidHits: number;
  goldenDiffs: number | "no golden"; proposedDiffs: number; proposedTop1Changes: number;
};
export function buildReplay(weights: Weights = CURRENT): ReplaySet {
  const slots: ReplaySlot[] = [];
  for (const id of REPLAY_COHORTS) {
    const cohort = COHORTS.find((r) => r.id === id)!;
    const closed: Record<string, Food> = Object.fromEntries(closedEligible(cohort, PANTRY).eligible.map((f) => [f.id, f]));
    const open = openInputsFor(cohort);
    for (const world of ["closed", "open"] as const) for (const date of REPLAY_DATES) for (const slot of REPLAY_SLOTS) {
      slots.push({ account: id, world, date, slot: slot.id,
        top: world === "closed" ? topThree(date, slot, closed, undefined, weights) : topThree(date, slot, {}, open, weights) });
    }
  }
  return { meta: { rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION, universeHash: UNIVERSE_HASH,
    cohorts: REPLAY_COHORTS, dates: REPLAY_DATES, slots: REPLAY_SLOTS.length }, slots };
}
const orderKey = (s: ReplaySlot) => s.top.map((r) => r.key).join(" > ");
const where = (s: ReplaySlot) => `${s.account}/${s.world}/${s.date}/${s.slot}`;
export function summarize(current: ReplaySet, proposed: ReplaySet, golden: ReplaySet | null): ReplaySummary {
  const oracle = new Map(COHORTS.map((r) => [r.id, r.oracle]));
  const family = (name: string) => name.split(",")[0]!.trim().toLowerCase();
  const avoided = new Map(COHORTS.map((r) => [r.id, new Set(r.avoidNames.map(family))]));
  const goldenOrder = golden ? new Map(golden.slots.map((s) => [where(s), JSON.stringify(s.top)])) : null;
  const proposedBy = new Map(proposed.slots.map((s) => [where(s), s]));
  let goldenDiffs = 0, proposedDiffs = 0, top1 = 0, hard = 0, avoidHits = 0;
  for (const s of current.slots) {
    const names = s.top.flatMap((r) => r.foods), other = proposedBy.get(where(s));
    hard += breaches(oracle.get(s.account) ?? [], names).length;
    avoidHits += names.filter((n) => avoided.get(s.account)?.has(family(n))).length;
    if (goldenOrder && goldenOrder.get(where(s)) !== JSON.stringify(s.top)) goldenDiffs += 1;
    if (!other || orderKey(other) !== orderKey(s)) proposedDiffs += 1;
    if (!other || other.top[0]?.key !== s.top[0]?.key) top1 += 1;
  }
  if (golden && golden.slots.length !== current.slots.length) goldenDiffs += Math.abs(golden.slots.length - current.slots.length);
  return { accounts: new Set(current.slots.map((s) => `${s.account}/${s.world}`)).size, slotDays: current.slots.length,
    rankedRows: current.slots.reduce((sum, s) => sum + s.top.length, 0),
    emptySlots: current.slots.filter((s) => !s.top.length).length,
    hardRuleBreaches: hard, avoidHits, goldenDiffs: golden ? goldenDiffs : "no golden", proposedDiffs, proposedTop1Changes: top1 };
}
export const formatSummary = (s: ReplaySummary, m: ReplaySet["meta"]): string =>
  `replay: ranking ${m.rankingVersion}, universe ${m.universeVersion} (${m.universeHash.slice(0, 12)})\n`
  + `  accounts (cohort x world)  ${s.accounts}\n  slot-days                  ${s.slotDays}\n`
  + `  ranked rows (top 3)        ${s.rankedRows}\n  slots with no plate        ${s.emptySlots}\n`
  + `  hard-rule breaches         ${s.hardRuleBreaches}\n  Avoid-family hits          ${s.avoidHits}\n`
  + `  diffs vs golden            ${s.goldenDiffs}\n`
  + `  current vs proposed diffs  ${s.proposedDiffs} (top-1 changes ${s.proposedTop1Changes})`;
