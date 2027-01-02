/** Local outbox queue and drain (transport injected via `push`). */
import { allOps, appendOp, appendOpWithRow, countOps, deleteOp, deleteRow, getCursor, putOp, setCursor, wireOp, type AccountHandle, type OutboxOp, type OwnedOp, type QueuePrecondition, type QueuedSyncOp } from "./idb";
import { drainable, handleLogEntryResult } from "./log-entry-ops";
import { applyFoodMembershipResult, type SyncResult } from "./outbox-membership";
import { dropSuperseded } from "./queued-marks";
import { encodeKey } from "./keys";
import type { Row } from "./merge";
import { resendGutState, serverTimestampOf, settleConflict, TARGETS_CHANGED_EVENT } from "./outbox-conflict";
import { isRoleDelta } from "./role-delta";
import { headOfLine, requeueInPlace, retryStaleRead, settleAppliedRow, settleDeletedRow, settleReplayedWater } from "./row-queue";
import { projectMirroredPlanDay } from "./plan-days";
import { clearPulledUserSettings, mutateSettingsRow, USER_SETTINGS_KEY, settleUserSettings, selectAndFreezeSettings } from "./settings";
import { OP_ENTITIES, type OpResult, type OpsResponse, type SyncOp } from "./types";
import { withSettingsProvenance } from "./user-settings";
import { backoffMs } from "./backoff";
import { backOffTransport, isBodyFault, parkOrRetry, releaseParkedOnNewBuild, retryParked } from "./outbox-park";

export { USER_SETTINGS_KEY, backoffMs, retryParked, serverTimestampOf, TARGETS_CHANGED_EVENT };
export const [MAX_OPS_PER_PUSH, MAX_PUSH_BYTES, OUTBOX_QUEUED_EVENT] = [200, 900_000, "meal-companion:outbox-queued"] as const;
const SETTINGS = "user_settings";

export type PushFn = (ops: OwnedOp[]) => Promise<OpsResponse>;
export type DrainResult = { pushed: number; applied: number; conflicts: number; dropped: number; errored: number; failed: boolean; retryAfterMs: number | null };

function assertKeyMatchesPayload(op: SyncOp): void {
  if (!(OP_ENTITIES as readonly string[]).includes(op.entity)) throw new TypeError(`${String(op.entity)}: not a synced entity; it cannot be queued offline`);
  if (op.kind === "delete" || op.kind === "restore" || isRoleDelta(op)) return;
  const fromPayload = encodeKey(op.entity, op.payload);
  if (fromPayload !== op.entity_id) throw new TypeError(`${op.entity}: entity_id ${op.entity_id} does not match its payload key ${fromPayload}`);
}

export const announceQueued = () => { globalThis.dispatchEvent?.(new Event(OUTBOX_QUEUED_EVENT)); };
export const pendingCount = (h: AccountHandle) => countOps(h);
export const mutateUserSettings = <T>(h: AccountHandle, mutate: (current: Row) => { row: Row; op: SyncOp; result: T }, now: number = Date.now()) =>
  mutateSettingsRow(h, (current) => withSettingsProvenance(current as Row, mutate(current as Row)), now);

export async function enqueue(h: AccountHandle, op: QueuedSyncOp, now: number = Date.now()): Promise<OutboxOp> {
  assertKeyMatchesPayload(op);
  const queued = await appendOp(h, op, now);
  announceQueued();
  return queued;
}

export async function enqueueWithRow(h: AccountHandle, row: Record<string, unknown>, op: QueuedSyncOp, now: number = Date.now(), precondition?: QueuePrecondition): Promise<OutboxOp> {
  assertKeyMatchesPayload(op);
  const queued = await appendOpWithRow(h, row, op, now, precondition);
  announceQueued();
  return queued;
}

// Measure UTF-8 wire bytes (always send at least one op so the queue cannot stall).
const byteLength = (text: string) => new TextEncoder().encode(text).length;
function capByBytes(ops: OutboxOp[]): OutboxOp[] {
  const out: OutboxOp[] = [];
  let bytes = byteLength('{"ops":[]}');
  for (const op of ops) {
    const size = byteLength(JSON.stringify(wireOp(op))) + (out.length > 0 ? 1 : 0);
    if (out.length > 0 && bytes + size > MAX_PUSH_BYTES) break;
    bytes += size;
    out.push(op);
  }
  return out;
}

async function onConflict(h: AccountHandle, result: Extract<OpResult, { status: "conflict" }>, op: OutboxOp, now: () => number): Promise<void> {
  const requeued = await retryStaleRead(async () => {
    const rebase = await settleConflict(h, result, op, now);
    if (!rebase) return false;
    assertKeyMatchesPayload(rebase.op);
    await requeueInPlace(h, op, rebase.op, rebase.retire, rebase.mirror, now(), rebase.seen);
    if (rebase.then) await enqueueWithRow(h, rebase.mirror, rebase.then, now());
    return true;
  });
  if (!requeued) return;
  if (op.entity === "plan_days") await projectMirroredPlanDay(h, op.entity_id);
  announceQueued();
}

