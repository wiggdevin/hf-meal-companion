"use client";

// Deterministic ids per coach action card so replays never duplicate writes or overwrite later edits.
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
export const replayId = (h: AccountHandle, action: CoachAction, part = ""): Promise<string> =>
  uuidV5(OP_NAMESPACE, `coach-action:${action.kind}:${h.userId.toLowerCase()}:${action.actionId}:${part}`);

export async function priorEntry(h: AccountHandle, entryId: string): Promise<"removed" | Row | null> {
  if (await isDeleted(h, entryId)) return "removed";
  try {
    const ops = (await allOps(h)).filter((op) => op.entity === "log_entries" && op.entity_id === entryId);
    if (ops.some((op) => op.kind === "delete")) return "removed";
    const row = await getRow(h, "log_entries", entryId) as Row | undefined;
    if (!row) return null;
    if (row.deleted_at) return "removed";
    return typeof row.rev === "number" || ops.length > 0 ? row : null;
  } catch (e) { rethrowAccountChanged(e); return null; }
}

export async function replayedEntry(h: AccountHandle, entryId: string): Promise<"removed" | Row | null> {
  const outcome = await reconcileFromServer(h, entryId);
  if (outcome === "deleted" || await isDeleted(h, entryId)) return "removed";
  const row = outcome === "settled" ? await getRow(h, "log_entries", entryId) as Row | undefined : undefined;
  if (row && isCompleteEntryRow(row)) return row;
  await deleteRow(h, "log_entries", entryId);
  return null;
}

export function showStoredEntry(h: AccountHandle, date: string, card: LoggedFood, row: Row): void {
  assertCurrent(h);
  const store = loadStore();
  if (findCard(store.days, card.id)) return;
  const items = isCompleteEntryRow(row) ? row.items as { grams?: unknown }[] : null;
  const base = items ? {
    ...card, portionLabel: `${items.length} item${items.length === 1 ? "" : "s"}`,
    grams: round1(items.reduce((sum, item) => sum + Number(item.grams ?? 0), 0)),
  } : card;
  const day = store.days[date] ?? { date };
  saveStoreFor(h, { ...store, days: projectPulledEntry({ ...store.days, [date]: { ...day, extras: [...(day.extras ?? []), base] } }, card.id, storedRow(row)) });
}
