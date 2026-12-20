import { accountHandle } from "@/lib/device/account";
import { commitLogEntry, type CommitResult } from "@/lib/log-commit-client";
import { isCommitting } from "@/lib/log/live-commits";
import { retirePending, unsavedRequest } from "@/lib/log/pending";
import { getDay } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";

export async function retryUnsavedCommit(entryId: string, opts: { fetchImpl?: typeof fetch } = {}): Promise<CommitResult | null> {
  const h = accountHandle();
  if (await isCommitting(entryId)) return null;
  const request = await unsavedRequest(h, entryId);
  if (request === null) return null;
  const date = request.local_date;
  const entry = getDay(date)?.extras?.find((extra) => extra.id === entryId);
  const mirrored = await getRow(h, "log_entries", entryId).catch(() => undefined);
  if (!entry || mirrored?.deleted_at) { await retirePending(h, entryId); return null; }
  return commitLogEntry(request, { account: h, fetchImpl: opts.fetchImpl, optimistic: { date, entry } });
}
