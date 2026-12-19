/** Queued log_entries handling for /api/sync/ops: route label creates through applyLogEntry and attach marks. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LogCommitFailure, LogCommitResponse } from "@/lib/log/contract";
import { applyLogEntry, storedEntryFlags } from "@/lib/server/log";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/server/log-label-food";
import { errMsg } from "@/lib/server/log-shared";
import type { OpResult, SyncOp } from "@/lib/sync/types";

export const isLabelFoodOp = (op: SyncOp): boolean =>
  op.entity === "log_entries" && op.kind === "create" && op.payload.save_label_as_food === true && Array.isArray(op.payload.items)
  && op.payload.items.some((i) => (i as { food_ref_id?: unknown })?.food_ref_id === LABEL_FOOD_PLACEHOLDER_REF);
function opResultOf(op: SyncOp, result: LogCommitResponse | LogCommitFailure): OpResult {
  if (result.status === "ok") {
    return { op_id: op.op_id, status: "applied", rev: result.rev, seq: 0, ...(result.flagged?.length ? { flagged: result.flagged } : {}) };
  }
  if (result.status === "conflict") {
    return { op_id: op.op_id, status: "conflict", entity: "log_entries", current_rev: result.current_rev, current: result.entity };
  }
  if (result.status === "deleted") return { op_id: op.op_id, status: "deleted", entity: "log_entries", deleted_at: result.deleted_at };
  if (result.status === "gone") return { op_id: op.op_id, status: "gone" };
  if (result.status === "stale_revision") return { op_id: op.op_id, status: "error", message: "stale_revision" };
  return { op_id: op.op_id, status: "error", message: `invalid: ${result.issues.map((i) => i.path).join(",")}` };
}
export const applyLabelFoodOp = async (client: SupabaseClient, userId: string, op: SyncOp): Promise<OpResult> =>
  opResultOf(op, await applyLogEntry(client, userId, op.payload, { labelFood: op.payload.label_food }));
export async function withLogEntryFlags(client: SupabaseClient, userId: string, op: SyncOp, result: OpResult): Promise<OpResult> {
  if (op.entity !== "log_entries" || (op.kind !== "create" && op.kind !== "update")) return result;
  if (result.status !== "applied" && result.status !== "duplicate") return result;
  try {
    const flagged = await storedEntryFlags(client, userId, op.entity_id);
    return flagged.length ? { ...result, flagged } : result;
  } catch (e) { console.warn(`sync: policy marks for op ${op.op_id} could not be read: ${errMsg(e)}`); return result; }
}
