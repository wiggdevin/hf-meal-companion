"use client";
/** Changes lines that are on the shopping list already. The list is read again just before, because the Shop page or another phone can have changed it since. */
import type { CoachAction } from "@/lib/coach/actions";
import type { LineChange, LineWas, OldLine } from "@/lib/coach/actions/change-shopping-list";
import { acrossTabs } from "@/lib/coach/action-lock";
import { dateInZone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { foodNameKey } from "@/lib/coach/food-names";
import { replayId } from "@/lib/coach/replay";
import { accountHandle, accountKey, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { todayIso } from "@/lib/settings/date";
import { deleteShoppingLine, getShoppingPeriod, patchShoppingLine, patchShoppingPurchaseWindow, restoreShoppingLine, type ShoppingSnapshot } from "@/lib/shopping-client";
import { sendTicks } from "@/lib/shopping/offline/ticks";
import type { ShoppingLine } from "@/lib/shopping/types";
import { shopRows, type ShopRow } from "@/lib/shopping/week/rows";

type Action = Extract<CoachAction, { kind: "change_shopping_list" }>;
type Token = Extract<UndoToken, { kind: "change_shopping_list" }>;
type Patched = Extract<LineWas, { lineId: string }>;
const AT_ONCE = 5, OFFLINE = "You are offline, so nothing changed. Try again when you are connected.", UNREAD = "Your shopping list did not load, so nothing changed. Try again.";
export const names = (all: readonly string[]) => { const own = [...new Set(all)]; return own.length < 2 ? own.join("") : `${own.slice(0, -1).join(", ")} and ${own.at(-1)}`; };
export const one = (all: readonly string[]) => new Set(all).size === 1;

/** A tick that the person made without a signal can wait on this phone. It goes out first, or it would undo what is written now. */
async function readList(periodId: string, h: AccountHandle): Promise<ShoppingSnapshot> {
  await sendTicks(h).catch(rethrowAccountChanged);
  const list = await getShoppingPeriod(periodId, h);
  assertCurrent(h);
  if (!list.period || list.readComplete === false) throw new Error(UNREAD);
  return list;
}
const rowsOf = (list: ShoppingSnapshot, today: string) => new Map(shopRows(list.period, list.lines, list.purchaseWindows ?? [], today).map((row) => [row.id, row]));
/** The line as it is stored: a row that is bought week by week has the amounts and the tick of one week. */
const stored = (list: ShoppingSnapshot, id: string) => list.lines.find((l) => l.id === id);
const oldLine = ({ id: _id, periodId: _period, revision: _revision, ruleMark: _mark, pantryCheck: _check, ...line }: ShoppingLine): OldLine => { void [_id, _period, _revision, _mark, _check]; return line; };

const sameName = (a: { name: string }, b: { name: string }) => foodNameKey(a.name) === foodNameKey(b.name);

/** A few at a time. Each answer is kept, so that one that fails does not hide the others. */
export async function each<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const done: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < all.length; i += AT_ONCE) done.push(...await Promise.allSettled(all.slice(i, i + AT_ONCE).map(work)));
  for (const result of done) if (result.status === "rejected") rethrowAccountChanged(result.reason);
  return done;
}
const has = (row: ShopRow, { checked, rename, note }: Omit<LineChange, "lineId" | "name">) =>
  (checked === undefined || row.checked === checked) && (rename === undefined || row.name === rename) && (note === undefined || (row.note || null) === note);

/** The tick of a week belongs to the week, and all else to the line. Those are two writes, and one can fail without the other. */
const parts = (row: ShopRow, { checked, ...rest }: LineChange): LineChange[] =>
  !row.week || checked === undefined || (rest.rename === undefined && rest.note === undefined) ? [{ ...rest, ...(checked === undefined ? {} : { checked }) }] : [rest, { lineId: rest.lineId, name: rest.name, checked }];
