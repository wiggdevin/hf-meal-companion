/** Offline outbox enqueue and transient-failure confirmation for `log_entries` commits. */
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { isDeleted, settleDeletedEntry } from "@/lib/log/delete-entry";
import { opIdFor } from "@/lib/log/op-id";
import { retirePending } from "@/lib/log/pending";
import { hasQueuedOp, type OptimisticWrite } from "@/lib/log-commit-settle";
import { enqueue } from "@/lib/sync/outbox";

export async function safeQueue(
  h: AccountHandle, req: LogCommitRequest, optimistic?: OptimisticWrite,
): Promise<{ status: "queued" } | { status: "unqueued" } | { status: "discarded" }> {
  if (await isDeleted(h, req.entry_id)) {
    await settleDeletedEntry(h, req.entry_id, optimistic?.date);
    return { status: "discarded" };
  }
  try {
    const queued = await queue(h, req);
    if ((await retirePending(h, req.entry_id)).deleted) {
      await settleDeletedEntry(h, req.entry_id, optimistic?.date);
      return { status: "discarded" };
    }
    return queued;
  } catch (e) {
    rethrowAccountChanged(e);
    console.warn("Could not confirm the queued entry after posting; the catch-up will settle it.");
    return (await hasQueuedOp(h, req.entry_id)) === true ? { status: "queued" } : { status: "unqueued" };
  }
}

export async function queue(h: AccountHandle, req: LogCommitRequest): Promise<{ status: "queued" }> {
  await enqueue(h, {
    op_id: opIdFor(req.entry_id, req.base_rev), entity: "log_entries", entity_id: req.entry_id,
    kind: req.base_rev === undefined ? "create" : "update", base_rev: req.base_rev ?? null,
    // `encodeKey("log_entries")` reads `id`, not `entry_id`.
    payload: { ...req, id: req.entry_id } as unknown as Record<string, unknown>,
    client_ts: new Date().toISOString(),
  });
  return { status: "queued" };
}
