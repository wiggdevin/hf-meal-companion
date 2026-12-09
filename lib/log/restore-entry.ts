/**
 * Re-log Undo's pinned delete (audit 2026-12-08 DATA-1): it deletes only the revision its receipt
 * recorded. When the server holds another one (an edit from another device), the entry is not
 * this Undo's to take back, so it comes back here: the mirror takes the server's row and Today
 * draws the card from it, with that edit on it.
 */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { projectPulledEntry } from "@/lib/log/pulled-entry";
import { storedRow } from "@/lib/log/reconcile";
import { loadStore, saveStoreFor } from "@/lib/store";
import { browserClient } from "@/lib/supabase/client";
import { getRow, putRow } from "@/lib/sync/idb";

type Row = Record<string, unknown>;

/**
 * The entry with its items as the server holds it, or that it is tombstoned. As in
 * `readServerRev`, a missing row or a revision that is not a number is "unreadable".
 */
export async function readEntryRow(h: AccountHandle, entryId: string): Promise<Row | "gone" | "unreadable"> {
  const read = async (): Promise<Row | "gone" | "unreadable"> => {
    try {
      const current = await withAccount(h, () => browserClient().from("log_entries")
        .select("*, items:log_items(*)").eq("id", entryId).maybeSingle());
      if (current.error) return "unreadable";
      const row = current.data as Row | null;
      if (row !== null && row.deleted_at) return "gone";
      return typeof row?.rev === "number" ? row : "unreadable";
    } catch {
      return "unreadable";
    }
  };
  return withinBudget(read(), "commit", "unreadable");
}

/** Told Today that a re-log Undo was refused after it said "Undone." (`useRelogBatches`). */
export const RELOG_UNDO_REFUSED = "meal-companion:relog-undo-refused";

/**
 * Put the server's row back in the mirror and its card on Today, and tell Today the Undo did not
 * happen. False when the row is too thin, or older than the mirror's: a row this read brought
 * back must never lower what the phone already has.
 */
export async function restoreEntry(h: AccountHandle, entryId: string, row: Row): Promise<boolean> {
  const stored = storedRow(row);
  if (!isCompleteEntryRow(stored) || !isCurrent(h)) return false;
  const held = await getRow(h, "log_entries", entryId).catch(() => undefined);
  if (typeof held?.rev === "number" && (stored.rev as number) < held.rev) return false;
  await putRow(h, "log_entries", entryId, stored);
  const store = loadStore();
  const days = projectPulledEntry(store.days, entryId, stored);
  if (days !== store.days) saveStoreFor(h, { ...store, days });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(RELOG_UNDO_REFUSED, { detail: { userId: h.userId, entryId } }));
  }
  return true;
}
