"use client";

/**
 * One card is one action (JG-004): its id is bound to the kind and content it first ran with, and
 * to how far that run came. It outlives the applied ring (lib/coach/apply-client.ts), which keeps
 * the Undo tokens of the last 50 only. A few bytes per action, so none is ever dropped.
 */
import type { CoachAction } from "@/lib/coach/actions";
import { accountKey, isCurrent, type AccountHandle } from "@/lib/device/account";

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

/** `other`: this id already ran with other content. Null: it never ran here. */
export function readReceipt(h: AccountHandle, action: CoachAction): ReceiptState | "other" | null {
  let held: string | null = null;
  try { held = localStorage.getItem(keyOf(h, action.actionId)); } catch { /* no storage: none */ }
  if (!held) return null;
  const [print, state] = held.split(":");
  return print === printOf(action) ? state as ReceiptState : "other";
}

export function writeReceipt(h: AccountHandle, action: CoachAction, state: ReceiptState): void {
  if (!isCurrent(h)) return;
  try { localStorage.setItem(keyOf(h, action.actionId), `${printOf(action)}:${state}`); }
  catch { /* Storage is full or blocked: the ring and the stable ids still hold. */ }
}
