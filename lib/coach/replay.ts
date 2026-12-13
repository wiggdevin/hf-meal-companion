"use client";

/**
 * One action card is one write (JG-004). Its ids come from the account and the card's actionId, so
 * a replay (the applied ring evicted it, the phone's cache was cleared, a second device) is the
 * same write. A replay never brings back, or writes over, what the person did since.
 */
import type { CoachAction } from "@/lib/coach/actions";
import { round1 } from "@/lib/coach/apply-shared";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { uuidV5 } from "@/lib/foods/uuid5";
import { findCard } from "@/lib/log/card-find";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { OP_NAMESPACE } from "@/lib/log/op-id";
import { isDeleted } from "@/lib/log/pending";
import { projectPulledEntry } from "@/lib/log/pulled-entry";
import { reconcileFromServer, storedRow } from "@/lib/log/reconcile";
import { loadStore, saveStoreFor } from "@/lib/store";
import { allOps, deleteRow, getRow } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";

export type Row = Record<string, unknown>;

/** The id this card writes under; `part` names one of several rows (an item, a shopping line). */
export function replayId(h: AccountHandle, action: CoachAction, part = ""): Promise<string> {
  return uuidV5(OP_NAMESPACE,
    `coach-action:${action.kind}:${h.userId.toLowerCase()}:${action.actionId}:${part}`);
}

/**
 * What this phone already knows about the card's entry: the person removed it, it is here (saved,
 * or still queued to send), or null. A read that fails answers null: the commit then sends the same
 * ids again, and the server writes nothing twice.
 */
export async function priorEntry(h: AccountHandle, entryId: string): Promise<"removed" | Row | null> {
  if (await isDeleted(h, entryId)) return "removed";
  try {
    const ops = (await allOps(h)).filter((op) => op.entity === "log_entries" && op.entity_id === entryId);
    if (ops.some((op) => op.kind === "delete")) return "removed";
    const row = await getRow(h, "log_entries", entryId) as Row | undefined;
    if (!row) return null;
    if (row.deleted_at) return "removed";
    return typeof row.rev === "number" || ops.length > 0 ? row : null;
  } catch (e) {
    rethrowAccountChanged(e);
    return null;
  }
}

/**
 * The server had this entry already. It answers a replay `ok` also when the person has removed the
 * meal since, so the stored row decides. Null: it could not be read. This commit's own copy then
 * leaves the mirror, or the next try would trust it instead of asking again.
 */
export async function replayedEntry(h: AccountHandle, entryId: string): Promise<"removed" | Row | null> {
  const outcome = await reconcileFromServer(h, entryId);
  if (outcome === "deleted" || await isDeleted(h, entryId)) return "removed";
  const row = outcome === "settled" ? await getRow(h, "log_entries", entryId) as Row | undefined : undefined;
  if (row && isCompleteEntryRow(row)) return row;
  await deleteRow(h, "log_entries", entryId);
  return null;
}

/** Today's card for an entry that exists already: the stored row's words and numbers, over the
 *  card the action describes. A card already on a day is newer than either and stays. */
export function showStoredEntry(h: AccountHandle, date: string, card: LoggedFood, row: Row): void {
  assertCurrent(h);
  const store = loadStore();
  if (findCard(store.days, card.id)) return;
  const items = isCompleteEntryRow(row) ? row.items as { grams?: unknown }[] : null;
  // The projection keeps a card's own portion words, and these may describe an older version.
  const base = items ? { ...card, portionLabel: `${items.length} item${items.length === 1 ? "" : "s"}`,
    grams: round1(items.reduce((sum, item) => sum + Number(item.grams ?? 0), 0)) } : card;
  const day = store.days[date] ?? { date };
  const days = { ...store.days, [date]: { ...day, extras: [...(day.extras ?? []), base] } };
  saveStoreFor(h, { ...store, days: projectPulledEntry(days, card.id, storedRow(row)) });
}
