/** Per-account `meta` records backing deferred picked logs (no commit imports to avoid cycles). */
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogPick } from "@/lib/log/picked-commit";
import { deleteMeta, getMeta, META_STORE, openAccountDb } from "@/lib/sync/idb";
import type { LoggedFood, SlotId } from "@/lib/types";

export const DEFERRED_KEY_PREFIX = "deferred_pick:";

/** Note ("" clears it) and time changed on the card while the entry still waits. */
export type DeferredEdits = { note?: string; at?: string; tz?: string };
export type DeferredPickedCommit = {
  entryId: string; userId: string; picks: LogPick[]; slot: SlotId;
  meal?: { name: string; note: string }; at: string; tz: string; localDate: string;
  card: LoggedFood; createdAt: string; attempts: number; nextAttemptAt: number;
  refused?: { status: string; reason: string; at: string }; edits?: DeferredEdits;
};

export const deferredKey = (entryId: string) => `${DEFERRED_KEY_PREFIX}${entryId}`;
export const readDeferred = (h: AccountHandle, entryId: string) =>
  getMeta<DeferredPickedCommit>(h, deferredKey(entryId));

/** Reads and writes in one transaction, so a waiting entry removed meanwhile never comes back. False once it is gone. */
export async function patchDeferred(h: AccountHandle, entryId: string, build: (r: DeferredPickedCommit) => DeferredPickedCommit): Promise<boolean> {
  const { store, done } = (await openAccountDb(h)).transaction(META_STORE, "readwrite");
  const held = await store.get(deferredKey(entryId)) as DeferredPickedCommit | undefined;
  await Promise.all([held && store.put(build(held), deferredKey(entryId)), done]);
  return held !== undefined;
}

/** The drain rebuilds a waiting entry from its record, so an edit must reach the record, not only the card. */
export const editDeferred = (h: AccountHandle, entryId: string, edits: DeferredEdits): Promise<boolean> =>
  // A time put back without its zone belongs to the zone the entry was logged in.
  patchDeferred(h, entryId, (r) => ({ ...r, edits: { ...r.edits, ...(edits.at ? { tz: undefined } : {}), ...edits } }));

export async function readAllDeferred(h: AccountHandle): Promise<DeferredPickedCommit[]> {
  try {
    const db = await openAccountDb(h);
    const keys = (await db.getAllKeys(META_STORE)).filter((k): k is string => typeof k === "string" && k.startsWith(DEFERRED_KEY_PREFIX));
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
