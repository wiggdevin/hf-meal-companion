"use client";

/**
 * `add_to_shopping_list`'s write and its Undo: the same manual-line client the Foods tab's own
 * Shopping screen uses (`lib/shopping-client.ts`), so a coach-added line is an ordinary manual line
 * — nothing about it says the coach wrote it.
 *
 * Shopping is gated per account (`lib/recipe-access-client.ts` `recipeAccessForCurrentAccount`,
 * mirroring the server's `recipeAccessEnabled`): checked before the write so a disabled account
 * gets one clear reason instead of a client write failing partway through.
 */

import type { CoachAction } from "@/lib/coach/actions";
import { acrossTabs } from "@/lib/coach/action-lock";
import { alreadyDone, dateInZone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoToken }
  from "@/lib/coach/apply-shared";
import { replayId } from "@/lib/coach/replay";
import { AccountChanged, accountHandle, accountKey, assertCurrent, isCurrent, rethrowAccountChanged,
  type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { addToCurrentShoppingList, deleteShoppingLine, getShoppingPeriod, shoppingAnswerStatus,
  shoppingRefused } from "@/lib/shopping-client";
import type { ShoppingLine } from "@/lib/shopping/types";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";

export const SHOPPING_UNAVAILABLE_REASON = SHOPPING_COMING_SOON;
const SHOPPING_RETRY_REASON = "Those items did not save. Try again.";
/** W020: lines that saved before an account switch stay on that account's list and the card has
 *  no Undo for them. "May": a switch inside one try loses that try's answer, so the apply cannot
 *  tell which lines landed. No item names: the card may already show for the account that took over. */
export const SHOPPING_SWITCH_PARTIAL_REASON = "The account changed while adding. Some items may "
  + "have been added before the change, and this card can't undo them. Remove them in Shopping.";

/** The apply's AccountChanged once an add was sent: still an account change to every caller
 *  (`instanceof`), but its message, which the card shows, reports the possible partial add. */
class ShoppingAddInterrupted extends AccountChanged {
  constructor() { super(); this.message = SHOPPING_SWITCH_PARTIAL_REASON; }
}

function uniqueLines(lines: readonly ShoppingLine[]): ShoppingLine[] {
  return [...new Map(lines.map((line) => [line.id, line])).values()];
}

function namesOf(names: readonly string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** W020: a rollback that could not take every line back leaves a partial add the card cannot
 *  undo (the result carries no token), so it says which lines stayed and where to remove them.
 *  `kept`: the route refused to remove them, so they are on the list. `maybe`: no answer was read
 *  (an add or a delete that may have landed), so the card cannot say either way. */
function leftBehindReason(kept: readonly string[], maybe: readonly string[]): string {
  if (kept.length === 0 && maybe.length === 0) return SHOPPING_RETRY_REASON;
  const it = kept.length + maybe.length === 1 ? "it" : "them";
  if (maybe.length === 0) {
    return `Not every item saved. ${namesOf(kept)} ${kept.length === 1 ? "is" : "are"} still on your list, `
      + `and this card can't undo ${it}. Remove ${it} in Shopping.`;
  }
  if (kept.length === 0) {
    return `I couldn't confirm that every item saved. ${namesOf(maybe)} may still be on your list, `
      + `and this card can't undo ${it}. Check Shopping and remove ${it} there.`;
  }
  return `I couldn't confirm that every item saved. ${namesOf(kept)} ${kept.length === 1 ? "is" : "are"} still on your list, `
    + `and ${namesOf(maybe)} may be too. This card can't undo them. Check Shopping and remove them there.`;
}

/** Sorts the rollback's outcome per line: taken back by us, gone already (404: somebody else
 *  removed it), refused (4xx: still on the list), or unknown (no answer read, or 409: changed or
 *  removed elsewhere). */
function rollbackOutcome(result: PromiseSettledResult<void>): "taken" | "gone" | "kept" | "maybe" {
  if (result.status === "fulfilled") return "taken";
  const status = shoppingAnswerStatus(result.reason);
  if (status === 404) return "gone";
  return status !== 409 && shoppingRefused(result.reason) ? "kept" : "maybe";
}

function unique(names: readonly string[]): string[] {
  return [...new Set(names)];
}

type ShoppingAction = Extract<CoachAction, { kind: "add_to_shopping_list" }>;
type ShoppingToken = Extract<UndoToken, { kind: "add_to_shopping_list" }>;

/** Per item, how often this card's own rollback took its line back. The server keeps a deleted
 *  line under its request id, so a Retry of that item needs a new one. Only a delete the server
 *  confirmed counts: a line somebody else removed keeps its id, and stays removed. */
const retriesKey = (h: AccountHandle, action: ShoppingAction) =>
  accountKey(h, `coach-shopping-retry:${action.actionId}`);

function readRetries(key: string): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}; } catch { return {}; }
}

