/** Conflict rebase logic split out of `./outbox.ts`. */
import { deleteOp, getRow, opsAfter, putRow, wireOp, type AccountHandle, type OutboxOp, type QueuedSyncOp } from "./idb";
import { replaceQueued, requeueInPlace, retryStaleRead } from "./row-queue";
import { carriedPlanDayStamps, mergeEntity, mergePlanDayFields, NEVER_MERGED, planDayStamps, rebaseOp, type Row } from "./merge";
import { hasStoredRole, isRoleDelta } from "./role-delta";
import { settleUserSettings } from "./settings";
import type { OpResult, SyncOp } from "./types";

export const TARGETS_CHANGED_EVENT = "meal-companion:targets-changed";
export type Rebase = { op: QueuedSyncOp; retire: string[]; mirror: Row; seen: OutboxOp[]; then?: QueuedSyncOp };

const SERVER_OWNED = ["user_id", "rev", "seq", "created_at", "updated_at"] as const;
const FAVORITES: ReadonlySet<string> = new Set(["favorites_foods", "favorites_recipes", "favorites_meals"]);
/** `tap_at` is when the person tapped; a re-sent op keeps it, unlike `client_ts`. */
const tapOf = (op: OutboxOp): Row => (typeof op.payload.tap_at === "string" ? { tap_at: op.payload.tap_at } : {});
const restarAsRestore = (op: OutboxOp, currentRev: number, now: number): SyncOp => ({
  op_id: crypto.randomUUID(), entity: op.entity, entity_id: op.entity_id, kind: "restore", base_rev: currentRev, payload: tapOf(op), client_ts: new Date(now).toISOString(),
});

/** The server holds a later tap than this one: take its row and drop this op and any queued tap as old. */
async function dropStaleTaps(h: AccountHandle, op: OutboxOp, server: Row): Promise<null> {
  const seen = await opsAfter(h, op);
  const mirror = ((await getRow(h, op.entity, op.entity_id)) ?? {}) as Row;
  const older = (o: OutboxOp) => Date.parse(String(o.payload.tap_at)) < Date.parse(String(server.tapped_at));
  const stale = seen.filter(older);
  // A later tap still queued stands, so the screen keeps what the last tap left there.
  const row = stale.length < seen.length ? { ...server, deleted_at: mirror.deleted_at ?? null } : server;
  await replaceQueued(h, op, null, stale.map((o) => o.op_id), row, seen);
  return null;
}

export function serverTimestampOf(row: unknown, fallback: string, at?: unknown): string {
  if (typeof at === "string" && !Number.isNaN(Date.parse(at))) return at;
  const r = (row ?? {}) as Record<string, unknown>;
  for (const col of ["updated_at", "changed_at", "eaten_at", "created_at"]) {
    if (typeof r[col] === "string" && !Number.isNaN(Date.parse(r[col] as string))) return r[col] as string;
  }
  return fallback;
}

function foldable(behind: readonly OutboxOp[], op: OutboxOp): OutboxOp[] {
  if (op.kind !== "create" && op.kind !== "update") return [];
  const out: OutboxOp[] = [];
  for (const next of behind) { if (next.kind !== "create" && next.kind !== "update") break; out.push(next); }
  return out;
}

async function settleGut(h: AccountHandle, op: OutboxOp, seen: OutboxOp[], server: Row, currentRev: number, now: number): Promise<Rebase | null | undefined> {
  const last = seen.at(-1) ?? op;
  if (last.undo) { await replaceQueued(h, op, null, seen.map((o) => o.op_id), server, seen); return null; }
  // A removal on another phone takes the check-in it saw, never the one tapped here: that one is written again.
  if (!server.deleted_at) return undefined;
  const mirror = ((await getRow(h, op.entity, op.entity_id)) ?? {}) as Row;
  const local = Object.assign({ ...server, ...mirror }, op.payload, ...seen.map((o) => o.payload)) as Row;
  const payload = { id: op.entity_id, local_date: server.local_date, tz: server.tz, state: local.state, note: local.note ?? server.note ?? null };
  return {
    op: restarAsRestore(op, currentRev, now), retire: seen.map((o) => o.op_id), seen,
    mirror: { ...server, ...payload, deleted_at: null, rev: currentRev + 2 },
    then: { op_id: crypto.randomUUID(), entity: op.entity, entity_id: op.entity_id, kind: "update", base_rev: currentRev + 1, payload, client_ts: last.client_ts },
  };
}

/** A restore that found the day live wrote nothing. Send the check-in itself: its old base makes the server answer with its row, and the later tap wins. */
export const resendGutState = (h: AccountHandle, op: OutboxOp, now: number): Promise<boolean> => retryStaleRead(async () => {
  const [seen, row] = [await opsAfter(h, op), (await getRow(h, op.entity, op.entity_id)) as Row | undefined];
  if (seen.length > 0 || !row) return false;
  const payload = { id: op.entity_id, local_date: row.local_date, tz: row.tz, state: row.state, note: row.note ?? null };
  await requeueInPlace(h, op, { ...wireOp(op), op_id: crypto.randomUUID(), kind: "update", payload }, [], row, now, seen);
  return true;
});

