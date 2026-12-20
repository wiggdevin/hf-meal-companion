"use client";

/** Serialize edits and Undo per logged entry across local calls and browser tabs. */
import { acrossTabs } from "@/lib/coach/action-lock";
import { accountKey, type AccountHandle } from "@/lib/device/account";

const turns = new Map<string, Promise<unknown>>();
export const resetEntryTurns = (): void => { turns.clear(); };

export function inEntryTurn<T>(h: AccountHandle, entryId: string, work: () => Promise<T>): Promise<T> {
  const name = accountKey(h, `log-entry:${entryId}:lock`);
  const turn = (turns.get(name) ?? Promise.resolve()).catch(() => {}).then(() => acrossTabs(name, work));
  turns.set(name, turn);
  void turn.finally(() => { if (turns.get(name) === turn) turns.delete(name); }).catch(() => {});
  return turn;
}
