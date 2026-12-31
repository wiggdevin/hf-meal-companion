/** Edits that a waiting meal took after its first send. The server has the meal as that send wrote it, so they follow it as a change of their own. */
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { opIdFor } from "@/lib/log/op-id";
import { enqueue } from "@/lib/sync/outbox";
import type { LoggedFood } from "@/lib/types";

const noteOf = (r: LogCommitRequest) => r.note ?? null;
const moved = (first: LogCommitRequest, now: LogCommitRequest) => now.eaten_at !== first.eaten_at || now.tz !== first.tz;

/** What the card shows that the first send did not say. Null when it said everything. */
export function lateEdits(first: LogCommitRequest, now: LogCommitRequest): Partial<LoggedFood> | null {
  const patch = { ...(noteOf(now) !== noteOf(first) ? { note: now.note } : {}), ...(moved(first, now) ? { at: now.eaten_at } : {}) };
  return Object.keys(patch).length ? patch : null;
}

/** Based on the revision the first send made, so a newer change from another phone is merged, not replaced. False when the outbox has no room. */
export async function queueLateEdits(h: AccountHandle, first: LogCommitRequest, now: LogCommitRequest, editedAt: string, movedAt = editedAt): Promise<boolean> {
  try {
    await enqueue(h, {
      // The same edits keep the same id, so a second pass over them cannot write them twice.
      op_id: opIdFor(`${first.entry_id}:${editedAt}`, 1), entity: "log_entries", entity_id: first.entry_id, kind: "update", base_rev: 1,
      payload: { ...now, id: first.entry_id, note: noteOf(now) }, client_ts: editedAt, note_base: noteOf(first),
      // The time has its own stamp: a note written later must not make an old move win over a newer one.
      ...(moved(first, now) ? { base_fields: { eaten_at: first.eaten_at, local_date: first.local_date, tz: first.tz }, field_stamps: { eaten_at: movedAt } } : {}),
    });
    return true;
  } catch (e) { rethrowAccountChanged(e); return false; }
}
