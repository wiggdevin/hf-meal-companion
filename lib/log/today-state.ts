/** Derive Today's pending/stale/unsaved/lost entry sets from records, outbox, and deferred picks. */
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import { deferredEntryIds } from "@/lib/log/deferred-store";
import { readPending } from "@/lib/log/pending";
import { allOps, queuedEntityIds } from "@/lib/sync/idb";

export type LogEntryStates = {
  pending: Set<string>; stale: Set<string>; unsaved: Set<string>; lost: Set<string>;
};

export async function pendingEntryIds(h: AccountHandle = accountHandle()): Promise<Set<string>> {
  const all = await logEntryStates(h);
  return new Set([...all.pending, ...all.stale, ...all.unsaved, ...all.lost]);
}

export async function logEntryStates(h: AccountHandle = accountHandle()): Promise<LogEntryStates> {
  const [queued, records, deferred] = await Promise.all([
    queuedEntityIds(h, "log_entries"), readPending(h), deferredEntryIds(h),
  ]);
  const stale = new Set<string>();
  const unsaved = new Set<string>();
  const lost = new Set<string>();
  const pending = new Set<string>([...queued, ...deferred]);
  for (const r of records) {
    if (r.state === "deleted") continue;
    if (r.state !== "stale") { pending.add(r.entryId); continue; }
    (r.confirmed ? stale : r.request !== undefined ? unsaved : lost).add(r.entryId);
  }
  for (const id of pending) { stale.delete(id); unsaved.delete(id); lost.delete(id); }
  for (const r of records) {
    if (r.state !== "deleted") continue;
    pending.delete(r.entryId); stale.delete(r.entryId); unsaved.delete(r.entryId); lost.delete(r.entryId);
  }
  return { pending, stale, unsaved, lost };
}

export const pendingIds = async (h: AccountHandle) =>
  (await readPending(h)).filter((r) => r.state !== "deleted").map((r) => r.entryId);

export const deletedIds = async (h: AccountHandle) =>
  (await readPending(h)).filter((r) => r.state === "deleted").map((r) => r.entryId);

export async function cappedIds(h: AccountHandle): Promise<{ stale: string[]; unsaved: string[]; lost: string[] }> {
  const capped = (await readPending(h)).filter((r) => r.state === "stale");
  return {
    stale: capped.filter((r) => r.confirmed).map((r) => r.entryId),
    unsaved: capped.filter((r) => !r.confirmed && r.request !== undefined).map((r) => r.entryId),
    lost: capped.filter((r) => !r.confirmed && r.request === undefined).map((r) => r.entryId),
  };
}

/** Most recent day (other than `viewedDate`) holding an unfinished create owned by this account. */
export async function savingElsewhere(
  viewedDate: string, h: AccountHandle = accountHandle(),
): Promise<{ date: string; count: number } | null> {
  const byDate = new Map<string, Set<string>>();
  const add = (date: unknown, entryId: string) => {
    if (typeof date === "string" && date !== viewedDate) {
      byDate.set(date, (byDate.get(date) ?? new Set()).add(entryId));
    }
  };
  const mine = (await readPending(h)).filter((r) => r.state !== "deleted" && (r.userId === h.userId || r.userId === null));
  for (const r of mine) add(r.localDate, r.entryId);
  const owned = new Set(mine.map((r) => r.entryId));
  for (const op of await allOps(h)) {
    if (op.entity === "log_entries" && op.kind === "create" && owned.has(op.entity_id)) {
      add((op.payload as { local_date?: unknown }).local_date, op.entity_id);
    }
  }
  const [date, ids] = [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]))[0] ?? [];
  return date === undefined || ids === undefined ? null : { date, count: ids.size };
}
