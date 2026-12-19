/** Durable local-first writes before the commit POST (pending record, queued op, mirror row). */
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { markDurable, markInFlight, retirePending } from "@/lib/log/pending";
import { queue } from "@/lib/log/queue-commit";
import { localRow, type MirrorBefore } from "@/lib/log-commit-settle";
import { getRow, putRow } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";

export const recordFirst = (h: AccountHandle, req: LogCommitRequest, automatic: boolean, card?: LoggedFood) =>
  markInFlight(h, req.entry_id, h.userId, { request: req, baseRev: req.base_rev ?? 0, automatic, card });

export async function writeLocalFirst(h: AccountHandle, req: LogCommitRequest): Promise<MirrorBefore> {
  const attemptId = crypto.randomUUID();
  let before: MirrorBefore = { read: false, attemptId };
  try {
    before = { read: true, attemptId, previous: (await getRow(h, "log_entries", req.entry_id)) as Record<string, unknown> | undefined };
  } catch (e) {
    rethrowAccountChanged(e);
    console.warn("Could not read the mirrored entry before committing.");
  }
  try {
    await queue(h, req);
    await markDurable(h, req.entry_id, true).catch(rethrowAccountChanged);
  } catch (e) {
    rethrowAccountChanged(e);
    console.warn("Could not queue the entry before committing; only the server can answer for it.");
    await markDurable(h, req.entry_id, false).catch(rethrowAccountChanged);
  }
  if (!before.read) return before;
  try { await putRow(h, "log_entries", req.entry_id, localRow(req, attemptId)); }
  catch (e) { rethrowAccountChanged(e); console.warn("Could not mirror the entry for offline editing."); }
  return before;
}

export const settled = (h: AccountHandle, entryId: string) => retirePending(h, entryId);

export async function mirrorSettled(h: AccountHandle, entryId: string): Promise<boolean> {
  try { return isCompleteEntryRow(await getRow(h, "log_entries", entryId)); }
  catch (e) { rethrowAccountChanged(e); return false; }
}
