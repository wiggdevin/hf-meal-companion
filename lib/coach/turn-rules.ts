"use client";

/**
 * JG-002: the rules token a Dash turn was asked under, read BEFORE the turn is posted. The server
 * judges its foods after that, so a rule written at any later moment moves the token away from this
 * one and the dispatcher refuses (lib/coach/plan-food-recheck.ts). A token read during or after the
 * turn could hide a rule written in between.
 *
 * Known cost: the evidence clock is global and also moves when a food is looked up for the first
 * time by anyone, so a turn that does that refuses its own plan write once. Asking again works.
 */
import { postTurn } from "@/lib/coach-client";
import type { AccountHandle } from "@/lib/device/account";
import { parseRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { readRulesState } from "@/lib/foods/world/rules-version-client";

/** A slow read never holds the question up for longer; the turn then goes out with no stamp. */
export const RULES_READ_MS = 2_000;

/**
 * The stamp of each turn still without an answer. A Retry sends the same message id and may get
 * the answer the server saved the first time, so it keeps the first stamp, never a newer one.
 */
const unanswered = new Map<string, RulesToken | null>();

/** The stamp a ledger entry carries. An entry restored from the cache may be malformed, or have none. */
export const rulesOf = (entry: { rules?: unknown }): RulesToken | null => parseRulesToken(entry.rules);

async function currentToken(h: AccountHandle): Promise<RulesToken | null> {
  let timer!: ReturnType<typeof setTimeout>;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), RULES_READ_MS); });
  return Promise.race([readRulesState(h).then((state) => state?.token ?? null), late])
    .finally(() => clearTimeout(timer));
}

export async function postTurnUnderRules(
  h: AccountHandle | null, ...[request, options]: Parameters<typeof postTurn>
): Promise<Awaited<ReturnType<typeof postTurn>> & { rules: RulesToken | null }> {
  let rules = unanswered.get(request.messageId);
  if (rules === undefined) {
    rules = h === null ? null : await currentToken(h);
    unanswered.set(request.messageId, rules);
  }
  const response = await postTurn(request, options);
  unanswered.delete(request.messageId);
  return { ...response, rules };
}
