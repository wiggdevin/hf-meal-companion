"use client";

// Final Avoid and rules-stamp guard before any Dash plan, recipe, or Favored write.
import type { CoachAction } from "@/lib/coach/actions";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { freshness } from "@/lib/foods/world/freshness";
import { parseRulesStamp, pastBoundary, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import { readRulesState, type RulesState } from "@/lib/foods/world/rules-version-client";
import { getRow } from "@/lib/sync/idb";

type WrittenFood = { name: string; foodRefId: string };
export const onAvoid = (name: string) => `${name} is on your Avoid list, so nothing was saved.`;
export const REFUSED = {
  unstamped: "This one was not checked against your food rules of today, so nothing was saved. Ask for it again.",
  stale: "Your food rules or the food data changed since this was suggested, so nothing was saved. Ask for it again.",
  offline: "I can’t check your food rules right now, so nothing was saved. Connect and try again.",
} as const;

export const foodsWritten = (action: CoachAction): WrittenFood[] | null =>
  action.kind === "set_slot_meal" ? action.items
    : action.kind === "plan_meals" ? [...new Map(action.meals.flatMap((m) => m.items).map((i) => [`${i.foodRefId} ${i.name}`, i])).values()]
    : action.kind === "add_slot_item" ? [action.item]
      : action.kind === "set_slot_item" ? [action]
        : action.kind === "save_recipe" ? action.items.filter((i) => i.verdict === "allowed") : null;

export async function avoidRefusal(h: AccountHandle, foods: readonly WrittenFood[]): Promise<string | null> {
  for (const { name, foodRefId } of foods) {
    let mark: Record<string, unknown> | undefined;
    try { mark = await getRow(h, "user_food_prefs", foodRefId); }
    catch { assertCurrent(h); return `I couldn’t check ${name} against your Avoid list, so nothing was saved. Try again.`; }
    assertCurrent(h);
    if (mark?.status === "avoid" && !mark.deleted_at) return onAvoid(name);
  }
  const held = foods.find(({ name }) => nameOnAvoid(h, name));
  return held ? onAvoid(held.name) : null;
}

export const readRules = (h: AccountHandle): Promise<RulesState | null> => withinBudget(readRulesState(h), "prefs", null);

export function rulesRefusal(stamp: RulesStamp, now: RulesState | null): string | null {
  if (pastBoundary(stamp)) return REFUSED.stale;
  const verdict = freshness(stamp, now?.token ?? null);
  if (!verdict.fresh) return REFUSED[verdict.reason];
  if (now?.ruleBoundaryAt === undefined) return REFUSED.offline;
  return now.ruleBoundaryAt === (stamp.ruleBoundaryAt === null ? null : Date.parse(stamp.ruleBoundaryAt)) ? null : REFUSED.stale;
}

export async function stampRefusal(h: AccountHandle, rules: unknown): Promise<string | null> {
  const stamp = parseRulesStamp(rules);
  if (stamp === null) return REFUSED.unstamped;
  if (pastBoundary(stamp)) return REFUSED.stale;
  const now = await readRules(h);
  assertCurrent(h);
  return rulesRefusal(stamp, now);
}

export async function foodRefusal(h: AccountHandle, action: CoachAction, rules: unknown): Promise<string | null> {
  if (action.kind === "add_to_eats") return rules == null ? null : stampRefusal(h, rules);
  const foods = foodsWritten(action);
  if (foods === null) return null;
  // Re-check local Avoid marks after reading rules so concurrent marks still block the write.
  return await avoidRefusal(h, foods) ?? await stampRefusal(h, rules) ?? await avoidRefusal(h, foods);
}
