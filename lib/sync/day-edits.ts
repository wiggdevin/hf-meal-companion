import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { syncOnce } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";

/**
 * Whether this device's own edits to the days from `start` to `end` (ISO dates, both included) have
 * reached the server, pushing them first. A plan or a list is made from the days as the server holds
 * them: a swap still queued here would be planned over, or count as newer and hide the pick.
 */
export async function dayEditsSaved(h: AccountHandle, start: string, end = start): Promise<boolean> {
  const queued = async () => (await allOps(h))
    .some((op) => op.entity === "plan_days" && op.entity_id >= start && op.entity_id <= end);
  // A device that cannot read its outbox cannot have queued an edit in it either.
  const waiting = await queued().catch((cause) => { rethrowAccountChanged(cause); return false; });
  if (!waiting) return true;
  try {
    await syncOnce(h);
    // A pass already running read the outbox before this edit; one more sends it.
    if (await queued()) await syncOnce(h);
    return !await queued();
  } catch (cause) {
    rethrowAccountChanged(cause);
    return false;
  }
}
