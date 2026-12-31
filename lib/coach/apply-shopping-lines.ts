"use client";
/** Changes lines that are on the shopping list already. The list is read again just before, because the Shop page or another phone can have changed it since. */
import type { CoachAction } from "@/lib/coach/actions";
import type { LineChange, LineWas, OldLine } from "@/lib/coach/actions/change-shopping-list";
import { acrossTabs } from "@/lib/coach/action-lock";
import { alreadyDone, dateInZone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { replayId } from "@/lib/coach/replay";
import { accountHandle, accountKey, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { todayIso } from "@/lib/settings/date";
import { deleteShoppingLine, getShoppingPeriod, patchShoppingLine, patchShoppingPurchaseWindow, restoreShoppingLine, type ShoppingSnapshot } from "@/lib/shopping-client";
import type { ShoppingLine } from "@/lib/shopping/types";
import { shopRows, type ShopRow } from "@/lib/shopping/week/rows";

type Action = Extract<CoachAction, { kind: "change_shopping_list" }>;
type Token = Extract<UndoToken, { kind: "change_shopping_list" }>;
type Patched = Extract<LineWas, { lineId: string }>;
const AT_ONCE = 5, OFFLINE = "You are offline, so nothing changed. Try again when you are connected.", UNREAD = "Your shopping list did not load, so nothing changed. Try again.";
const names = (all: readonly string[]) => { const own = [...new Set(all)]; return own.length < 2 ? own.join("") : `${own.slice(0, -1).join(", ")} and ${own.at(-1)}`; };
const one = (all: readonly string[]) => new Set(all).size === 1;

async function readList(periodId: string, h: AccountHandle): Promise<ShoppingSnapshot> {
  const list = await getShoppingPeriod(periodId, h);
  assertCurrent(h);
  if (!list.period || list.readComplete === false) throw new Error(UNREAD);
  return list;
}
const rowsOf = (list: ShoppingSnapshot, today: string) => new Map(shopRows(list.period, list.lines, list.purchaseWindows ?? [], today).map((row) => [row.id, row]));
/** The line as it is stored: a row that is bought week by week has the amounts and the tick of one week. */
const stored = (list: ShoppingSnapshot, id: string) => list.lines.find((l) => l.id === id);
const oldLine = ({ id: _id, periodId: _period, revision: _revision, ruleMark: _mark, pantryCheck: _check, ...line }: ShoppingLine): OldLine => { void [_id, _period, _revision, _mark, _check]; return line; };

/** A few at a time. Each answer is kept, so that one that fails does not hide the others. */
async function each<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const done: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < all.length; i += AT_ONCE) done.push(...await Promise.allSettled(all.slice(i, i + AT_ONCE).map(work)));
  for (const result of done) if (result.status === "rejected") rethrowAccountChanged(result.reason);
  return done;
}
const has = (row: ShopRow, { checked, rename, note }: Omit<LineChange, "lineId" | "name">) =>
  (checked === undefined || row.checked === checked) && (rename === undefined || row.name === rename) && (note === undefined || (row.note || null) === note);

/** The tick of a week belongs to the week, and all else to the line. */
async function writeLine(row: ShopRow, line: ShoppingLine, { checked, rename, note }: LineChange, h: AccountHandle): Promise<void> {
  const patch = { ...(checked === undefined || row.week ? {} : { checked }), ...(rename === undefined ? {} : { name: rename }), ...(note === undefined ? {} : { note }) };
  if (Object.keys(patch).length) await patchShoppingLine(line, patch, h);
  if (checked !== undefined && row.week) { assertCurrent(h); await patchShoppingPurchaseWindow(row.week, { checked }, h); }
}
const wasOf = (row: ShopRow, line: ShoppingLine, { lineId, name, ...wrote }: LineChange): Patched => ({
  lineId, name, wrote, ...(row.week && wrote.checked !== undefined ? { windowId: row.week.id } : {}),
  was: { ...(wrote.checked === undefined ? {} : { checked: row.checked }), ...(wrote.note === undefined ? {} : { note: line.note }),
    ...(wrote.rename === undefined ? {} : { name: line.name, identity: line.identity, purchaseConversionStatus: line.purchaseConversionStatus }) },
});

