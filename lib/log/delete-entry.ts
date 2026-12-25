/** Durable delete flow across card, outbox, mirror, pending record, and server. */
import { accountHandle, assertCurrent, isCurrent, type AccountHandle } from "@/lib/device/account";
import { browserClient } from "@/lib/supabase/client";
import { withAccount } from "@/lib/device/account-supabase";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { getDay, removeExtra } from "@/lib/store";
import type { LoggedFood, SlotId } from "@/lib/types";
import { forgetDeferred } from "@/lib/log/deferred-store";
import { isCommitting } from "@/lib/log/live-commits";
import { planAgain } from "@/lib/log/plan-again";
import { clearPending, countAttempt, isDeleted, markDeleted, type PendingLogEntry, readPendingOrNull, readyNow, recordFor, retireExactDelete } from "@/lib/log/pending";
import { dropQueuedOps, hasQueuedOp } from "@/lib/log-commit-settle";
import { readEntryRow, restoreEntry } from "@/lib/log/restore-entry";
import { deleteRow, getRow } from "@/lib/sync/idb";
import { enqueue } from "@/lib/sync/outbox";

export { isDeleted };
type Row = Record<string, unknown>;
const nothingSent = (records: PendingLogEntry[] | null, queued: boolean | "unknown", mirror: Row | undefined | "unreadable", entryId: string) =>
  records !== null && queued === false && mirror === undefined && !records.some((r) => r.entryId === entryId);
const neverOnTheWire = (records: PendingLogEntry[] | null, queued: boolean | "unknown", mirror: Row | undefined | "unreadable", card: LoggedFood | undefined, entryId: string) =>
  nothingSent(records, queued, mirror, entryId) && card !== undefined && card.rev === undefined
    && (!card.foodId.startsWith("catalog:") || card.localOnly === true) && (card.items ?? []).every((i) => i.food_ref_id.startsWith("local:"));
const mirrorRow = (h: AccountHandle, entryId: string): Promise<Row | undefined | "unreadable"> =>
  getRow(h, "log_entries", entryId).then((r) => r as Row | undefined, (e) => { if (!isCurrent(h)) throw e; return "unreadable"; });

export async function forgetLoggedEntry(date: string, entryId: string, h: AccountHandle = accountHandle(),
  /** `onRemoved` runs once the card is gone, and again when the planned meal is back; the rest can take as long as the network does. */
  opts: { expectRev?: number; onRemoved?: () => void } = {}): Promise<"done" | "conflict"> {
  const deferred = await forgetDeferred(h, entryId);
  const mirror = await mirrorRow(h, entryId);
  const mirrored = typeof mirror === "object" && typeof mirror?.rev === "number" ? mirror.rev : null;
  const card = getDay(date)?.extras?.find((extra) => extra.id === entryId);
  const slot = card?.slot ?? (typeof mirror === "object" ? mirror.slot : undefined);
  const reopen = async () => {
    // A copy (`expectRev`) goes because the same food is logged elsewhere, so its meal was eaten.
    if (opts.expectRev !== undefined || typeof slot !== "string") return;
    try { if (await planAgain(h, date, slot as SlotId)) opts.onRemoved?.(); }
    catch { console.warn("The planned meal did not come back after its log was deleted."); }
  };
  const [queued, records] = [await hasQueuedOp(h, entryId), await readPendingOrNull(h)];
  assertCurrent(h);
  removeExtra(date, entryId); opts.onRemoved?.();
  await dropQueuedOps(h, entryId);
  await deleteRow(h, "log_entries", entryId).catch(() => undefined);
  // A waiting entry that a sync is sending right now needs its delete kept, or it comes back from the server.
  if (deferred !== "sending" && (neverOnTheWire(records, queued, mirror, card, entryId)
    || (deferred === "waiting" && !(await isCommitting(entryId)) && nothingSent(records, queued, mirror, entryId)))) {
    await clearPending(h, entryId); await reopen();
    return "done";
  }
  await markDeleted(h, entryId, { confirmed: mirrored !== null, expectRev: opts.expectRev });
  await reopen();
  return (await finishDelete(h, entryId)) === "conflict" ? "conflict" : "done";
}

export const finishDelete = async (h: AccountHandle, entryId: string): Promise<boolean | "conflict"> =>
  (await isCommitting(entryId)) ? true : completeDelete(h, entryId);

async function queueDelete(h: AccountHandle, entryId: string, baseRev: number, exact = false): Promise<boolean> {
  try {
    await enqueue(h, { op_id: crypto.randomUUID(), entity: "log_entries", entity_id: entryId, kind: "delete", base_rev: baseRev, payload: {}, client_ts: new Date().toISOString(), ...(exact ? { exact_rev: true as const } : {}) });
    return true;
  } catch (e) { if (!isCurrent(h)) throw e; console.warn("Could not queue the delete for an entry the server already has."); return false; }
}

async function completeDelete(h: AccountHandle, entryId: string): Promise<boolean | "conflict"> {
  const record = await recordFor(h, entryId);
  if (record?.state !== "deleted") return true;
  if (record.expectRev !== undefined) {
    const row = await readEntryRow(h, entryId);
    if (row === "unreadable") return false;
    if (row === "gone") { await retireExactDelete(h, entryId, record.expectRev); return true; }
    if (row.rev === record.expectRev) {
      if (!(await queueDelete(h, entryId, record.expectRev, true))) return false;
      await retireExactDelete(h, entryId, record.expectRev);
      return true;
    }
    if (!(await retireExactDelete(h, entryId, record.expectRev))) return true;
    await restoreEntry(h, entryId, row);
    return "conflict";
  }
  const server = await readServerEntry(h, entryId);
  if (server === "unreadable") return false;
  if (server === "gone") { await clearPending(h, entryId); return true; }
  if (!(await queueDelete(h, entryId, server.rev))) return false;
  await clearPending(h, entryId);
  return true;
}

/** Server revision and date, or `"gone"` only on a tombstone (missing row = `"unreadable"`). */
export const readServerEntry = (h: AccountHandle, entryId: string): Promise<{ rev: number; date: string | null } | "gone" | "unreadable"> =>
  withinBudget((async () => {
    try {
      const current = await withAccount(h, () => browserClient().from("log_entries").select("id, rev, deleted_at, local_date").eq("id", entryId).maybeSingle());
      if (current.error) return "unreadable" as const;
      const row = current.data as { rev?: unknown; deleted_at?: unknown; local_date?: unknown } | null;
      if (row !== null && row.deleted_at) return "gone" as const;
      return typeof row?.rev !== "number" ? "unreadable" as const : { rev: row.rev, date: typeof row.local_date === "string" ? row.local_date : null };
    } catch { return "unreadable" as const; }
  })(), "commit", "unreadable");

export async function settleDeletedEntry(h: AccountHandle, entryId: string, date: string | undefined): Promise<void> {
  assertCurrent(h);
  if (date !== undefined) removeExtra(date, entryId);
  await dropQueuedOps(h, entryId);
  await deleteRow(h, "log_entries", entryId).catch(() => undefined);
  await completeDelete(h, entryId);
}

export async function finishPendingDeletes(h: AccountHandle, owed: PendingLogEntry[], now: number = Date.now()): Promise<void> {
  for (const r of owed) {
    const ready = r.userId === null ? r.nextAttemptAt <= now : await readyNow(h, r.entryId, r.userId, now);
    if (ready && !(await finishDelete(h, r.entryId))) await countAttempt(h, r.entryId, now);
  }
}