async function applyApplied(h: AccountHandle, result: Extract<OpResult, { status: "applied" }>, op: OutboxOp, now: () => number): Promise<void> {
  if (op.entity === SETTINGS && op.kind !== "delete" && op.kind !== "restore") return settleUserSettings(h, op, { status: "applied", rev: result.rev }, now());
  if (op.entity === "gut_log" && op.kind === "restore" && result.rev !== Number(op.base_rev) + 1 && await resendGutState(h, op, now())) return announceQueued();
  const at = new Date(now()).toISOString();
  const outcome = await settleAppliedRow(h, op, (local) =>
    op.kind === "delete" ? { ...(local ?? op.payload), deleted_at: at, rev: result.rev }
      : op.kind === "restore" ? (local ? { ...local, deleted_at: null, rev: result.rev } : null)
        : { ...(local ?? {}), ...op.payload, rev: result.rev });
  if (outcome !== "missing") return;
  const cursor = await getCursor(h);
  if (result.seq > 0 && result.seq - 1 < cursor) await setCursor(h, result.seq - 1);
  await deleteOp(h, op.op_id);
}

const dropOp = (h: AccountHandle, op: OutboxOp) =>
  op.entity === SETTINGS ? settleUserSettings(h, op, { status: "drop" }) : deleteOp(h, op.op_id);

export async function applyResult(h: AccountHandle, result: SyncResult, op: OutboxOp, now: () => number = Date.now): Promise<void> {
  if (await applyFoodMembershipResult(h, result, op, () => parkOrRetry(h, op, "unexpected rejected result", now))) return;
  if (op.entity === "log_entries" && await handleLogEntryResult(h, result as OpResult, op)) return;
  if (result.status === "applied") return applyApplied(h, result, op, now);
  if (result.status === "conflict") return onConflict(h, result, op, now);
  if (result.status === "deleted") {
    if (op.entity === SETTINGS) { await clearPulledUserSettings(h); return deleteOp(h, op.op_id); }
    if (op.entity === "gut_log" && !op.undo && (op.kind === "create" || op.kind === "update")) return putOp(h, { ...op, kind: "create", base_rev: null, next_attempt_at: now() });
    return settleDeletedRow(h, op);
  }
  if (result.status === "unsupported") { console.warn(`sync: op ${op.op_id} (${op.entity} ${op.kind}) is unsupported by the server; dropping`); return dropOp(h, op); }
  if (result.status === "error") return result.retryable === true ? void (await backOffTransport(h, [op], now())) : parkOrRetry(h, op, result.message, now);
  if (result.status === "duplicate" && op.entity === SETTINGS) return settleUserSettings(h, op, { status: "duplicate" }, now());
  if (result.status === "duplicate" && op.entity === "water_log") return settleReplayedWater(h, op);
  if (result.status === "gone") {
    if (op.kind === "delete" || op.kind === "restore" || isRoleDelta(op)) { await deleteRow(h, op.entity, op.entity_id); return deleteOp(h, op.op_id); }
    return putOp(h, { ...op, kind: "create", base_rev: null, next_attempt_at: now() });
  }
  return dropOp(h, op);
}

export async function drainOutbox(h: AccountHandle, push: PushFn, now: () => number = Date.now): Promise<DrainResult> {
  const all = await allOps(h);
  const at = now(); // sampled after `allOps` so a fresh settings edit is never future-dated
  const ready = await drainable(headOfLine(all, all.filter((o) => o.next_attempt_at <= at && o.entity !== SETTINGS)));
  const { op: settingsOp, parked } = await selectAndFreezeSettings(h, at);
  const due = capByBytes([...ready, ...(settingsOp ? [settingsOp] : [])].sort((a, b) => a.seq - b.seq).slice(0, MAX_OPS_PER_PUSH));
  const out: DrainResult = { pushed: 0, applied: 0, conflicts: 0, dropped: 0, errored: 0, failed: false, retryAfterMs: null };
  if (due.length === 0) return { ...out, failed: parked > 0 };
  const parts: OutboxOp[][] = [due];
  while (parts.length > 0) {
    const part = parts.shift()!;
    let response: OpsResponse;
    try { response = await push(part.map(wireOp)); }
    catch (e) {
      if (isBodyFault(e) && part.length > 1) { const half = Math.ceil(part.length / 2); parts.unshift(part.slice(0, half), part.slice(half)); continue; }
      out.failed = true;
      if (isBodyFault(e)) { if (!(await dropSuperseded(h, part[0]))) await parkOrRetry(h, part[0], `push rejected with ${e.status}`, now); out.errored += 1; continue; }
      const wait = await backOffTransport(h, [...part, ...parts.flat()], at);
      out.retryAfterMs = Math.min(out.retryAfterMs ?? wait, wait);
      return out;
    }
    const byId = new Map(part.map((o) => [o.op_id, o]));
    const answered = new Set<string>();
    out.pushed += part.length;
    for (const result of response.results as SyncResult[]) {
      if (!result || typeof result !== "object") continue;
      const op = byId.get(result.op_id);
      if (!op) continue;
      answered.add(op.op_id);
      await applyResult(h, result, op, now);
      if (result.status === "applied") out.applied += 1;
      else if (result.status === "conflict" || result.status === "rejected") out.conflicts += 1;
      else if (result.status === "error" || (result.status === "gone" && op.kind !== "delete" && op.kind !== "restore")) out.errored += 1;
      else out.dropped += 1;
    }
    const unanswered = part.filter((o) => !answered.has(o.op_id));
    if (unanswered.length > 0) {
      out.failed = true;
      const wait = await backOffTransport(h, unanswered, at);
      out.retryAfterMs = Math.min(out.retryAfterMs ?? wait, wait);
    }
    if ((await releaseParkedOnNewBuild(h, response.server_build, now())) > 0) announceQueued();
  }
  return out;
}
