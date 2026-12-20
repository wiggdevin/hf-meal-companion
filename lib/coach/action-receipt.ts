"use client";

import type { CoachAction } from "@/lib/coach/actions";
import { accountKey, isCurrent, type AccountHandle } from "@/lib/device/account";
import { getMeta, putMeta } from "@/lib/sync/idb";

export type ReceiptState = "pending" | "applied" | "failed";
const NOT_CONTENT = new Set(["actionId", "flagged", "refusals", "verdict", "marks", "sanity", "typicalServing"]);

/** Double FNV-1a content fingerprint to detect mutated action ids across reloads. */
function printOf(action: CoachAction): string {
  const text = JSON.stringify(action, (key, value: unknown) =>
    NOT_CONTENT.has(key) || value === null ? undefined
      : value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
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
  return print === printOf(action) ? (state as ReceiptState) : "other";
}

export function readReceipt(h: AccountHandle, action: CoachAction): ReceiptState | "other" | null {
  let held: string | null = null;
  try { held = localStorage.getItem(keyOf(h, action.actionId)); } catch { /* no storage */ }
  return stateOf(held, action);
}

/** Falls back to IndexedDB; unreadable metadata conservatively reports `pending`. */
export async function findReceipt(h: AccountHandle, action: CoachAction): Promise<ReceiptState | "other" | null> {
  const here = readReceipt(h, action);
  if (here) return here;
  try { return stateOf(await getMeta<string>(h, metaKey(action)), action); } catch { return "pending"; }
}

export function writeReceipt(h: AccountHandle, action: CoachAction, state: ReceiptState): boolean {
  if (!isCurrent(h)) return true;
  try { localStorage.setItem(keyOf(h, action.actionId), `${printOf(action)}:${state}`); return true; }
  catch { return false; }
}

/** Stores receipt in localStorage, falling back to IndexedDB so stale `pending` never clears on failure. */
export async function keepReceipt(h: AccountHandle, action: CoachAction, state: ReceiptState): Promise<boolean> {
  if (writeReceipt(h, action, state)) return true;
  try {
    await putMeta(h, metaKey(action), `${printOf(action)}:${state}`);
    try { localStorage.removeItem(keyOf(h, action.actionId)); } catch { /* blocked */ }
    return true;
  } catch { return false; }
}
