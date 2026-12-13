/** Notes use the complete normalized entry: sync replaces the row and its items together. */
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { getDay, updateExtra } from "@/lib/store";
import { isCompleteEntryRow, serverFields } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { canonicalNote } from "@/lib/log/note-text";
import { allOps, getRow } from "@/lib/sync/idb";
import { latestQueued, retryStaleRead, unchangedSince } from "@/lib/sync/row-queue";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { browserClient } from "@/lib/supabase/client";

const entryOf = (date: string, id: string) => getDay(date)?.extras?.find((extra) => extra.id === id);

/** Serialize blur/close saves so each queued edit uses the preceding revision. An entry an Undo
 *  removed while the save waited took the note with it, so the save says so. */
export function saveExtraNote(date: string, id: string, text: string): Promise<void> {
  const h = accountHandle();
  const wasThere = entryOf(date, id) !== undefined;
  return inEntryTurn(h, id, () => {
    if (wasThere && !entryOf(date, id)) throw new Error("This entry has been removed.");
    return save(h, date, id, canonicalNote(text));
  });
}

/** Reads, then queues; a read the drain changed before the write lands is read again. */
function save(h: AccountHandle, date: string, id: string, note: string): Promise<void> {
  return retryStaleRead(() => saveOnce(h, date, id, note));
}

async function saveOnce(h: AccountHandle, date: string, id: string, note: string): Promise<void> {
  const entry = entryOf(date, id);
  if (!entry || (entry.note ?? "") === note) return;
  const pending = latestQueued(await allOps(h), "log_entries", id);
  const mirrored = await getRow(h, "log_entries", id) as Record<string, unknown> | undefined;
  let row = mirrored;
  if (pending) {
    if (pending.kind === "delete") throw new Error("This entry has been removed.");
    row = { ...pending.payload, rev: (pending.base_rev ?? 0) + 1 };
  }
  if (!row && entry.items?.some((item) => !item.food_ref_id.startsWith("local:"))) {
    // Older online commits may predate the local mirror. RLS scopes this recovery read.
    const result = await withAccount(h, () => browserClient().from("log_entries")
      .select("*, items:log_items(*)").eq("id", id).maybeSingle());
    if (result.error || !result.data) throw new Error("Could not load the entry for editing.");
    row = result.data;
  }
  if (row) {
    // A revision is not enough: a mirrored reply can describe items too thinly to POST back.
    if (!isCompleteEntryRow(row)) throw new Error("The entry is not ready for editing.");
    const rev = row.rev as number;
    // Never the client's own keys: an optimistic row carries the attempt that wrote it, and a
    // payload is a `log_entries` write (Grok pass 10, HIGH 2).
    const payload = { ...serverFields(row), id, note: note || null };
    // The note this edit replaces: a conflict then keeps the user's clear or rewrite instead of
    // joining it to the very text they changed (audit 2026-10-10 A077).
    const base = typeof row.note === "string" ? canonicalNote(row.note) : "";
    // Built on `pending` (or the mirror): the write refuses if the drain has rebased it since.
    await enqueueWithRow(h, { ...payload, rev: rev + 1 }, {
      op_id: crypto.randomUUID(), entity: "log_entries", entity_id: id,
      kind: "update", base_rev: rev, payload, client_ts: new Date().toISOString(),
      note_base: base || null,
    }, Date.now(), unchangedSince("log_entries", id, pending, mirrored?.rev));
  }
  // Unbacked bundled/manual extras keep their established legacy persistence path.
  assertCurrent(h);
  updateExtra(date, id, { note: note || undefined });
}
