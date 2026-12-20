"use client";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { setFoodMembership } from "@/lib/foods/prefs-client";
import { loadStore, upsertFood } from "@/lib/store";
import type { Food } from "@/lib/foods";
import { STARTERS, starterExcludedByCurrentRules, starterFood, starterSelectionValid, type Starter, type StarterMark } from "@/lib/foods/starter";
import { loadConstraints, type Profile } from "@/lib/constraints-client";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import { loadRuleReview } from "@/lib/rule-review-client";
import type { ProfileInstance } from "@/lib/policy/profiles/types";

type FreshRules = { profile: Profile; instances: readonly ProfileInstance[] };
export type StarterWriter = {
  existing: () => Record<string, Food>; mark: (food: Food, h: AccountHandle) => Promise<void>;
  save: (food: Food) => void; freshRules?: (h: AccountHandle) => Promise<FreshRules | null>;
};
async function readFreshRules(h: AccountHandle): Promise<FreshRules | null> {
  try {
    const [c, review, profiles] = await Promise.all([loadConstraints({ account: h }), loadRuleReview({ account: h }), fetchProfileInstances(h)]);
    return c && review && !review.required ? { profile: c.profile, instances: profiles.instances } : null;
  } catch { return null; }
}
export const defaultStarterWriter: StarterWriter = {
  existing: () => loadStore().foods,
  mark: async (food, h) => { await setFoodMembership(food.name, food.status === "neutral" ? null : food.status, { food, account: h, acknowledge: false, note: food.note ?? null }); },
  save: (food) => { upsertFood(food); }, freshRules: readFreshRules,
};
const STARTER_WRITE_CONCURRENCY = 4;
export const STARTER_RULE_CHANGED_ERROR = "A rule just changed what's safe to eat — go back to Foods and choose again.";
export const STARTER_RULES_UNAVAILABLE_ERROR = "Couldn’t verify your food rules. Go back to Foods and retry.";

export async function persistStarterSelection(
  marks: Readonly<Record<string, StarterMark>>, allowed: readonly Starter[],
  deps: StarterWriter = defaultStarterWriter, kind: "reviewed" | "suggested" = "reviewed", flags: readonly string[] = [],
): Promise<number> {
  const selected = Object.entries(marks).filter(([, m]) => m === "eats").map(([id]) => id);
  if (!starterSelectionValid(selected, allowed)) throw new Error("Pick two foods in each group (or every food a group has) to finish.");
  const allowedIds = new Set(allowed.map((i) => i.id)), knownIds = new Set(STARTERS.map((i) => i.id)), h = accountHandle();
  const fresh = deps.freshRules ? await deps.freshRules(h) : null;
  if (deps.freshRules && !fresh) throw new Error(STARTER_RULES_UNAVAILABLE_ERROR);
  const asOf = new Date();
  const freshExcluded = fresh ? new Set(STARTERS.filter((i) => starterExcludedByCurrentRules(i, fresh.profile, fresh.instances, asOf, flags)).map((i) => i.id)) : null;
  if (freshExcluded && !starterSelectionValid(selected.filter((id) => !freshExcluded.has(id)), allowed.filter((i) => !freshExcluded.has(i.id)))) throw new Error(STARTER_RULE_CHANGED_ERROR);
  const existingAll = Object.values(deps.existing()), toWrite: Food[] = [];
  for (const [id, mark] of Object.entries(marks)) {
    if (mark === "neutral" || !knownIds.has(id) || (mark === "eats" && (!allowedIds.has(id) || freshExcluded?.has(id)))) continue;
    const food = { ...starterFood(id, mark), ...(kind === "suggested" ? { note: "Starter suggestion — review this food" } : {}) };
    const existing = existingAll.find((i) => i.id === food.id || i.name.toLowerCase() === food.name.toLowerCase());
    if (existing?.status === mark || (kind === "suggested" && existing && existing.status !== "neutral")) continue;
    toWrite.push(kind === "suggested" && existing ? { ...food, note: existing.note } : food);
  }
  for (let i = 0; i < toWrite.length; i += STARTER_WRITE_CONCURRENCY) {
    // Use allSettled so a sibling write never escapes in flight before a retry snapshots existing rows.
    const settled = await Promise.allSettled(toWrite.slice(i, i + STARTER_WRITE_CONCURRENCY).map(async (food) => {
      await deps.mark(food, h); assertCurrent(h); deps.save(food);
    }));
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }
  return toWrite.length;
}
export function starterMarksStand(marks: Readonly<Record<string, StarterMark>>, allowed: readonly Starter[], existing: () => Record<string, Food> = defaultStarterWriter.existing): boolean {
  const allowedIds = new Set(allowed.map((i) => i.id)), knownIds = new Set(STARTERS.map((i) => i.id)), foods = Object.values(existing());
  return Object.entries(marks).every(([id, mark]) => {
    if (mark === "neutral" || !knownIds.has(id) || (mark === "eats" && !allowedIds.has(id))) return true;
    const food = starterFood(id, mark);
    return foods.find((i) => i.id === food.id || i.name.toLowerCase() === food.name.toLowerCase())?.status === mark;
  });
}
