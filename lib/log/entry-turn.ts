"use client";

/**
 * One turn at a time for a logged entry: its edits (a note, a new time) and the Undo of the card
 * that logged it (JG-020). An edit then lands before the Undo looks for one, or waits for its
 * answer. Other tabs wait too where the browser has Web Locks. Never nested in itself.
 */
import { acrossTabs } from "@/lib/coach/action-lock";
import { accountKey, type AccountHandle } from "@/lib/device/account";

const turns = new Map<string, Promise<unknown>>();

/** Phase 9 §0.3: drop the turns of the account that left. Its work stops at its next check. */
export function resetEntryTurns(): void {
  turns.clear();
}

export function inEntryTurn<T>(h: AccountHandle, entryId: string, work: () => Promise<T>): Promise<T> {
  const name = accountKey(h, `log-entry:${entryId}:lock`);
  const before = turns.get(name) ?? Promise.resolve();
  const turn = before.catch(() => {}).then(() => acrossTabs(name, work));
  turns.set(name, turn);
  void turn.finally(() => { if (turns.get(name) === turn) turns.delete(name); }).catch(() => {});
  return turn;
}
