/** Post-response commit settlement: reconcile mirror row and Today card, or roll back on 4xx. */
import { AccountChanged, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { LogCommitFailure, LogCommitRequest, LogCommitResponse } from "@/lib/log/contract";
import { isCompleteItem, serverFields } from "@/lib/log/entry-row";
import { getDay, removeExtra, updateExtra } from "@/lib/store";
import { isDeleted } from "@/lib/log/pending";
import { canPatchCard, reconcileFromServer, type ReconcileOutcome } from "@/lib/log/reconcile";
import { rowNutritionPartial } from "@/lib/log/partial-mark";
import { loadPartialRecipeRefIds } from "@/lib/recipes-client";
import { deleteOp, deleteRow, getRow, putRow } from "@/lib/sync/idb";
import { mergedItems } from "@/lib/log/card-items";
import { withItemMass, withServerAmount } from "@/lib/log/mass";
import { opIdFor } from "@/lib/log/op-id";
import type { LoggedFood } from "@/lib/types";
export { reconcileFromServer, retryPendingReconciles, type ReconcileOutcome } from "@/lib/log/reconcile";
export { dropQueuedOps, hasQueuedOp, ownWriteQueued } from "@/lib/log/queued-ops";
export type CommitAccepted = { status: "accepted" };
export type CommitRefused = { status: "refused" };
export type SettledResult = LogCommitResponse | LogCommitFailure | CommitAccepted | CommitRefused;
export type OptimisticWrite = { date: string; entry: LoggedFood };
export type MirrorBefore = { read: true; previous: Record<string, unknown> | undefined; attemptId: string } | { read: false; attemptId: string };
export function reconcileEntry(entry: LoggedFood, result: LogCommitResponse): Partial<LoggedFood> {
  const patch: Partial<LoggedFood> = {};
  if (typeof result.rev === "number") patch.rev = result.rev;
  const flagged = Array.isArray(result.flagged) ? result.flagged : [];
  if (flagged.length > 0) patch.flags = [...new Set([...(entry.flags ?? []), ...flagged.map((f) => flagName(f.message))])];
  const marks = Array.isArray(result.partial_nutrition) ? result.partial_nutrition : [];
  if (marks.length > 0) patch.nutritionPartial = true;
  else if (!result.nutrition_unchecked && Array.isArray(result.items) && result.items.length > 0) patch.nutritionPartial = undefined;
  if (entry.items?.length && Array.isArray(result.items)) {
    const byId = new Map(result.items.map((i) => [i.id, i]));
    Object.assign(patch, withItemMass(entry, entry.items.map((item) => { const s = byId.get(item.id); return s ? withServerAmount(item, s) : item; })));
  }
  return patch;
}
export const localRow = (req: LogCommitRequest, attemptId: string): Record<string, unknown> => ({
  _attempt: attemptId, id: req.entry_id, eaten_at: req.eaten_at, tz: req.tz, local_date: req.local_date,
  slot: req.slot, method: req.method, note: req.note ?? null, rev: null, items: req.items.map((item) => ({ ...item, entry_id: req.entry_id })),
});
/** Restore or delete the mirror row only if it still belongs to this attempt. */
export async function rollbackMirror(h: AccountHandle, entryId: string, before: MirrorBefore): Promise<boolean> {
  if (!before.read) return false;
  try {
    const current = await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined;
    if (current !== undefined && current._attempt !== before.attemptId) return false;
    if (before.previous) await putRow(h, "log_entries", entryId, before.previous); else await deleteRow(h, "log_entries", entryId);
    return true;
  } catch (e) {
    if (e instanceof AccountChanged) return false;
    console.warn("Could not roll back the mirrored entry.");
    return false;
  }
}
export async function settleAccepted(
  h: AccountHandle, req: LogCommitRequest, result: SettledResult, before: MirrorBefore, optimistic?: OptimisticWrite,
): Promise<ReconcileOutcome> {
  await dropCommitOp(h, req);
  if (result.status !== "ok") {
    console.warn("The commit was accepted but its answer was not contract-shaped.");
    return reconcileFromServer(h, req.entry_id);
  }
  const outcome = await reconcileMirror(h, req, result, before.attemptId);
  // Check deletion after the async read so a concurrent delete isn't resurrected.
  if (optimistic && outcome !== "deleted" && !await isDeleted(h, req.entry_id)) {
    const current = getDay(optimistic.date)?.extras?.find((extra) => extra.id === req.entry_id);
    const held = typeof current?.rev === "number" ? current.rev : null;
    if (canPatchCard(typeof result.rev === "number" ? result.rev : null, held, null)) {
      assertCurrent(h); updateExtra(optimistic.date, req.entry_id, reconcileEntry(current ?? optimistic.entry, result));
    }
  }
  return outcome;
}
export async function settleRefused(
  h: AccountHandle, req: LogCommitRequest, result: SettledResult, before: MirrorBefore, optimistic?: OptimisticWrite,
): Promise<boolean> {
  await dropCommitOp(h, req);
  const entity = result.status === "conflict" && result.entity && typeof result.entity === "object" ? result.entity as Record<string, unknown> : null;
  if (entity) {
    await putRow(h, "log_entries", req.entry_id, entity).catch(rethrowAccountChanged);
    if (optimistic) {
      assertCurrent(h);
      const patch = reconcileFromEntity(optimistic.entry, entity);
      const partial = rowNutritionPartial(entity, await loadPartialRecipeRefIds(h));
      if (partial !== null) patch.nutritionPartial = partial || undefined;
      assertCurrent(h); updateExtra(optimistic.date, req.entry_id, patch);
    }
    return true;
  }
  const superseded = await laterAttemptStands(h, req.entry_id, before);
  await rollbackMirror(h, req.entry_id, before);
  if (optimistic && !superseded) { assertCurrent(h); removeExtra(optimistic.date, req.entry_id); }
  return superseded;
}
async function laterAttemptStands(h: AccountHandle, entryId: string, before: MirrorBefore): Promise<boolean> {
  try {
    const current = await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined;
    return current !== undefined && current._attempt !== before.attemptId;
  } catch (e) { rethrowAccountChanged(e); return false; }
}
export function reconcileFromEntity(entry: LoggedFood, entity: Record<string, unknown>): Partial<LoggedFood> {
  const patch: Partial<LoggedFood> = {};
  if (typeof entity.rev === "number") patch.rev = entity.rev;
  if (typeof entity.note === "string" || entity.note === null) patch.note = entity.note ?? undefined;
  const rows = Array.isArray(entity.items) ? entity.items as Record<string, unknown>[] : [];
  if (rows.length > 0) Object.assign(patch, withItemMass(entry, mergedItems(entry, rows)));
  return patch;
}
/** Drop only this commit's op; later queued writes (e.g. a note edit) stay in the outbox. */
export async function dropCommitOp(h: AccountHandle, req: LogCommitRequest): Promise<void> {
  try { await deleteOp(h, opIdFor(req.entry_id, req.base_rev)); }
  catch (e) { rethrowAccountChanged(e); console.warn("Could not clear the queued write for a committed entry."); }
}
function reconciledRow(req: LogCommitRequest, result: LogCommitResponse, attemptId: string): Record<string, unknown> | null {
  if (!Array.isArray(result.items) || result.items.length === 0) return null;
  if (!result.items.every(isCompleteItem)) { console.warn("The commit's answer described its items too thinly to store."); return null; }
  return { ...serverFields(localRow(req, attemptId)), rev: result.rev, totals: result.totals, flagged: Array.isArray(result.flagged) ? result.flagged : [], items: result.items };
}
export async function reconcileMirror(h: AccountHandle, req: LogCommitRequest, result: LogCommitResponse, attemptId: string): Promise<ReconcileOutcome> {
  const row = reconciledRow(req, result, attemptId);
  try { if (row && !await mirrorIsNewer(h, req.entry_id, result.rev)) await putRow(h, "log_entries", req.entry_id, row); }
  catch (e) { rethrowAccountChanged(e); console.warn("Could not reconcile the mirrored entry."); }
  return reconcileFromServer(h, req.entry_id);
}
async function mirrorIsNewer(h: AccountHandle, entryId: string, rev: unknown): Promise<boolean> {
  if (typeof rev !== "number") return false;
  try {
    const held = (await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined)?.rev;
    return typeof held === "number" && held > rev;
  } catch (e) { rethrowAccountChanged(e); return false; }
}
export const flagName = (message: string): string => { const parts = message.split(":"); return parts[parts.length - 1] || message; };
