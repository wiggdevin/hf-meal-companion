/** Serialized log-entry note edits backed by the complete normalized row in the outbox. */
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { getDay, updateExtra } from "@/lib/store";
import { editDeferred, readDeferred } from "@/lib/log/deferred-store";
import { isCompleteEntryRow, serverFields } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { joinCommit } from "@/lib/log/live-commits";
import { canonicalNote } from "@/lib/log/note-text";
import { allOps, getRow } from "@/lib/sync/idb";
import { isWaitingSave, latestQueued, retryStaleRead, unchangedSince } from "@/lib/sync/row-queue";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { browserClient } from "@/lib/supabase/client";
const entryOf = (date: string, id: string) => getDay(date)?.extras?.find((extra) => extra.id === id);
const noteOf = (row: Record<string, unknown>) => (typeof row.note === "string" ? canonicalNote(row.note) : "");
/** `guard` sees the note that is there right before the write, and can stop it. */
export type NoteWriteOpts = { account?: AccountHandle; guard?: (now: string | undefined) => void };
export function saveExtraNote(date: string, id: string, text: string, { account, guard }: NoteWriteOpts = {}): Promise<void> {
  const h = account ?? accountHandle();
  const wasThere = entryOf(date, id) !== undefined;
  return inEntryTurn(h, id, async () => {
    await joinCommit(id); // A save that the server refuses must not come back through its edit.
    if (wasThere && !entryOf(date, id)) throw new Error("This entry has been removed.");
    return retryStaleRead(() => { guard?.(entryOf(date, id)?.note); return saveOnce(h, date, id, canonicalNote(text)); });
  });
}
async function saveOnce(h: AccountHandle, date: string, id: string, note: string): Promise<void> {
  const entry = entryOf(date, id);
  if (!entry || (entry.note ?? "") === note) return;
  const pending = latestQueued(await allOps(h), "log_entries", id);
  const mirrored = (await getRow(h, "log_entries", id)) as Record<string, unknown> | undefined;
  let row = pending ? (pending.kind === "delete" ? undefined : { ...pending.payload, rev: (pending.base_rev ?? 0) + 1 }) : mirrored;
  if (pending?.kind === "delete") throw new Error("This entry has been removed.");
  // A waiting meal sends the note itself, on revision 1. Not a refused one, and not when the person changed the note of a newer server row.
  const waits = await readDeferred(h, id);
  const onRow = row && (isCompleteEntryRow(row) || isWaitingSave(pending)) && (waits?.refused || (!pending && row.rev !== 1 && (entry.note ?? "") === noteOf(row)));
  if (waits && !onRow && await editDeferred(h, id, { note })) { assertCurrent(h); updateExtra(date, id, { note: note || undefined }); return; }
  if (!row && entry.items?.some((item) => !item.food_ref_id.startsWith("local:"))) {
    const result = await withAccount(h, () => browserClient().from("log_entries").select("*, items:log_items(*)").eq("id", id).maybeSingle());
    if (result.error || !result.data) throw new Error("Could not load the entry for editing.");
    row = result.data;
  }
  if (row) {
    if (!isCompleteEntryRow(row) && !isWaitingSave(pending)) throw new Error("The entry is not ready for editing.");
    const rev = row.rev as number;
    const payload = { ...serverFields(row), id, note: note || null };
    await enqueueWithRow(h, { ...payload, rev: rev + 1 }, {
      op_id: crypto.randomUUID(), entity: "log_entries", entity_id: id,
      kind: "update", base_rev: rev, payload, client_ts: new Date().toISOString(), note_base: noteOf(row) || null,
    }, Date.now(), unchangedSince("log_entries", id, pending, mirrored?.rev));
    // The waiting record gets it too, or an older note in there would go after this one.
    if (waits) await editDeferred(h, id, { note }).catch(rethrowAccountChanged);
  }
  assertCurrent(h);
  updateExtra(date, id, { note: note || undefined });
}