async function writeLine(row: ShopRow, line: ShoppingLine, { checked, rename, note }: LineChange, h: AccountHandle): Promise<void> {
  if (checked !== undefined && row.week) { await patchShoppingPurchaseWindow(row.week, { checked }, h); return; }
  await patchShoppingLine(line, { ...(checked === undefined ? {} : { checked }), ...(rename === undefined ? {} : { name: rename }), ...(note === undefined ? {} : { note }) }, h);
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
const thatWay = (all: readonly { change: LineChange }[]) => {
  const ticked = all.every(({ change: { checked, rename, note } }) => checked && rename === undefined && note === undefined);
  return `${names(all.map((f) => f.change.rename ?? f.change.name))} ${one(all.map((f) => f.change.name)) ? "is" : "are"} ${ticked ? "ticked" : "that way"} already. Nothing changed.`;
};
async function change(action: Action, h: AccountHandle, today: string): Promise<ApplyResult | AlreadyDone> {
  const { periodId, lines } = action, list = await readList(periodId, h).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
  if (!list) return { status: "failed", reason: UNREAD };
  const rows = rowsOf(list, today), found = lines.map((change) => ({ change, row: rows.get(change.lineId), line: stored(list, change.lineId) }));
  // With another name it is another food by now, unless an earlier try gave it that name.
  const here = found.flatMap(({ change, row, line }) => (row && line && (row.name === change.name || row.name === change.rename) ? [{ change, row, line }] : []));
  const gone = found.filter((f) => !here.some((x) => x.change === f.change)).map((f) => f.change.name);
  const open = here.flatMap((f) => (f.change.remove ? [f] : parts(f.row, f.change).filter((change) => !has(f.row, change)).map((change) => ({ ...f, change }))));
  const goneLine = gone.length ? [`${names(gone)} ${one(gone) ? "is" : "are"} not on your list any more.`] : [];
  // A tick from this phone can have done it just now, or another phone.
  if (!open.length) return here.length ? { status: "applied", notices: [...goneLine, thatWay(here)] } : { status: "failed", reason: `${goneLine.join("")} Nothing changed.`.trim() };
  const undo = await Promise.all(open.map(async ({ change, row, line }): Promise<LineWas> => change.remove
    ? { name: change.name, removed: oldLine(line), requestId: await replayId(h, action, `back:${line.id}:${line.revision}`), others: list.lines.filter((l) => l.id !== line.id && sameName(l, line)).map((l) => l.id) } : wasOf(row, line, change)));
  const sent = await each(open, ({ change, row, line }) => (change.remove ? deleteShoppingLine(line, h) : writeLine(row, line, change, h)));
  assertCurrent(h);
  let landed = sent.map((s) => s.status === "fulfilled"), known = true;
  if (landed.includes(false)) {
    // An answer can get lost after the change was saved, so the list says what became of the others.
    const now = await readList(periodId, h).then((l) => rowsOf(l, today), (e: unknown) => { rethrowAccountChanged(e); return null; });
    known = now !== null;
    if (now) landed = open.map(({ change, row }, i) => { const after = now.get(row.id); return landed[i] || (change.remove ? !after : !!after && has(after, change)); });
  }
  const failed = open.filter((_, i) => !landed[i]), done = undo.filter((_, i) => landed[i]);
  // Of a line with two writes, the one that failed is named.
  const what = names(failed.map((f) => (open.some((o) => o.row === f.row && o !== f) ? `${f.change.name} (the ${f.change.checked === undefined ? f.change.rename === undefined ? "note" : "name" : "tick"})` : f.change.name)));
  const how = known ? "did not save" : "may not have saved";
  if (!done.length) return { status: "failed", reason: `${what} ${how}. Look at your list, and try again.` };
  const notices = [...goneLine, ...(failed.length ? [`${what} ${how}. Look at your list, and ask me again.`] : [])];
  return { status: "applied", token: { kind: "change_shopping_list", periodId, lines: done }, ...(notices.length ? { notices } : {}) };
}

export async function undoShoppingChange({ periodId, lines }: Token, account?: AccountHandle): Promise<UndoOutcome> {
  const h = account ?? accountHandle();
  return acrossTabs(accountKey(h, "coach-shopping:lock"), async () => {
    const list = await readList(periodId, h), windows = new Map((list.purchaseWindows ?? []).map((w) => [w.id, w])), left: string[] = [], back: string[] = [];
    const sent = await each(lines, async (undo) => {
      if ("removed" in undo) {
        // They can have put it there again themselves, and an Undo whose answer got lost can have done it.
        const old = undo.removed, again = list.lines.filter((l) => l.origin === "manual" && sameName(l, old) && !undo.others.includes(l.id));
        // Two lines can have one name, and one of them can be back. A request that ran before writes nothing twice.
        if (again.length < lines.filter((l) => "removed" in l && sameName(l.removed, old)).length) await restoreShoppingLine(periodId, old, undo.requestId, h);
        else if (!again.some((l) => (l.note || null) === (old.note || null) && l.checked === old.checked)) back[back.length] = old.name;
        return;
      }
      const line = stored(list, undo.lineId), week = undo.windowId ? windows.get(undo.windowId) : undefined, { checked, ...rest } = undo.was, { wrote } = undo;
      const row = line && { ...line, checked: undo.windowId ? week?.checked ?? line.checked : line.checked };
      if (!line || !row || (undo.windowId && !week)) { left[left.length] = undo.name; return; }
      const restored = row.name === (rest.name ?? row.name) && (checked === undefined || row.checked === checked) && (rest.note === undefined || row.note === rest.note);
      if (restored) return;
      if (!has(row, wrote)) { left[left.length] = undo.name; return; }
      const patch = { ...rest, ...(checked === undefined || week ? {} : { checked }) };
      if (Object.keys(patch).length) await patchShoppingLine(line, patch, h);
      if (checked !== undefined && week) await patchShoppingPurchaseWindow(week, { checked }, h);
    });
    const failed = lines.filter((_, i) => sent[i].status === "rejected").map((l) => l.name);
    if (failed.length) throw new Error(`${names(failed)} did not go back. Try Undo again.`);
    if (left.length === lines.length) throw new Error(`${names(left)} changed since, so Undo left ${one(left) ? "it" : "them"} alone.`);
    const note = [...(left.length ? [`${names(left)} changed since, so Undo left ${one(left) ? "it" : "them"} alone.`] : []), ...(back.length ? [`${names(back)} ${one(back) ? "is" : "are"} on your list again already.`] : [])];
    return note.length ? { note: note.join(" ") } : undefined;
  });
}
