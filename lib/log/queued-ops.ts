/** Outbox queries for a single log entry (uses narrow cursor checks). */
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { allOps, deleteOp, hasPendingEntity } from "@/lib/sync/idb";

export async function ownWriteQueued(h: AccountHandle, entryId: string): Promise<boolean> {
  try { return await hasPendingEntity(h, "log_entries", (op) => op.entity_id === entryId && op.kind === "update"); }
  catch (e) { rethrowAccountChanged(e); return false; }
}

export async function dropQueuedOps(h: AccountHandle, entryId: string): Promise<void> {
  try {
    for (const op of await allOps(h)) {
      if (op.entity === "log_entries" && op.entity_id === entryId) await deleteOp(h, op.op_id);
    }
  } catch (e) { rethrowAccountChanged(e); console.warn("Could not clear the queued ops for a committed entry."); }
}

export async function hasQueuedOp(h: AccountHandle, entryId: string): Promise<boolean | "unknown"> {
  // Uses allOps (not cursor helper) so outbox-unreadable test mocks intercept it.
  try { return (await allOps(h)).some((op) => op.entity === "log_entries" && op.entity_id === entryId); }
  catch (e) { rethrowAccountChanged(e); return "unknown"; }
}