export async function applyShoppingChange(action: Action, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const h = ctx.account ?? accountHandle();
  if (!await recipeAccessForCurrentAccount(h)) return { status: "failed", reason: SHOPPING_UNAVAILABLE_REASON };
  if (navigator.onLine === false) return { status: "failed", reason: OFFLINE };
  return acrossTabs(accountKey(h, "coach-shopping:lock"), () => change(action, h, dateInZone(ctx.now ?? new Date(), ctx.tz) ?? todayIso()));
}
async function change(action: Action, h: AccountHandle, today: string): Promise<ApplyResult | AlreadyDone> {
  const { periodId, lines } = action, list = await readList(periodId, h).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
  if (!list) return { status: "failed", reason: UNREAD };
  const rows = rowsOf(list, today), found = lines.map((change) => ({ change, row: rows.get(change.lineId), line: stored(list, change.lineId) }));
  // With another name it is another food by now, unless an earlier try gave it that name.
  const here = found.flatMap(({ change, row, line }) => (row && line && (row.name === change.name || row.name === change.rename) ? [{ change, row, line }] : []));
  const gone = found.filter((f) => !here.some((x) => x.change === f.change)).map((f) => f.change.name), open = here.filter(({ change, row }) => change.remove || !has(row, change));
  const goneLine = gone.length ? [`${names(gone)} ${one(gone) ? "is" : "are"} not on your list any more.`] : [];
  if (!open.length) return here.length ? alreadyDone(goneLine) : { status: "failed", reason: `${goneLine.join("")} Nothing changed.`.trim() };
  const undo = await Promise.all(open.map(async ({ change, row, line }): Promise<LineWas> => change.remove
    ? { name: change.name, removed: oldLine(line), requestId: await replayId(h, action, `back:${line.id}:${line.revision}`) } : wasOf(row, line, change)));
  const sent = await each(open, ({ change, row, line }) => (change.remove ? deleteShoppingLine(line, h) : writeLine(row, line, change, h)));
  assertCurrent(h);
  let landed = sent.map((s) => s.status === "fulfilled");
  if (landed.includes(false)) {
    // An answer can get lost after the change was saved, so the list says what became of the others.
    const now = await readList(periodId, h).then((l) => rowsOf(l, today), (e: unknown) => { rethrowAccountChanged(e); return null; });
    if (now) landed = open.map(({ change, row }, i) => { const after = now.get(row.id); return landed[i] || (change.remove ? !after : !!after && has(after, change)); });
  }
  const failed = open.filter((_, i) => !landed[i]).map(({ change }) => change.name), done = undo.filter((_, i) => landed[i]);
  if (!done.length) return { status: "failed", reason: `${names(failed)} did not save. Look at your list, and try again.` };
  const notices = [...goneLine, ...(failed.length ? [`${names(failed)} did not save. Look at your list, and ask me again.`] : [])];
  return { status: "applied", token: { kind: "change_shopping_list", periodId, lines: done }, ...(notices.length ? { notices } : {}) };
}

export async function undoShoppingChange({ periodId, lines }: Token, account?: AccountHandle): Promise<UndoOutcome> {
  const h = account ?? accountHandle();
  return acrossTabs(accountKey(h, "coach-shopping:lock"), async () => {
    const list = await readList(periodId, h), windows = new Map((list.purchaseWindows ?? []).map((w) => [w.id, w])), left: string[] = [];
    const sent = await each(lines, async (undo) => {
      if ("removed" in undo) { await restoreShoppingLine(periodId, undo.removed, undo.requestId, h); return; }
      const line = stored(list, undo.lineId), week = undo.windowId ? windows.get(undo.windowId) : undefined, { checked, ...rest } = undo.was, { wrote } = undo;
      const row = line && { ...line, checked: undo.windowId ? week?.checked ?? line.checked : line.checked };
      if (!line || !row || (undo.windowId && !week)) { left[left.length] = undo.name; return; }
      const back = row.name === (rest.name ?? row.name) && (checked === undefined || row.checked === checked) && (rest.note === undefined || row.note === rest.note);
      if (back) return;
      if (!has(row, wrote)) { left[left.length] = undo.name; return; }
      const patch = { ...rest, ...(checked === undefined || week ? {} : { checked }) };
      if (Object.keys(patch).length) await patchShoppingLine(line, patch, h);
      if (checked !== undefined && week) await patchShoppingPurchaseWindow(week, { checked }, h);
    });
    const failed = lines.filter((_, i) => sent[i].status === "rejected").map((l) => l.name);
    if (failed.length) throw new Error(`${names(failed)} did not go back. Try Undo again.`);
    if (left.length === lines.length) throw new Error(`${names(left)} changed since, so Undo left ${one(left) ? "it" : "them"} alone.`);
    return left.length ? { note: `${names(left)} changed since, so Undo left ${one(left) ? "it" : "them"} alone.` } : undefined;
  });
}
