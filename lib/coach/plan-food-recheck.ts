"use client";

/**
 * JG-002: the last check before a Dash plan or recipe write. The food's verdict was made during the
 * turn; the person may have put it on Avoid, or changed a rule, since then.
 *
 * 1. This phone's Avoid marks, by ref and by name family. No network, so they always count offline.
 *    A mark that cannot be read refuses: an unread mark is not a clear one.
 * 2. The rules token the turn was asked under (lib/coach/turn-rules.ts) against the server's current
 *    one, by the app's own rule (lib/foods/world/freshness.ts). Moved, missing or unreadable (also
 *    offline) refuses. `rules` undefined means the caller has no turn (Plan, the recipe hub), and
 *    only step 1 runs.
 *
 * It never clears a food and never reads Jev: it can only refuse what the turn allowed.
 */
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { freshness, type RulesToken } from "@/lib/foods/world/freshness";
import { readRulesState } from "@/lib/foods/world/rules-version-client";
import { getRow } from "@/lib/sync/idb";

/** The foods this action would write; null for a kind that writes none. */
function foodsWritten(action: CoachAction): GroundedActionItem[] | null {
  if (action.kind === "set_slot_meal") return action.items;
  if (action.kind === "add_slot_item") return [action.item];
  // The rest of a recipe's items are left out by applySaveRecipe, with its own notice.
  return action.kind === "save_recipe" ? action.items.filter((item) => item.verdict === "allowed") : null;
}

const onAvoid = (name: string) => `${name} is on your Avoid list, so nothing was saved.`;
const REFUSED = {
  unstamped: "This one was not checked against your food rules of today, so nothing was saved. Ask for it again.",
  stale: "Your food rules or the food data changed since this was suggested, so nothing was saved. Ask for it again.",
  offline: "I can’t check your food rules right now, so nothing was saved. Connect and try again.",
} as const;

/** Why this action may not be written now, or null. Throws when the account changed meanwhile. */
export async function foodRefusal(
  h: AccountHandle, action: CoachAction, rules: RulesToken | null | undefined,
): Promise<string | null> {
  const foods = foodsWritten(action);
  if (foods === null) return null;
  for (const { name, foodRefId } of foods) {
    if (nameOnAvoid(h, name)) return onAvoid(name);
    let mark: Record<string, unknown> | undefined;
    try { mark = await getRow(h, "user_food_prefs", foodRefId); }
    catch {
      assertCurrent(h);
      return `I couldn’t check ${name} against your Avoid list, so nothing was saved. Try again.`;
    }
    assertCurrent(h);
    if (mark?.status === "avoid" && !mark.deleted_at) return onAvoid(name);
  }
  if (rules === undefined) return null;
  if (rules === null) return REFUSED.unstamped;
  const now = await readRulesState(h);
  assertCurrent(h);
  const verdict = freshness(rules, now?.token ?? null);
  if (!verdict.fresh) return REFUSED[verdict.reason];
  // A mark made on this phone while the rules were being read.
  const late = foods.find(({ name }) => nameOnAvoid(h, name));
  return late ? onAvoid(late.name) : null;
}
