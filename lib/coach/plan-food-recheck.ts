"use client";

/**
 * JG-002: the last check before a Dash plan, recipe or Favored write. The food's verdict was made during the
 * turn; the person may have put it on Avoid, or changed a rule, since then.
 *
 * 1. This phone's Avoid marks, by ref and by name family. No network, so they always count offline.
 *    A mark that cannot be read refuses: an unread mark is not a clear one.
 * 2. The stamp the server put on the answer (lib/foods/world/rules-stamp.ts) against the server's
 *    rules now: both counters (lib/foods/world/freshness.ts) and the next instant a dated rule
 *    changes. Moved, passed, missing or unreadable (also offline) refuses. Every caller shows a
 *    server answer (the chat, Plan, the recipe hub), so there is no write without a stamp.
 *
 * It never clears a food and never reads Jev: it can only refuse what the turn allowed.
 */
import type { CoachAction } from "@/lib/coach/actions";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { freshness } from "@/lib/foods/world/freshness";
import { parseRulesStamp, pastBoundary, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import { readRulesState, type RulesState } from "@/lib/foods/world/rules-version-client";
import { getRow } from "@/lib/sync/idb";

type WrittenFood = { name: string; foodRefId: string };

/** The foods this action would write; null for a kind that writes none. */
export function foodsWritten(action: CoachAction): WrittenFood[] | null {
  if (action.kind === "set_slot_meal") return action.items;
  if (action.kind === "add_slot_item") return [action.item];
  // The line it resizes is checked by its own name at the write (lib/coach/plan-write.ts).
  if (action.kind === "set_slot_item") return [action];
  // The rest of a recipe's items are left out by applySaveRecipe, with its own notice.
  return action.kind === "save_recipe" ? action.items.filter((item) => item.verdict === "allowed") : null;
}

export const onAvoid = (name: string) => `${name} is on your Avoid list, so nothing was saved.`;
export const REFUSED = {
  unstamped: "This one was not checked against your food rules of today, so nothing was saved. Ask for it again.",
  stale: "Your food rules or the food data changed since this was suggested, so nothing was saved. Ask for it again.",
  offline: "I can’t check your food rules right now, so nothing was saved. Connect and try again.",
} as const;

/** Why this phone's own Avoid marks hold one of these foods, or null. No network. */
export async function avoidRefusal(h: AccountHandle, foods: readonly WrittenFood[]): Promise<string | null> {
  for (const { name, foodRefId } of foods) {
    let mark: Record<string, unknown> | undefined;
    try { mark = await getRow(h, "user_food_prefs", foodRefId); }
    catch {
      assertCurrent(h);
      return `I couldn’t check ${name} against your Avoid list, so nothing was saved. Try again.`;
    }
    assertCurrent(h);
    if (mark?.status === "avoid" && !mark.deleted_at) return onAvoid(name);
  }
  // Last, and in one tick: a mark made here while the rows were being read counts.
  const held = foods.find(({ name }) => nameOnAvoid(h, name));
  return held ? onAvoid(held.name) : null;
}

/** The server's rules now, or null. Bounded, its body too: a plan write asks while its date's queue waits. */
export const readRules = (h: AccountHandle): Promise<RulesState | null> =>
  withinBudget(readRulesState(h), "prefs", null);

/** Why a stamp no longer stands for the rules the server has now, or null when it does. Pure. */
export function rulesRefusal(stamp: RulesStamp, now: RulesState | null): string | null {
  if (pastBoundary(stamp)) return REFUSED.stale;
  const verdict = freshness(stamp, now?.token ?? null);
  if (!verdict.fresh) return REFUSED[verdict.reason];
  // A rule date this phone cannot read is never read as "none". Another one than the stamp's means
  // the stamped date has passed, whatever this phone's own clock says.
  if (now?.ruleBoundaryAt === undefined) return REFUSED.offline;
  const stamped = stamp.ruleBoundaryAt === null ? null : Date.parse(stamp.ruleBoundaryAt);
  return now.ruleBoundaryAt === stamped ? null : REFUSED.stale;
}

/** The answer's stamp against the rules of now; no stamp, or no answer from the server, refuses. */
export async function stampRefusal(h: AccountHandle, rules: unknown): Promise<string | null> {
  const stamp = parseRulesStamp(rules);
  if (stamp === null) return REFUSED.unstamped;
  if (pastBoundary(stamp)) return REFUSED.stale;
  const now = await readRules(h);
  assertCurrent(h);
  return rulesRefusal(stamp, now);
}

/** Why this action may not be written now, or null. Throws when the account changed meanwhile. */
export async function foodRefusal(
  h: AccountHandle, action: CoachAction, rules: unknown,
): Promise<string | null> {
  // A Favored mark: Confirm lifts the person's own Avoid mark (lib/coach/apply-prefs.ts), never a
  // rule, so an answer that carries a stamp must still stand. The server stamps no answer that only
  // marks a food Favored (lib/server/rules-stamp.ts `needsStamp`); that one is not checked here, and
  // a rule changed since the answer is not seen (JG-001, open).
  if (action.kind === "add_to_eats") return rules == null ? null : stampRefusal(h, rules);
  const foods = foodsWritten(action);
  if (foods === null) return null;
  // Asked again after the rules read: a mark made on this phone meanwhile counts.
  return await avoidRefusal(h, foods) ?? await stampRefusal(h, rules)
    ?? await avoidRefusal(h, foods);
}
