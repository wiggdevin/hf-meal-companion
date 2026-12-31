"use client";
/** Writes what is at home now, and takes out what is gone. The kitchen is read again just before, because the Shop page or another phone can have changed it since. */
import type { CoachAction } from "@/lib/coach/actions";
import type { OldStock, StockWas } from "@/lib/coach/actions/change-kitchen";
import { acrossTabs } from "@/lib/coach/action-lock";
import { alreadyDone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { each, names, one } from "@/lib/coach/apply-shopping-lines";
import { replayId } from "@/lib/coach/replay";
import { accountHandle, accountKey, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { addTypedPantry, listPantry, removePantryItem, restorePantryItem } from "@/lib/shopping-client";
import type { PantryItem } from "@/lib/shopping/types";
import { isCooked, weekKey } from "@/lib/shopping/week/foods";

type Action = Extract<CoachAction, { kind: "change_kitchen" }>;
type Token = Extract<UndoToken, { kind: "change_kitchen" }>;
type Kitchen = ReadonlyMap<string, PantryItem>;
const OFFLINE = "You are offline, so nothing changed. Try again when you are connected.", UNREAD = "Your kitchen did not load, so nothing changed. Try again.";

const readKitchen = async (h: AccountHandle): Promise<Kitchen> => {
  const rows = await listPantry(h);
  assertCurrent(h);
  return new Map(rows.map((row) => [row.id, row]));
};
const orNull = (e: unknown): null => { rethrowAccountChanged(e); return null; };
/** Of a food that can be used up by now, nobody knows how much is left. */
const oldStock = ({ name, identity, confirmedGrams, unsure }: PantryItem): OldStock => ({ name, identity, confirmedGrams: unsure ? null : confirmedGrams });
/** One food, as the server finds the row that it writes. */
const sameFood = (a: { name: string }, b: { name: string }) => weekKey(a.name) === weekKey(b.name) && isCooked(a) === isCooked(b);
/** What the write left behind when its answer got lost: rows of these foods that are new or were written since. Another phone can have written any other one. */
const writtenSince = (before: Kitchen, now: Kitchen, have: Action["have"]): PantryItem[] => [...now.values()].filter((row) => !row.bought && row.revision !== before.get(row.id)?.revision && have.some((food) => sameFood(food, row)));

/** The row as it was. A food that only a ticked line knew has another id now, and it counts as well. */
const wasThere = (before: Kitchen, row: PantryItem) => before.get(row.id) ?? [...before.values()].find((old) => old.bought && sameFood(old, row));

export async function applyKitchenChange(action: Action, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const h = ctx.account ?? accountHandle();
  if (!await recipeAccessForCurrentAccount(h)) return { status: "failed", reason: SHOPPING_UNAVAILABLE_REASON };
  if (navigator.onLine === false) return { status: "failed", reason: OFFLINE };
  return acrossTabs(accountKey(h, "coach-kitchen:lock"), () => change(action, h, ctx.again === true));
}
async function change(action: Action, h: AccountHandle, again: boolean): Promise<ApplyResult | AlreadyDone> {
  const before = await readKitchen(h).catch(orNull);
  if (!before) return { status: "failed", reason: UNREAD };
  // With another name it is another food by now.
  const here = action.gone.flatMap(({ itemId, name }) => { const row = before.get(itemId); return row?.name === name ? [row] : []; });
  const missing = action.gone.filter((g) => !here.some((row) => row.id === g.itemId)).map((g) => g.name);
  const took = await each(here, (row) => removePantryItem(row, h));
  // The words say what is there now, so the same request a second time changes nothing.
  const sendId = await replayId(h, action, "typed"), send = () => addTypedPantry(action.typed, h, sendId).catch(orNull);
  const answer = action.typed.length ? await send() ?? await send() : { items: [], failed: [] };
  assertCurrent(h);
  // An answer can get lost after the change was saved, so the kitchen says what became of it.
  const now = !answer || took.some((t) => t.status === "rejected") ? await readKitchen(h).catch(orNull) : null;
  const put = answer ? answer.items : now ? writtenSince(before, now, action.have) : [];
  const gone = here.filter((row, i) => took[i].status === "fulfilled" || (now && !now.has(row.id))), left = here.filter((row) => !gone.includes(row)).map((row) => row.name);
  const unsaved = answer ? [] : action.have.filter((food) => !put.some((row) => sameFood(food, row))).map((f) => f.name), open = [...unsaved, ...left];
  const notices = [
    ...(missing.length ? [`${names(missing)} ${one(missing) ? "is" : "are"} not in your kitchen any more.`] : []),
    ...(answer?.failed ?? []).map(({ name, message }) => `"${name}": ${message}`),
    ...(open.length ? [`${names(open)} ${now ? "did not save" : "may not have saved"}. Look at your kitchen, and try again.`] : []),
  ];
  // An earlier try whose end nobody saw did all of it: what was there before is not known any more, so there is no Undo.
  if (again && answer && !answer.failed.length && !left.length && !gone.length && put.every((row) => before.get(row.id)?.confirmedGrams === row.confirmedGrams)) return alreadyDone();
  if (!put.length && !gone.length) return { status: "failed", reason: notices.join(" ") || "Nothing changed." };
  const token: Token = {
    kind: "change_kitchen",
    put: put.map((row): StockWas => { const was = wasThere(before, row); return { itemId: row.id, name: row.name, wrote: row.confirmedGrams, ...(was ? { was: oldStock(was) } : {}) }; }),
    gone: await Promise.all(gone.map(async (row) => ({ stock: oldStock(row), requestId: await replayId(h, action, `back:${row.id}:${row.revision}`) }))),
  };
  return { status: "applied", token, ...(notices.length ? { notices } : {}) };
}

export async function undoKitchenChange({ put, gone }: Token, account?: AccountHandle): Promise<UndoOutcome> {
  const h = account ?? accountHandle();
  return acrossTabs(accountKey(h, "coach-kitchen:lock"), async () => {
    const rows = await readKitchen(h), changed: string[] = [], back: string[] = [], left = new Map(rows);
    const undone = await each(put, async ({ itemId, name, wrote, was }) => {
      const row = rows.get(itemId);
      // Gone already, or as it was: an Undo whose answer got lost can have done it.
      if (was ? row && row.name === was.name && row.confirmedGrams === was.confirmedGrams : !row) return;
      if (!row || row.name !== name || row.confirmedGrams !== wrote) changed[changed.length] = name;
      else if (was) await restorePantryItem(was, row, h);
      else { await removePantryItem(row, h); left.delete(itemId); }
    });
    const returned = await each(gone, async ({ stock, requestId }) => {
      // They can have put it there again themselves.
      if ([...left.values()].some((row) => sameFood(row, stock))) back[back.length] = stock.name;
      else await restorePantryItem(stock, null, h, requestId);
    });
    const failed = [...put.filter((_, i) => undone[i].status === "rejected").map((p) => p.name), ...gone.filter((_, i) => returned[i].status === "rejected").map((g) => g.stock.name)];
    if (failed.length) throw new Error(`${names(failed)} did not go back. Try Undo again.`);
    const alone = changed.length ? `${names(changed)} changed since, so Undo left ${one(changed) ? "it" : "them"} alone.` : "";
    if (changed.length === put.length + gone.length) throw new Error(alone);
    const note = [alone, back.length ? `${names(back)} ${one(back) ? "is" : "are"} in your kitchen again already.` : ""].filter(Boolean).join(" ");
    return note ? { note } : undefined;
  });
}
