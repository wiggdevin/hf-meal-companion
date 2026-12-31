"use client";
/** Ticks that wait on this phone for a connection. Each one is written down before it is sent, so closing the app loses none.
 * Only ticks: they say what is in the cart, so the newest one is right whatever happened since. Every other edit needs a connection. */
import { AccountChanged, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { getShoppingPeriod, patchShoppingLine, patchShoppingPurchaseWindow, shoppingAnswerStatus, shoppingGone, type ShoppingSnapshot } from "@/lib/shopping-client";
import { noAnswer } from "@/lib/shopping/offline/kept";
import { TICKS_ITEM } from "@/lib/shopping/offline/ticks-item";

/** `id` is the row that is ticked: a line, or one week of it. The name tells whether the line is still the same food. */
export type Tick = { id: string; lineId: string; periodId: string; name: string; checked: boolean };
/** `sent`: the server has it. It stays until a read that shows it is on this phone, or the kept list would open without it. */
type Held = Tick & { at: string; sent?: true };
const TICKS_MAX = 500;

function read(h: AccountHandle): Held[] {
  try {
    const rows: unknown = JSON.parse(readAccountItem(h, TICKS_ITEM) ?? "[]");
    return Array.isArray(rows) ? rows.filter((r): r is Held => [r?.id, r?.lineId, r?.periodId, r?.name, r?.at].every((v) => typeof v === "string")
      && typeof r.checked === "boolean") : [];
  } catch { return []; }
}
const write = (h: AccountHandle, rows: Held[]): boolean => {
  if (rows.length) return writeAccountItem(h, TICKS_ITEM, JSON.stringify(rows.slice(-TICKS_MAX)));
  removeAccountItem(h, TICKS_ITEM); return true;
};
const drop = (h: AccountHandle, tick: Held) => { write(h, read(h).filter((r) => r.at !== tick.at)); };
/** Also a later tick that wants the same: on, off and on again is one wish, and the server has it. */
const markSent = (h: AccountHandle, tick: Held) => {
  write(h, read(h).map((r) => (r.at === tick.at || (r.id === tick.id && r.checked === tick.checked) ? { ...r, sent: true } : r)));
};

/** The rows whose tick is on its way right now. Whoever sent it tells how it ended, and sends what came after it. */
const onTheWay = new Map<string, string>();
const sending = new Map<string, Promise<void>>();
/** Every tick this phone knows of and its kept list may not. */
export const heldTicks = read;
/** The ticks that the server does not have, and that nobody is sending at the moment. */
export const waitingTicks = (h: AccountHandle): Held[] => read(h).filter((r) => !r.sent && !onTheWay.has(r.id));
/** A read from after these ticks is on this phone now. */
export const forgetTicks = (h: AccountHandle, at: ReadonlySet<string>) => { if (at.size) write(h, read(h).filter((r) => !at.has(r.at))); };
/** Writes the tick down in place of the one before it for the same row. Answers null when the phone could not keep it. */
function hold(h: AccountHandle, tick: Tick): Held | null {
  const held: Held = { ...tick, at: crypto.randomUUID() };
  return write(h, [...read(h).filter((r) => r.id !== tick.id), held]) ? held : null;
}
/** A tap on a row whose last tick is still on its way. Its sender sends this one too, and if the app closes before that, the next visit does. */
export const holdTick = (h: AccountHandle, tick: Tick) => { hold(h, tick); };

/** The list as the person left it, with the ticks that wait. A line that is another food by now does not take the tick. */
export function withTicks(list: ShoppingSnapshot, ticks: readonly Tick[]): ShoppingSnapshot {
  if (!ticks.length) return list;
  const wanted = new Map(ticks.map((t) => [t.id, t])), same = new Set(list.lines.filter((l) => ticks.some((t) => t.lineId === l.id && t.name === l.name)).map((l) => l.id));
  const tick = <T extends { id: string; checked: boolean }>(row: T, lineId: string): T => {
    const t = wanted.get(row.id);
    return t && same.has(lineId) && t.checked !== row.checked ? { ...row, checked: t.checked } : row;
  };
  return { ...list, lines: list.lines.map((l) => tick(l, l.id)), ...(list.purchaseWindows && { purchaseWindows: list.purchaseWindows.map((w) => tick(w, w.lineId)) }) };
}

/** Sends one tick, or answers null when it waits on this phone: nobody answered, `later` says that the list on screen is an old
 * copy, the ticks from before are on their way and take it along, or the row is a newer one by now: `sendTicks` reads that one first. */
export async function sendTick<T>(h: AccountHandle, tick: Tick, later: boolean, send: () => Promise<T>): Promise<T | null> {
  const held = hold(h, tick);
  if (!held) return send();
  if (later || sending.has(h.userId)) return null;
  onTheWay.set(tick.id, held.at);
  try { const saved = await send(); markSent(h, held); return saved; } catch (cause) {
    if (noAnswer(cause) || shoppingAnswerStatus(cause) === 409) return null;
    if (!(cause instanceof AccountChanged)) drop(h, held);
    throw cause;
  } finally { if (onTheWay.get(tick.id) === held.at) onTheWay.delete(tick.id); }
}

async function sendAll(h: AccountHandle): Promise<void> {
  const tried = new Set<string>(), failed: unknown[] = [];
  for (;;) {
    const next = waitingTicks(h).filter((t) => !tried.has(t.at)), periodId = next[0]?.periodId;
    if (!periodId) { if (failed.length) throw failed[0]; return; }
    const mine = next.filter((t) => t.periodId === periodId);
    for (const t of mine) tried.add(t.at);
    // A list that the server cannot give just now does not hold up the ticks of another one.
    try { await sendFor(h, periodId, mine); } catch (cause) { if (noAnswer(cause) || cause instanceof AccountChanged) throw cause; failed.push(cause); }
  }
}
async function sendFor(h: AccountHandle, periodId: string, mine: readonly Held[]): Promise<void> {
  // The list may have changed since: each tick goes with the newest row, or not at all when the row says it already.
  const now = await getShoppingPeriod(periodId, h).catch((cause) => { if (shoppingGone(cause)) return null; throw cause; });
  for (const t of mine) {
    if (!read(h).some((r) => r.at === t.at)) continue;
    const line = now?.lines.find((l) => l.id === t.lineId && l.name === t.name), week = t.id === t.lineId ? null : now?.purchaseWindows?.find((w) => w.id === t.id);
    const row = line && (t.id === t.lineId ? line : week);
    if (!row) { if (now?.readComplete !== false) drop(h, t); continue; }
    if (row.checked !== t.checked) {
      assertCurrent(h);
      try { await (week ? patchShoppingPurchaseWindow(week, { checked: t.checked }) : patchShoppingLine(line, { checked: t.checked }, h)); } catch (cause) {
        const status = shoppingAnswerStatus(cause);
        if (status === 409) continue; // Changed again just now: the next round reads it anew.
        if (status !== 400 && !shoppingGone(cause)) throw cause;
        drop(h, t); continue;
      }
    }
    markSent(h, t);
  }
}
/** Sends every tick that waits. One round at a time; a tick made meanwhile goes along. */
export function sendTicks(h: AccountHandle): Promise<void> {
  const running = sending.get(h.userId);
  if (running) return running;
  const run = sendAll(h).finally(() => { if (sending.get(h.userId) === run) sending.delete(h.userId); });
  sending.set(h.userId, run);
  return run;
}