function writeRetries(key: string, retries: Record<string, number>): void {
  try { localStorage.setItem(key, JSON.stringify(retries)); }
  catch { /* Without it a Retry finds the deleted line and says so; it never adds one twice. */ }
}

/** The names an earlier try of this card may have left on the list: a later answer that saves one
 *  settles it, and a refusal does not (a 429 says nothing about the add whose answer was lost). */
const maybeKey = (h: AccountHandle, action: ShoppingAction) =>
  accountKey(h, `coach-shopping-maybe:${action.actionId}`);

function readMaybe(key: string): string[] {
  try {
    const held = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(held) ? held.filter((name): name is string => typeof name === "string") : [];
  } catch { return []; }
}

function writeMaybe(key: string, names: readonly string[]): void {
  try {
    if (names.length > 0) localStorage.setItem(key, JSON.stringify(names));
    else localStorage.removeItem(key);
  } catch { /* Without it the next try of this card speaks for itself only. */ }
}

/** JG-004: the server answers an id it has seen with that same row, also when the person removed
 *  it since. A new line is revision 1, so only a changed one is looked up on its list. */
async function splitRemoved(lines: ShoppingLine[], account: AccountHandle,
): Promise<{ live: ShoppingLine[]; removed: ShoppingLine[] }> {
  const changed = lines.filter((line) => line.revision > 1);
  const listed = new Set<string>();
  for (const periodId of new Set(changed.map((line) => line.periodId))) {
    assertCurrent(account);
    const list = await getShoppingPeriod(periodId, account);
    assertCurrent(account);
    if (list.readComplete === false) throw new Error("partial list");
    for (const line of list.lines) listed.add(line.id);
  }
  const removed = changed.filter((line) => !listed.has(line.id));
  return { live: lines.filter((line) => !removed.includes(line)), removed };
}

function today(ctx: Pick<ApplyContext, "tz" | "now">): string | null {
  const tz = ctx.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  return dateInZone(ctx.now ?? new Date(), tz);
}

/**
 * One shopping add at a time for the account, its rollback included, in every tab: a line one run
 * takes back is then never a line another run has just been given.
 */
export async function applyAddToShoppingList(
  action: ShoppingAction, ctx: ApplyContext,
): Promise<ApplyResult | AlreadyDone> {
  const account = ctx.account ?? accountHandle();
  return acrossTabs(accountKey(account, "coach-shopping:lock"), (exclusive) =>
    addInTurn(action, ctx, account, exclusive));
}

