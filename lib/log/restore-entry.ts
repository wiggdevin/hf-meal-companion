/** Restore an entry after a pinned re-log Undo hits a newer server revision. */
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
export const RELOG_UNDO_REFUSED = "relog-undo-refused";

export async function readEntryRow(h: AccountHandle, entryId: string): Promise<Row | "gone" | "unreadable"> {
  const read = async (): Promise<Row | "gone" | "unreadable"> => {
    try {
      const current = await withAccount(h, () => browserClient().from("log_entries").select("*, items:log_items(*)").eq("id", entryId).maybeSingle());
      if (current.error) return "unreadable";
      const row = current.data as Row | null;
      if (row !== null && row.deleted_at) return "gone";
      return typeof row?.rev === "number" ? row : "unreadable";
    } catch { return "unreadable"; }
  };
  return withinBudget(read(), "commit", "unreadable");
}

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