function rebasePlanDay(behind: OutboxOp[], op: OutboxOp, server: Row, currentRev: number, serverTs: string): Rebase | null {
  const ops = [op, ...foldable(behind, op)];
  if (ops.some((o) => o.base_fields === undefined)) return null;
  const touched = Object.assign({}, ...ops.map((o) => o.payload)) as Row;
  const base: Row = {};
  for (const o of ops) for (const [f, v] of Object.entries(o.base_fields!)) if (!(f in base)) base[f] = v;
  const stamps = planDayStamps(ops);
  const merged = mergePlanDayFields(touched, base, server, stamps, serverTs);
  const fields = Object.keys(merged).filter((f) => f !== "local_date" && f !== "eaten_slots");
  return {
    op: { ...rebaseOp(wireOp(op), merged, currentRev), base_fields: Object.fromEntries(fields.map((f) => [f, server[f] ?? null])), field_stamps: carriedPlanDayStamps(merged, server, stamps) },
    retire: ops.slice(1).map((o) => o.op_id), mirror: { ...server, ...merged, rev: currentRev }, seen: behind,
  };
}

export async function settleConflict(h: AccountHandle, result: Extract<OpResult, { status: "conflict" }>, op: OutboxOp, now: () => number): Promise<Rebase | null> {
  const server = (result.current ?? {}) as Row;
  if (NEVER_MERGED.has(op.entity)) {
    await putRow(h, op.entity, op.entity_id, server);
    await deleteOp(h, op.op_id);
    globalThis.dispatchEvent?.(new Event(TARGETS_CHANGED_EVENT));
    return null;
  }
  if (op.entity === "user_settings") {
    await settleUserSettings(h, op, { status: "conflict", row: server, rev: result.current_rev }, now());
    return null;
  }
  // Only a food star can be answered as a stale tap. No other op, an Avoid mark above all, is ever dropped here.
  if (result.stale_tap && op.entity === "favorites_foods") return dropStaleTaps(h, op, server);
  const seen = await opsAfter(h, op);
  const held = (await getRow(h, op.entity, op.entity_id)) as Row | undefined;
  const mirror = held ?? {};
  if (op.kind === "create" && FAVORITES.has(op.entity) && server.deleted_at) {
    return { op: restarAsRestore(op, result.current_rev, now()), retire: [], seen, mirror: { ...server, deleted_at: mirror.deleted_at ?? null, rev: result.current_rev } };
  }
  if (op.entity === "gut_log") { const gut = await settleGut(h, op, seen, server, result.current_rev, now()); if (gut !== undefined) return gut; }
  if (isRoleDelta(op)) {
    if (op.after === undefined && hasStoredRole(server)) { await putRow(h, op.entity, op.entity_id, { ...server, rev: result.current_rev }); await deleteOp(h, op.op_id); return null; }
    const next = rebaseOp(wireOp(op), { role: op.payload.role }, result.current_rev);
    return { op: op.after === undefined ? next : { ...next, after: op.after }, retire: [], seen, mirror: { ...server, role: op.payload.role, rev: result.current_rev } };
  }
  const serverTs = serverTimestampOf(server, new Date(now()).toISOString(), result.at);
  if (op.entity === "plan_days") { const day = rebasePlanDay(seen, op, server, result.current_rev, serverTs); if (day) return day; }
  // The last check-in tapped here decides, so an Undo or an older tap queued before it is never sent on its own.
  const folded = op.entity === "gut_log" ? seen : foldable(seen, op);
  const local = Object.assign({ ...mirror }, op.payload, ...folded.map((o) => o.payload)) as Row;
  const merged = mergeEntity(op.entity, local, server, folded.at(-1)?.client_ts ?? op.client_ts, serverTs);
  // A later tap elsewhere won. Sent on with its state, this op would bring that check-in back after a removal.
  if (op.entity === "gut_log" && merged.state === server.state && local.state !== server.state && (merged.note ?? null) === (server.note ?? null)) {
    await replaceQueued(h, op, null, folded.map((o) => o.op_id), server, seen);
    return null;
  }
  const clean = { ...merged };
  // A queued restore of a star still stands, so the screen keeps what the last tap left there. A phone without the row takes the server's.
  if (op.kind === "restore" && held && FAVORITES.has(op.entity)) merged.deleted_at = mirror.deleted_at ?? null;
  for (const col of SERVER_OWNED) delete clean[col];
  // The merged row may carry an older tap time than this op's own, or one for an op that was queued without any.
  if (op.entity === "favorites_foods") { delete clean.tap_at; Object.assign(clean, tapOf(folded.at(-1) ?? op)); }
  // Water's next tap takes its base from the mirror, so it must queue behind this op, not beside it.
  const rev = result.current_rev + (op.entity === "water_log" ? 1 : 0);
  const head = folded.length > 0 ? { ...op, kind: "update" as const } : op;
  return { op: rebaseOp(wireOp(head), clean, result.current_rev), retire: folded.map((o) => o.op_id), mirror: { ...merged, rev }, seen };
}