async function addInTurn(
  action: ShoppingAction, ctx: ApplyContext, account: AccountHandle, exclusive: boolean,
): Promise<ApplyResult | AlreadyDone> {
  // One account for the whole apply (audit 2026-10-08 §4): the gate, both tries and the rollback
  // all run as the account bound when the apply started. A switch part-way throws AccountChanged
  // (the apply path's existing contract) instead of writing to the new account's list.
  const enabled = await recipeAccessForCurrentAccount(account);
  if (!enabled) return { status: "failed", reason: SHOPPING_UNAVAILABLE_REASON };
  const date = today(ctx);
  if (!date) return { status: "failed", reason: "Could not read today's date." };
  // One id per item for both tries (DeepSeek audit round 9), and for every later apply of this card
  // (JG-004): an add that saved but lost its answer gets that same row back, never a second one.
  const retryKey = retriesKey(account, action);
  const retries = readRetries(retryKey);
  const idsOf = (names: readonly string[]) => Promise.all(names.map((name) =>
    replayId(account, action, `${retries[name] ?? 0}:${name}`)));
  const saved: ShoppingLine[] = [];
  /** The lines this run itself made, with the item each is for: the only ones it may take back. */
  const created = new Map<string, string>();
  // Names a try failed for without the route refusing it: that add may still have saved, whatever a
  // later try says, until one answers with the line.
  const held = maybeKey(account, action);
  let uncertain = readMaybe(held);
  const keep = (asked: readonly string[], add: Awaited<ReturnType<typeof addToCurrentShoppingList>>) => {
    saved.push(...add.lines);
    for (const [id, name] of add.created) created.set(id, name);
    const landed = new Set([...asked.filter((name) => !add.failed.includes(name)), ...add.lines.map((line) => line.name)]);
    uncertain = unique([...uncertain, ...add.uncertain]).filter((name) => !landed.has(name));
  };
  try {
    // Held before the first add leaves, so a run that is cut off is still owned up to.
    writeMaybe(held, unique([...uncertain, ...action.names]));
    // From here on a switch can leave lines behind; before here (the gate) it wrote nothing.
    const first = await addToCurrentShoppingList(action.names, date, ctx.tz,
      await idsOf(action.names), account);
    keep(action.names, first);
    // One retry for what failed; if anything still did not save, the card says so and the saved
    // part is taken back, so the list never holds half of an add the card calls failed (DeepSeek
    // audit round 8: a partial-add notice reached no screen).
    if (first.failed.length > 0) {
      const retry = await addToCurrentShoppingList(first.failed, date, ctx.tz,
        await idsOf(first.failed), account);
      keep(first.failed, retry);
      if (retry.failed.length > 0) throw new Error("partial add");
    }
  } catch (error) {
    // No rollback under another account: the saved lines belong to the account that left, and
    // the card says part of the add may have stayed (W020). The handle is checked too: a fetch
    // that rejects after a switch skips its own post-answer check.
    if (error instanceof AccountChanged || !isCurrent(account)) throw new ShoppingAddInterrupted();
    // Also when the retry itself throws (round 9): what did save is taken back, and any line that
    // could not be taken back is named, since nothing can undo it from this card (W020).
    // JG-004: a line the server had already is from an earlier run of this card, or from a try
    // whose answer was lost. It is not certainly this run's, so it stays and the card names it.
    const all = uniqueLines(saved);
    // Without the cross-tab lock no line is certainly this run's alone, so every one stays.
    const taken = exclusive ? all.filter((line) => created.has(line.id)) : [];
    const left = all.filter((line) => !taken.includes(line));
    const rollback = await Promise.allSettled(taken.map((line) => deleteShoppingLine(line, account)));
    // A switch during the rollback: never name this account's items to the one that took over.
    if (!isCurrent(account)
      || rollback.some((result) => result.status === "rejected" && result.reason instanceof AccountChanged)) {
      throw new ShoppingAddInterrupted();
    }
    const outcomes = rollback.map(rollbackOutcome);
    for (const [index, line] of taken.entries()) {
      const name = created.get(line.id);
      if (outcomes[index] === "taken" && name) retries[name] = (retries[name] ?? 0) + 1;
    }
    if (outcomes.includes("taken")) writeRetries(retryKey, retries);
    const namesWhere = (outcome: "kept" | "maybe") =>
      taken.filter((_, index) => outcomes[index] === outcome).map((line) => line.name);
    const kept = unique(namesWhere("kept"));
    const maybe = unique([...namesWhere("maybe"), ...left.map((line) => line.name), ...uncertain])
      .filter((name) => !kept.includes(name));
    writeMaybe(held, [...kept, ...maybe]);
    return { status: "failed", reason: leftBehindReason(kept, maybe) };
  }
  writeMaybe(held, uncertain);
  let split: Awaited<ReturnType<typeof splitRemoved>>;
  try { split = await splitRemoved(uniqueLines(saved), account); }
  catch (error) {
    rethrowAccountChanged(error);
    if (!isCurrent(account)) throw new ShoppingAddInterrupted();
    return { status: "failed", reason: "Could not check your list. Try again." };
  }
  const { live, removed } = split;
  // Who took it off is not known here: the person, another device, or this card's own rollback.
  const gone = `${namesOf(unique(removed.map((line) => line.name)))} ${removed.length === 1 ? "is" : "are"} no longer on your list`;
  if (removed.length > 0 && live.length === 0) {
    return { status: "failed",
      reason: `${gone}. Ask again to add ${removed.length === 1 ? "it" : "them"} back.` };
  }
  // A new line is revision 1. One changed since is the person's, so Undo does not cover it.
  const ours = live.filter((line) => line.revision <= 1);
  const edited = live.filter((line) => line.revision > 1).map((line) => line.name);
  const notices = [
    ...(removed.length > 0 ? [`${gone}, so ${removed.length === 1 ? "it was" : "they were"} left off.`] : []),
    ...(ours.length > 0 && edited.length > 0 ? [`${namesOf(unique(edited))} changed on your list since, so Undo leaves ${edited.length === 1 ? "it" : "them"} there.`] : []),
  ];
  if (ours.length === 0) return alreadyDone(notices);
  return { status: "applied", token: { kind: "add_to_shopping_list", lines: ours },
    ...(notices.length > 0 ? { notices } : {}) };
}

/** Deletes every line the action created; a line the user already removed is simply gone. */
export async function undoAddToShoppingList(
  token: ShoppingToken, account: AccountHandle = accountHandle(),
): Promise<void> {
  await Promise.all(token.lines.map((line: ShoppingLine) => deleteShoppingLine(line, account)));
}
