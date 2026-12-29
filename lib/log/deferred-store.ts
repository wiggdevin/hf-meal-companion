/** Per-account `meta` records backing deferred picked logs (no commit imports to avoid cycles). */
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogPick } from "@/lib/log/picked-commit";
import { getMeta, META_STORE, openAccountDb } from "@/lib/sync/idb";
import type { LoggedFood, SlotId } from "@/lib/types";

export const DEFERRED_KEY_PREFIX = "deferred_pick:";

/** Note ("" clears it) and time changed on the card while the entry still waits. `ts` and `atTs` say when they were tapped. */
export type DeferredEdits = { note?: string; at?: string; tz?: string; ts?: string; atTs?: string };
export type DeferredPickedCommit = {
  entryId: string; userId: string; picks: LogPick[]; slot: SlotId;
  meal?: { name: string; note: string }; at: string; tz: string; localDate: string;
  card: LoggedFood; createdAt: string; attempts: number; nextAttemptAt: number;
  refused?: { status: string; reason: string; at: string }; edits?: DeferredEdits;
  /** Set in the same step that hands the entry to a send, and kept until the server refuses it: a delete then knows that it can still arrive. */
  sending?: true;
  /** The server has the entry and only removing this record failed: it is never sent again. */
  done?: true;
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

/** Hands the waiting entry to a send, unless it was removed or refused meanwhile. */
export async function takeDeferred(h: AccountHandle, entryId: string): Promise<DeferredPickedCommit | undefined> {
  let held: DeferredPickedCommit | undefined;
  try {
    await patchDeferred(h, entryId, (r) => { held = r; return r.refused ? r : { ...r, sending: true }; });
  } catch (e) {
    // Without room for the mark it is still sent: the server may be the only place left to keep it.
    rethrowAccountChanged(e); held = await readDeferred(h, entryId);
  }
  return held?.refused ? undefined : held;
}

/** The drain rebuilds a waiting entry from its record, so an edit must reach the record, not only the card. */
export async function editDeferred(h: AccountHandle, entryId: string, edits: DeferredEdits): Promise<boolean> {
  const ts = new Date().toISOString();
  let saved = false;
  const found = await patchDeferred(h, entryId, (r) => {
    // A saved entry is edited through its row, not through what is left of its record.
    if (r.done) { saved = true; return r; }
    // A time put back without its zone belongs to the zone the entry was logged in.
    return { ...r, edits: { ...r.edits, ...(edits.at ? { tz: undefined, atTs: ts } : {}), ...edits, ts } };
  });
  return found && !saved;
}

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
  (await readAllDeferred(h)).filter((r) => !r.refused && !r.done).map((r) => r.entryId);

export const refusedDeferred = async (h: AccountHandle) =>
  (await readAllDeferred(h)).flatMap((r) => (r.refused ? [{ entryId: r.entryId, localDate: r.localDate, ...r.refused }] : []));

/** Reads and removes in one step. "sending" means that the entry may still reach the server. */
export async function forgetDeferred(h: AccountHandle, entryId: string): Promise<"none" | "waiting" | "sending" | "unreadable"> {
  try {
    const { store, done } = (await openAccountDb(h)).transaction(META_STORE, "readwrite");
    const held = await store.get(deferredKey(entryId)) as DeferredPickedCommit | undefined;
    await Promise.all([held && store.delete(deferredKey(entryId)), done]);
    return held === undefined ? "none" : held.sending || held.done ? "sending" : "waiting";
  } catch (e) { rethrowAccountChanged(e); return "unreadable"; }
}
