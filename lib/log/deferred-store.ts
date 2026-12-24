/** Per-account `meta` records backing deferred picked logs (no commit imports to avoid cycles). */
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogPick } from "@/lib/log/picked-commit";
import { deleteMeta, getMeta, META_STORE, openAccountDb, putMeta } from "@/lib/sync/idb";
import type { LoggedFood, SlotId } from "@/lib/types";

const KEY_PREFIX = "deferred_pick:";

/** Note ("" clears it) and time changed on the card while the entry still waits. */
export type DeferredEdits = { note?: string; at?: string; tz?: string };
export type DeferredPickedCommit = {
  entryId: string; userId: string; picks: LogPick[]; slot: SlotId;
  meal?: { name: string; note: string }; at: string; tz: string; localDate: string;
  card: LoggedFood; createdAt: string; attempts: number; nextAttemptAt: number;
  refused?: { status: string; reason: string; at: string }; edits?: DeferredEdits;
};

export const deferredKey = (entryId: string) => `${KEY_PREFIX}${entryId}`;
export const readDeferred = (h: AccountHandle, entryId: string) =>
  getMeta<DeferredPickedCommit>(h, deferredKey(entryId));

/** The drain rebuilds a waiting entry from its record, so an edit must reach the record, not only the card. */
export async function editDeferred(h: AccountHandle, entryId: string, edits: DeferredEdits): Promise<boolean> {
  const held = await readDeferred(h, entryId);
  if (held === undefined) return false;
  await putMeta(h, deferredKey(entryId), { ...held, edits: { ...held.edits, ...edits } });
  return true;
}

export async function readAllDeferred(h: AccountHandle): Promise<DeferredPickedCommit[]> {
  try {
    const db = await openAccountDb(h);
    const keys = (await db.getAllKeys(META_STORE)).filter((k): k is string => typeof k === "string" && k.startsWith(KEY_PREFIX));
    const rows = await Promise.all(keys.map((k) => db.get(META_STORE, k)));
    assertCurrent(h);
    return (rows as (DeferredPickedCommit | undefined)[])
      .filter((r): r is DeferredPickedCommit => r !== undefined && r.userId === h.userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch (e) { rethrowAccountChanged(e); return []; }
}

export const deferredEntryIds = async (h: AccountHandle) =>
  (await readAllDeferred(h)).filter((r) => !r.refused).map((r) => r.entryId);

export const refusedDeferred = async (h: AccountHandle) =>
  (await readAllDeferred(h)).flatMap((r) => (r.refused ? [{ entryId: r.entryId, localDate: r.localDate, ...r.refused }] : []));

export async function forgetDeferred(h: AccountHandle, entryId: string): Promise<boolean | "unreadable"> {
  try {
    if ((await readDeferred(h, entryId)) === undefined) return false;
    await deleteMeta(h, deferredKey(entryId));
    return true;
  } catch (e) { rethrowAccountChanged(e); return "unreadable"; }
}
