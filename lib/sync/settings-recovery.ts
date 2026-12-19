/** Resumable watermark for baseline-less `user_settings` recovery replay over the change feed. */
import { deleteMeta, getMeta, putMeta, type AccountHandle } from "./idb";
import type { ChangeRow } from "./types";

export const SETTINGS_RECOVERY_KEY = "settings_recovery";
export type SettingsRecovery = {
  cursor: number;
  seen: { row: Record<string, unknown> | null; rev: number; seq: number } | null;
};

export async function loadSettingsRecovery(h: AccountHandle): Promise<SettingsRecovery> {
  const saved = await getMeta<SettingsRecovery>(h, SETTINGS_RECOVERY_KEY);
  return saved && typeof saved.cursor === "number" && saved.cursor >= 0 ? saved : { cursor: 0, seen: null };
}

export async function dropSettingsRecovery(h: AccountHandle): Promise<void> {
  if ((await getMeta(h, SETTINGS_RECOVERY_KEY)) !== undefined) await deleteMeta(h, SETTINGS_RECOVERY_KEY);
}

export const noteSettingsChange = (recovery: SettingsRecovery, change: ChangeRow): SettingsRecovery =>
  recovery.seen && recovery.seen.seq >= change.seq
    ? recovery : { ...recovery, seen: { row: change.current, rev: change.rev, seq: change.seq } };

export async function saveSettingsRecovery(
  h: AccountHandle, recovery: SettingsRecovery, nextCursor: number,
): Promise<SettingsRecovery> {
  const next = { ...recovery, cursor: Math.max(recovery.cursor, nextCursor) };
  await putMeta(h, SETTINGS_RECOVERY_KEY, next);
  return next;
}
