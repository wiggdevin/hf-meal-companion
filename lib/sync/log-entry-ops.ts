/** Log-entry-specific drain rules (commit path owns in-flight entries; deletes/notes rebase). */
import type { AccountHandle } from "@/lib/device/account";
import { allOps, deleteOp, deleteRow, putOp, type OutboxOp } from "./idb";
import { queuedAfter, replaceQueued, retryStaleRead } from "./row-queue";
import { backoffMs } from "./backoff";
import { PARK_MS } from "./settings";
import { joinNotes, mergeNoteFromBase } from "./merge";
import { isCompleteEntryRow, serverFields } from "@/lib/log/entry-row";
import type { OpResult } from "./types";
import { confirmEntry, isDeleted, recordFor, retireExactDelete } from "@/lib/log/pending";
import { finishDelete } from "@/lib/log/delete-entry";
import { restoreEntry } from "@/lib/log/restore-entry";
import { isCommitting } from "@/lib/log/live-commits";
import { reconcileFromServer } from "@/lib/log/reconcile";
import { markDrainedFlags } from "@/lib/log/drain-flags";

export const MAX_UPDATE_REBASES = 3;
const MOVE_FIELDS = ["eaten_at", "local_date", "tz"] as const;
const sameValue = (f: string, a: unknown, b: unknown) =>
  f === "eaten_at" && typeof a === "string" && typeof b === "string" ? Date.parse(a) === Date.parse(b) : (a ?? null) === (b ?? null);

export async function drainable(due: OutboxOp[]): Promise<OutboxOp[]> {
  const out: OutboxOp[] = [];
  for (const op of due) if (op.entity !== "log_entries" || !(await isCommitting(op.entity_id))) out.push(op);
  return out;
}

export async function settleLogEntry(h: AccountHandle, op: OutboxOp): Promise<void> {
  await confirmEntry(h, op.entity_id);
  await deleteOp(h, op.op_id);
  if (await isDeleted(h, op.entity_id)) await finishDelete(h, op.entity_id);
  else await reconcileFromServer(h, op.entity_id);
}

export async function rebaseLogDelete(h: AccountHandle, op: OutboxOp, currentRev: unknown, now: () => number = Date.now): Promise<void> {
  await deleteRow(h, "log_entries", op.entity_id).catch(() => undefined);
  const attempts = (op.error_attempts ?? 0) + 1;
  const parked = attempts >= MAX_UPDATE_REBASES || typeof currentRev !== "number";
  if (parked) console.warn(`sync: delete for ${op.entity_id} parked after ${attempts} refusals.`);
  await putOp(h, { ...op, base_rev: typeof currentRev === "number" ? currentRev : op.base_rev, error_attempts: attempts, next_attempt_at: now() + (parked ? PARK_MS : backoffMs(attempts)) });
}

export const rebaseLogNote = (h: AccountHandle, op: OutboxOp, result: Extract<OpResult, { status: "conflict" }>, now: () => number = Date.now) =>
  retryStaleRead(() => rebaseLogNoteOnce(h, op, result, now));

async function rebaseLogNoteOnce(h: AccountHandle, op: OutboxOp, result: Extract<OpResult, { status: "conflict" }>, now: () => number): Promise<void> {
  const server = (result.current ?? {}) as Record<string, unknown>;
  const seen = queuedAfter(await allOps(h), op);
  const folded: OutboxOp[] = [];
  for (const next of seen) { if (next.kind !== "update") break; folded.push(next); }
  const latest = folded.at(-1) ?? op;
  const serverTs = typeof result.at === "string" ? result.at : String(server.updated_at ?? "");
  const note = op.note_base === undefined
    ? joinNotes(server.note, latest.payload.note, serverTs, latest.client_ts)
    : mergeNoteFromBase(op.note_base, latest.payload.note, server.note, latest.client_ts, serverTs);
  const attempts = (op.error_attempts ?? 0) + 1;
  const parked = attempts >= MAX_UPDATE_REBASES || typeof result.current_rev !== "number";
  if (parked) console.warn(`sync: note for ${op.entity_id} parked after ${attempts} refusals.`);
  const moved = movedFields([op, ...folded], server, serverTs);
  // Still an Undo only when it is the one move here, as `movedFields` reads it.
  const moves = [op, ...folded].filter((o) => o.base_fields);
  await replaceQueued(h, op, {
    ...op, undo: moves.length === 1 ? moves[0].undo : undefined, base_rev: typeof result.current_rev === "number" ? result.current_rev : op.base_rev,
    payload: { ...serverFields(server), ...moved.fields, id: op.entity_id, note: note ?? null },
    client_ts: latest.client_ts, note_base: (typeof server.note === "string" ? server.note.trim() : "") || null,
    base_fields: moved.base, field_stamps: moved.stamps, error_attempts: attempts, next_attempt_at: now() + (parked ? PARK_MS : backoffMs(attempts)),
  }, folded.map((o) => o.op_id), isCompleteEntryRow(server) ? server : null, seen);
}

export function movedFields(
  ops: readonly Pick<OutboxOp, "payload" | "base_fields" | "client_ts" | "field_stamps" | "undo">[],
  server: Record<string, unknown>, serverTs: string,
): { fields: Record<string, unknown>; base?: Record<string, unknown>; stamps?: Record<string, string> } {
  const moves = ops.filter((op) => op.base_fields && MOVE_FIELDS.some((f) => f in op.base_fields!));
  if (moves.length === 0) return { fields: {} };
  const [start, last] = [moves[0].base_fields!, moves.at(-1)!];
  const end = last.payload as Record<string, unknown>;
  if (!MOVE_FIELDS.some((f) => f in start && !sameValue(f, end[f], start[f]))) return { fields: {} };
  const theirs = MOVE_FIELDS.some((f) => f in start && !sameValue(f, server[f], start[f]));
  const movedAt = last.field_stamps?.eaten_at ?? last.client_ts;
  const serverAt = Date.parse(serverTs);
  // An Undo never replaces a time set elsewhere, whenever it was tapped. A move queued before it keeps the time rule.
  if (theirs && ((last.undo && moves.length === 1) || Number.isNaN(serverAt) || serverAt > Date.parse(movedAt))) return { fields: {} };
  const fields = Object.fromEntries(MOVE_FIELDS.filter((f) => f in end).map((f) => [f, end[f]]));
  return { fields, base: Object.fromEntries(Object.keys(fields).map((f) => [f, server[f] ?? null])), stamps: { eaten_at: movedAt } };
}

export async function handleLogEntryResult(h: AccountHandle, result: OpResult, op: OutboxOp): Promise<boolean> {
  if (result.status === "applied" || result.status === "duplicate") {
    await settleLogEntry(h, op);
    markDrainedFlags(h, op.entity_id, op.payload.local_date, result.flagged);
    return true;
  }
  if (result.status !== "conflict") return false;
  if (op.kind === "delete" && op.exact_rev) {
    await deleteOp(h, op.op_id);
    if ((await recordFor(h, op.entity_id)) && !(await retireExactDelete(h, op.entity_id, op.base_rev ?? undefined))) return true;
    if (result.current && typeof result.current === "object") await restoreEntry(h, op.entity_id, result.current as Record<string, unknown>);
  } else if (op.kind === "delete") await rebaseLogDelete(h, op, result.current_rev);
  else if (op.kind === "update") await rebaseLogNote(h, op, result);
  else await settleLogEntry(h, op);
  return true;
}
