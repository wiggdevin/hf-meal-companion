"use client";

/**
 * One card is one action (JG-004): its id is bound to the kind and content it first ran with, and
 * to how far that run came. It outlives the applied ring (lib/coach/apply-client.ts), which keeps
 * the Undo tokens of the last 50 only. A few bytes per action, so none is ever dropped. When
 * localStorage is full or blocked it goes to the account's IndexedDB, which the writes need anyway.
 */
import type { CoachAction } from "@/lib/coach/actions";
import { accountKey, isCurrent, type AccountHandle } from "@/lib/device/account";
import { getMeta, putMeta } from "@/lib/sync/idb";

/** `pending`: a run began and its end was never noted (the app closed, another tab has it). */
export type ReceiptState = "pending" | "applied" | "failed";

/** The id, and what the checks said (the server adds some to the stored card later), are not content. */
const NOT_CONTENT = new Set(["actionId", "flagged", "refusals", "verdict", "marks", "sanity", "typicalServing"]);

/** FNV-1a twice: to tell two contents apart, not to keep one secret. */
function printOf(action: CoachAction): string {
  const text = JSON.stringify(action, (key, value: unknown) =>
    NOT_CONTENT.has(key) || value === null ? undefined
      : value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value);
  return [0x811c9dc5, 0x6a09e667].map((basis) => {
    let hash = basis;
    for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return (hash >>> 0).toString(36);
  }).join("");
}

const keyOf = (h: AccountHandle, id: string) => accountKey(h, `coach-action:${id}:receipt`);
const metaKey = (action: CoachAction) => `coach-action:${action.actionId}:receipt`;

function stateOf(held: string | null | undefined, action: CoachAction): ReceiptState | "other" | null {
  if (!held) return null;
  const [print, state] = held.split(":");
  return print === printOf(action) ? state as ReceiptState : "other";
}

/** `other`: this id already ran with other content. Null: it never ran here. */
export function readReceipt(h: AccountHandle, action: CoachAction): ReceiptState | "other" | null {
  let held: string | null = null;
  try { held = localStorage.getItem(keyOf(h, action.actionId)); } catch { /* no storage: none */ }
  return stateOf(held, action);
}

/** The same, and the receipt localStorage could not take. One that cannot be read may be there: `pending`. */
export async function findReceipt(h: AccountHandle, action: CoachAction): Promise<ReceiptState | "other" | null> {
  const here = readReceipt(h, action);
  if (here) return here;
  try { return stateOf(await getMeta<string>(h, metaKey(action)), action); } catch { return "pending"; }
}

/** False when localStorage did not take it: what it holds is then older than `state`. */
export function writeReceipt(h: AccountHandle, action: CoachAction, state: ReceiptState): boolean {
  if (!isCurrent(h)) return true;
  try { localStorage.setItem(keyOf(h, action.actionId), `${printOf(action)}:${state}`); return true; }
  catch { return false; }
}

/** Keeps the receipt in one of the two places, the newest one only. False when neither took it: an
 *  older `pending` then stays, and the card does not run again. */
export async function keepReceipt(h: AccountHandle, action: CoachAction, state: ReceiptState): Promise<boolean> {
  if (writeReceipt(h, action, state)) return true;
  try {
    await putMeta(h, metaKey(action), `${printOf(action)}:${state}`);
    try { localStorage.removeItem(keyOf(h, action.actionId)); } catch { /* blocked: it is not read either */ }
    return true;
  } catch { return false; }
}
