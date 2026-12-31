/** Per-account `meta` records backing deferred picked logs (no commit imports to avoid cycles). */
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogPick } from "@/lib/log/picked-commit";
import { dropSpare, readSpare, SPARE_SENDING, writeSpare } from "@/lib/log/spare-marks";
import { getMeta, META_STORE, openAccountDb } from "@/lib/sync/idb";
import type { LoggedFood, SlotId } from "@/lib/types";

export const DEFERRED_KEY_PREFIX = "deferred_pick:";

/** Note ("" clears it) and time changed on the card while the entry still waits. */
export type DeferredEdits = { note?: string; at?: string; tz?: string };
export type DeferredPickedCommit = {
  entryId: string; userId: string; picks: LogPick[]; slot: SlotId;
  meal?: { name: string; note: string }; at: string; tz: string; localDate: string;
  card: LoggedFood; createdAt: string; attempts: number; nextAttemptAt: number;
  refused?: { status: string; reason: string; at: string }; edits?: DeferredEdits;
  /** Set in the same step that hands the entry to a send, and kept until the server refuses it: a delete then knows that it can still arrive. */
  sending?: true;
  /** The edits of the first send. Each later send carries these again, so the phone knows what the server has whichever one arrived. */
  sent?: DeferredEdits;
  editedAt?: string;
};

export const deferredKey = (entryId: string) => `${DEFERRED_KEY_PREFIX}${entryId}`;
export const readDeferred = (h: AccountHandle, entryId: string) =>
  getMeta<DeferredPickedCommit>(h, deferredKey(entryId));

/** Its next send takes an edit along. A refused entry is not sent before the person tries again. */
export const stillWaits = (h: AccountHandle, entryId: string) => readDeferred(h, entryId).then((r) => r !== undefined && !r.refused);

/** Reads and writes in one transaction, so a waiting entry removed meanwhile never comes back. False once it is gone. */
export async function patchDeferred(h: AccountHandle, entryId: string, build: (r: DeferredPickedCommit) => DeferredPickedCommit): Promise<boolean> {
  const { store, done } = (await openAccountDb(h)).transaction(META_STORE, "readwrite");
  const held = await store.get(deferredKey(entryId)) as DeferredPickedCommit | undefined;
  await Promise.all([held && store.put(build(held), deferredKey(entryId)), done]);
  return held !== undefined;
}

/** Hands the waiting entry to a send, unless it was removed or refused meanwhile. `sending` in the answer means that an earlier send can have arrived. */
export async function takeDeferred(h: AccountHandle, entryId: string): Promise<DeferredPickedCommit | undefined> {
  const spare = readSpare<DeferredEdits>(h, SPARE_SENDING)[entryId];
  // A record that an older version marked does not say what it sent, so all of its edits go again.
  const take = (r: DeferredPickedCommit): DeferredPickedCommit =>
    ({ ...r, sending: spare ? true : r.sending, sent: r.sent ?? spare ?? (r.sending ? {} : r.edits ?? {}) });
  let held: DeferredPickedCommit | undefined;
  try {
    await patchDeferred(h, entryId, (r) => { held = take(r); return r.refused ? r : { ...held, sending: true }; });
    dropSpare(h, SPARE_SENDING, entryId);
  } catch (e) {
    // Without room for the mark it is still sent: the server may be the only place left to keep it.
    rethrowAccountChanged(e);
    const record = await readDeferred(h, entryId);
    held = record && take(record);
    if (held && !held.refused) writeSpare(h, SPARE_SENDING, { ...readSpare(h, SPARE_SENDING), [entryId]: held.sent });
  }
  return held?.refused ? undefined : held;
}

/** The drain rebuilds a waiting entry from its record, so an edit must reach the record, not only the card. */
export const editDeferred = (h: AccountHandle, entryId: string, edits: DeferredEdits): Promise<boolean> =>
  // A time put back without its zone belongs to the zone the entry was logged in.
  patchDeferred(h, entryId, (r) => ({ ...r, edits: { ...r.edits, ...(edits.at ? { tz: undefined } : {}), ...edits }, editedAt: new Date().toISOString() }));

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

/** Reads and removes in one step. "sending" means that the entry may still reach the server. */
export async function forgetDeferred(h: AccountHandle, entryId: string): Promise<"none" | "waiting" | "sending" | "unreadable"> {
  try {
    const { store, done } = (await openAccountDb(h)).transaction(META_STORE, "readwrite");
    const held = await store.get(deferredKey(entryId)) as DeferredPickedCommit | undefined;
    await Promise.all([held && store.delete(deferredKey(entryId)), done]);
    const sending = held?.sending || entryId in readSpare(h, SPARE_SENDING);
    dropSpare(h, SPARE_SENDING, entryId);
    return held === undefined ? "none" : sending ? "sending" : "waiting";
  } catch (e) { rethrowAccountChanged(e); return "unreadable"; }
}
