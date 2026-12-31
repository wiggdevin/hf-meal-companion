"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { acrossTabs } from "@/lib/coach/action-lock";
import { alreadyDone, dateInZone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoToken } from "@/lib/coach/apply-shared";
import { replayId } from "@/lib/coach/replay";
import { AccountChanged, accountHandle, accountKey, assertCurrent, isCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { addToCurrentShoppingList, deleteShoppingLine, getShoppingPeriod, shoppingAnswerStatus, shoppingGone, shoppingRefused } from "@/lib/shopping-client";
import type { ShoppingLine } from "@/lib/shopping/types";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";

export const SHOPPING_UNAVAILABLE_REASON = SHOPPING_COMING_SOON;
const SHOPPING_RETRY_REASON = "Those items did not save. Try again.";
export const SHOPPING_SWITCH_PARTIAL_REASON = "The account changed while adding. Some items may have been added before the change, and this card can't undo them. Remove them in Shopping.";
class ShoppingAddInterrupted extends AccountChanged { constructor() { super(); this.message = SHOPPING_SWITCH_PARTIAL_REASON; } }
type ShoppingAction = Extract<CoachAction, { kind: "add_to_shopping_list" }>;
type ShoppingToken = Extract<UndoToken, { kind: "add_to_shopping_list" }>;

const uniqueLines = (lines: readonly ShoppingLine[]) => [...new Map(lines.map((l) => [l.id, l])).values()];
const unique = (names: readonly string[]) => [...new Set(names)];
const namesOf = (names: readonly string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const verb = (n: number) => (n === 1 ? "is" : "are"), pron = (n: number) => (n === 1 ? "it" : "them");
function leftBehindReason(kept: readonly string[], maybe: readonly string[]): string {
  if (!kept.length && !maybe.length) return SHOPPING_RETRY_REASON;
  const it = pron(kept.length + maybe.length);
  if (!maybe.length) return `Not every item saved. ${namesOf(kept)} ${verb(kept.length)} still on your list, and this card can't undo ${it}. Remove ${it} in Shopping.`;
  if (!kept.length) return `I couldn't confirm that every item saved. ${namesOf(maybe)} may still be on your list, and this card can't undo ${it}. Check Shopping and remove ${it} there.`;
  return `I couldn't confirm that every item saved. ${namesOf(kept)} ${verb(kept.length)} still on your list, and ${namesOf(maybe)} may be too. This card can't undo them. Check Shopping and remove them there.`;
}
function rollbackOutcome(result: PromiseSettledResult<void>): "taken" | "gone" | "kept" | "maybe" {
  if (result.status === "fulfilled") return "taken";
  const status = shoppingAnswerStatus(result.reason);
  return status === 404 ? "gone" : status !== 409 && shoppingRefused(result.reason) ? "kept" : "maybe";
}
function readJson<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? fallback; } catch { return fallback; }
}
function writeJson(key: string, value: unknown, removeWhenEmpty = false): void {
  try { if (removeWhenEmpty && Array.isArray(value) && value.length === 0) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* best-effort cache */ }
}
async function splitRemoved(lines: ShoppingLine[], account: AccountHandle) {
  const changed = lines.filter((line) => line.revision > 1), listed = new Set<string>();
  for (const periodId of new Set(changed.map((line) => line.periodId))) {
    assertCurrent(account); const list = await getShoppingPeriod(periodId, account); assertCurrent(account);
    if (list.readComplete === false) throw new Error("partial list");
    for (const line of list.lines) listed.add(line.id);
  }
  const removed = changed.filter((line) => !listed.has(line.id));
  return { live: lines.filter((line) => !removed.includes(line)), removed };
}

