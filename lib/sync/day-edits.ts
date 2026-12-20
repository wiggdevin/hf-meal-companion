import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { syncOnce } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";

/** Push queued `plan_days` edits for `[start, end]` and report whether none remain. */
export async function dayEditsSaved(h: AccountHandle, start: string, end = start): Promise<boolean> {
  const queued = async () => (await allOps(h)).some(
    (op) => op.entity === "plan_days" && op.entity_id >= start && op.entity_id <= end,
  );
  const waiting = await queued().catch((cause) => { rethrowAccountChanged(cause); return false; });
  if (!waiting) return true;
  try {
    await syncOnce(h);
    if (await queued()) await syncOnce(h);
    return !await queued();
  } catch (cause) {
    rethrowAccountChanged(cause);
    return false;
  }
}