export async function applyAddToShoppingList(action: ShoppingAction, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const account = ctx.account ?? accountHandle();
  return acrossTabs(accountKey(account, "coach-shopping:lock"), (exclusive) => addInTurn(action, ctx, account, exclusive));
}
async function addInTurn(action: ShoppingAction, ctx: ApplyContext, account: AccountHandle, exclusive: boolean): Promise<ApplyResult | AlreadyDone> {
  if (!await recipeAccessForCurrentAccount(account)) return { status: "failed", reason: SHOPPING_UNAVAILABLE_REASON };
  const date = dateInZone(ctx.now ?? new Date(), ctx.tz || Intl.DateTimeFormat().resolvedOptions().timeZone);
  if (!date) return { status: "failed", reason: "Could not read today's date." };
  const retryKey = accountKey(account, `coach-shopping-retry:${action.actionId}`), held = accountKey(account, `coach-shopping-maybe:${action.actionId}`);
  const retries = readJson<Record<string, number>>(retryKey, {}), rawMaybe = readJson<unknown>(held, []);
  const idsOf = (names: readonly string[]) => Promise.all(names.map((n) => replayId(account, action, `${retries[n] ?? 0}:${n}`)));
  const saved: ShoppingLine[] = [], created = new Map<string, string>();
  let uncertain = Array.isArray(rawMaybe) ? rawMaybe.filter((n): n is string => typeof n === "string") : [];
  const keep = (asked: readonly string[], add: Awaited<ReturnType<typeof addToCurrentShoppingList>>) => {
    saved.push(...add.lines); for (const [id, name] of add.created) created.set(id, name);
    const landed = new Set([...asked.filter((n) => !add.failed.includes(n)), ...add.lines.map((l) => l.name)]);
    uncertain = unique([...uncertain, ...add.uncertain]).filter((n) => !landed.has(n));
  };
  try {
    writeJson(held, unique([...uncertain, ...action.names]), true);
    const first = await addToCurrentShoppingList(action.names, date, ctx.tz, await idsOf(action.names), account);
    keep(action.names, first);
    if (first.failed.length > 0) {
      const retry = await addToCurrentShoppingList(first.failed, date, ctx.tz, await idsOf(first.failed), account);
      keep(first.failed, retry); if (retry.failed.length > 0) throw new Error("partial add");
    }
  } catch (error) {
    if (error instanceof AccountChanged || !isCurrent(account)) throw new ShoppingAddInterrupted();
    const all = uniqueLines(saved), taken = exclusive ? all.filter((line) => created.has(line.id)) : [], left = all.filter((line) => !taken.includes(line));
    const rollback = await Promise.allSettled(taken.map((line) => deleteShoppingLine(line, account)));
    if (!isCurrent(account) || rollback.some((r) => r.status === "rejected" && r.reason instanceof AccountChanged)) throw new ShoppingAddInterrupted();
    const outcomes = rollback.map(rollbackOutcome);
    for (const [i, line] of taken.entries()) { const name = created.get(line.id); if (outcomes[i] === "taken" && name) retries[name] = (retries[name] ?? 0) + 1; }
    if (outcomes.includes("taken")) writeJson(retryKey, retries);
    const byOutcome = (o: "kept" | "maybe") => taken.filter((_, i) => outcomes[i] === o).map((l) => l.name);
    const kept = unique(byOutcome("kept")), maybe = unique([...byOutcome("maybe"), ...left.map((l) => l.name), ...uncertain]).filter((n) => !kept.includes(n));
    writeJson(held, [...kept, ...maybe], true);
    return { status: "failed", reason: leftBehindReason(kept, maybe) };
  }
  writeJson(held, uncertain, true);
  let split: Awaited<ReturnType<typeof splitRemoved>>;
  try { split = await splitRemoved(uniqueLines(saved), account); }
  catch (error) { rethrowAccountChanged(error); if (!isCurrent(account)) throw new ShoppingAddInterrupted(); return { status: "failed", reason: "Could not check your list. Try again." }; }
  const { live, removed } = split, gone = `${namesOf(unique(removed.map((l) => l.name)))} ${verb(removed.length)} no longer on your list`;
  if (removed.length > 0 && live.length === 0) return { status: "failed", reason: `${gone}. Ask again to add ${pron(removed.length)} back.` };
  const ours = live.filter((l) => l.revision <= 1), edited = live.filter((l) => l.revision > 1).map((l) => l.name);
  const notices = [
    ...(removed.length > 0 ? [`${gone}, so ${removed.length === 1 ? "it was" : "they were"} left off.`] : []),
    ...(ours.length > 0 && edited.length > 0 ? [`${namesOf(unique(edited))} changed on your list since, so Undo leaves ${pron(edited.length)} there.`] : []),
  ];
  return ours.length === 0 ? alreadyDone(notices) : { status: "applied", token: { kind: "add_to_shopping_list", lines: ours }, ...(notices.length > 0 ? { notices } : {}) };
}
export async function undoAddToShoppingList(token: ShoppingToken, account: AccountHandle = accountHandle()): Promise<void> {
  const results = await Promise.allSettled(token.lines.map((line: ShoppingLine) => deleteShoppingLine(line, account)));
  const left = results.flatMap((r, i) => (r.status === "rejected" && !shoppingGone(r.reason) ? [{ name: token.lines[i].name, error: r.reason as unknown }] : []));
  for (const { error } of left) rethrowAccountChanged(error);
  if (left.length && left.every(({ error }) => shoppingAnswerStatus(error) === 409)) throw new Error(`${namesOf(unique(left.map((l) => l.name)))} changed on your list since, so Undo left ${pron(left.length)} there.`);
  // One that is gone already is what Undo wants.
  if (left.length) throw left[0].error;
}
