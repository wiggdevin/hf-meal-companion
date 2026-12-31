/** Per-row outbox ordering: oldest op first, hold pulled echoes while queued, keep newer mirrors. */
import type { IDBPTransaction } from "idb";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { abortQuietly, CURSOR_KEY, META_STORE, OUTBOX_STORE, deleteOp, entityWritten, openAccountDb, outboxRow, type OutboxOp, type QueuePrecondition, type QueuedSyncOp } from "./idb";
import type { ChangeRow, Entity } from "./types";

const SETTINGS = "user_settings";
export const PULL_HOLDS_KEY = "pull_holds";
const PULL_HOLD_REVS_KEY = "pull_hold_revs";
type Holds = Record<string, number>;
type HoldStore = { get(key: string): Promise<unknown>; put(value: unknown, key: string): Promise<unknown> };
type RowTx = IDBPTransaction<unknown, string[], "readwrite">;

export const rowKey = (op: { entity: string; entity_id: string }) => `${op.entity}\u0000${op.entity_id}`;
export const latestQueued = (all: readonly OutboxOp[], entity: string, id: string) =>
  all.filter((op) => op.entity === entity && op.entity_id === id).sort((a, b) => b.seq - a.seq)[0];
export const queuedAfter = (all: readonly OutboxOp[], op: OutboxOp) =>
  all.filter((o) => o.entity === op.entity && o.entity_id === op.entity_id && o.seq > op.seq).sort((a, b) => a.seq - b.seq);
/** A meal saved here that still waits to sync. The server writes its snapshots, so an edit needs none; a label's own food has no ref yet. */
export const isWaitingSave = (op: OutboxOp | undefined) => op?.payload.entry_id !== undefined && !op.payload.save_label_as_food;
export class StaleQueueRead extends Error {}

const sameOp = (a: OutboxOp | undefined, b: OutboxOp | undefined) =>
  !a || !b ? a === b : a.op_id === b.op_id && a.base_rev === b.base_rev && JSON.stringify(a.payload) === JSON.stringify(b.payload);

export function headOfLine(all: readonly OutboxOp[], due: readonly OutboxOp[]): OutboxOp[] {
  const oldest = new Map<string, number>();
  for (const op of all) {
    if (op.entity === SETTINGS) continue;
    const key = rowKey(op);
    if ((oldest.get(key) ?? Infinity) > op.seq) oldest.set(key, op.seq);
  }
  const dueSeqs = new Set(due.map((op) => op.seq));
  const replaceable = (op: OutboxOp) => op.entity === "food_membership" || op.after !== undefined;
  const dueLines = new Set(due.filter(replaceable).map(rowKey));
  const marked = new Set(all.filter((op) => op.entity === "food_membership").map((op) => op.payload.name_norm));
  return all.filter((op) => {
    if (op.entity === SETTINGS) return dueSeqs.has(op.seq);
    if (op.after !== undefined && marked.has(op.after)) return false;
    return oldest.get(rowKey(op)) === op.seq && (dueSeqs.has(op.seq) || (replaceable(op) && dueLines.has(rowKey(op))));
  });
}

export const unchangedSince = (entity: string, id: string, pending: OutboxOp | undefined, mirroredRev: unknown): QueuePrecondition =>
  ({ ops, current }) => {
    if (!sameOp(latestQueued(ops, entity, id), pending)) throw new StaleQueueRead();
    if (!pending && (current?.rev ?? null) !== (mirroredRev ?? null)) throw new StaleQueueRead();
  };

export async function retryStaleRead<T>(write: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await write(); } catch (error) { if (!(error instanceof StaleQueueRead) || attempt >= tries) throw error; }
  }
}

async function inRowTx<T>(h: AccountHandle, entity: Entity, fn: (tx: RowTx) => Promise<T>): Promise<T> {
  const db = await openAccountDb(h);
  const tx = db.transaction([entity, OUTBOX_STORE], "readwrite");
  const done = tx.done;
  try {
    const out = await fn(tx);
    await done;
    return out;
  } catch (error) { await abortQuietly(tx, done); throw error; }
}

export const requeueInPlace = (
  h: AccountHandle, refused: OutboxOp, next: QueuedSyncOp, retire: readonly string[],
  mirror: Record<string, unknown>, now: number, seen: readonly OutboxOp[],
) => replaceQueued(h, refused, outboxRow(h, next, refused.seq, now), retire, mirror, seen);

export async function replaceQueued(
  h: AccountHandle, refused: OutboxOp, row: OutboxOp | null, retire: readonly string[],
  mirror: Record<string, unknown> | null, seen: readonly OutboxOp[],
): Promise<void> {
  await inRowTx(h, refused.entity, async (tx) => {
    assertCurrent(h);
    const outbox = tx.objectStore(OUTBOX_STORE);
    const now = queuedAfter((await outbox.getAll()) as OutboxOp[], refused);
    if (now.length !== seen.length || now.some((op, i) => !sameOp(op, seen[i]))) throw new StaleQueueRead();
    for (const id of [refused.op_id, ...retire]) await outbox.delete(id);
    if (mirror) await tx.objectStore(refused.entity).put(mirror, refused.entity_id);
    if (row) await outbox.put(row);
  });
  if (mirror) entityWritten(h, refused.entity);
}

export async function settleAppliedRow(
  h: AccountHandle, op: OutboxOp, next: (local: Record<string, unknown> | undefined) => Record<string, unknown> | null,
): Promise<"settled" | "superseded" | "missing"> {
  const outcome = await inRowTx(h, op.entity, async (tx) => {
    const outbox = tx.objectStore(OUTBOX_STORE);
    const [ops, local] = await Promise.all([outbox.getAll() as Promise<OutboxOp[]>, tx.objectStore(op.entity).get(op.entity_id) as Promise<Record<string, unknown> | undefined>]);
    assertCurrent(h);
    const row = op.entity !== SETTINGS && queuedAfter(ops, op).length > 0 ? undefined : next(local);
    if (row === undefined) { await outbox.delete(op.op_id); return "superseded" as const; }
    if (row === null) return "missing" as const;
    await tx.objectStore(op.entity).put(row, op.entity_id);
    await outbox.delete(op.op_id);
    return "settled" as const;
  });
  if (outcome === "settled") entityWritten(h, op.entity);
  return outcome;
}

/** The server holds no live row for `op`: drop it. The row leaves the phone only when no newer op waits, because that one decides. */
export async function settleDeletedRow(h: AccountHandle, op: OutboxOp): Promise<void> {
  const removed = await inRowTx(h, op.entity, async (tx) => {
    const outbox = tx.objectStore(OUTBOX_STORE);
    const last = queuedAfter((await outbox.getAll()) as OutboxOp[], op).length === 0;
    assertCurrent(h);
    if (last) await tx.objectStore(op.entity).delete(op.entity_id);
    await outbox.delete(op.op_id);
    return last;
  });
  if (removed) entityWritten(h, op.entity);
}

export async function settleReplayedWater(h: AccountHandle, op: OutboxOp): Promise<void> {
  const db = await openAccountDb(h);
  const [holds, revs] = (await Promise.all([PULL_HOLDS_KEY, PULL_HOLD_REVS_KEY].map((k) => db.get(META_STORE, k)))) as [Holds | undefined, Holds | undefined];
  const echo = holds?.[rowKey(op)] === undefined ? 0 : revs?.[rowKey(op)] ?? 0;
  if (op.base_fields === undefined || op.base_rev === null || echo > op.base_rev) return deleteOp(h, op.op_id);
  const wrote = await inRowTx(h, op.entity, async (tx) => {
    const outbox = tx.objectStore(OUTBOX_STORE);
    const [ops, local] = await Promise.all([outbox.getAll() as Promise<OutboxOp[]>, tx.objectStore(op.entity).get(op.entity_id) as Promise<Record<string, unknown> | undefined>]);
    assertCurrent(h);
    if (!ops.some((q) => q.op_id === op.op_id)) return false;
    let [cups, rev] = [Number(op.base_fields!.cups), op.base_rev!];
    for (const next of queuedAfter(ops, op)) {
      const count = next.added === undefined ? Number(next.payload.cups) : Math.max(0, Math.round(cups + next.added));
      await outbox.put({ ...next, payload: { ...next.payload, cups: count }, base_rev: rev, ...(next.base_fields ? { base_fields: { cups } } : {}) });
      cups = count; rev += 1;
    }
    if (local) await tx.objectStore(op.entity).put({ ...local, cups, rev }, op.entity_id);
    await outbox.delete(op.op_id);
    return true;
  });
  if (wrote) entityWritten(h, op.entity);
}

export async function recordPullHold(meta: HoldStore, change: ChangeRow): Promise<void> {
  const key = rowKey({ entity: change.entity, entity_id: change.entity_key });
  const [holds, revs] = (await Promise.all([meta.get(PULL_HOLDS_KEY), meta.get(PULL_HOLD_REVS_KEY)])) as [Holds | undefined, Holds | undefined];
  if (change.rev > (revs?.[key] ?? 0)) await meta.put({ ...(revs ?? {}), [key]: change.rev }, PULL_HOLD_REVS_KEY);
  if (holds?.[key] === undefined || holds[key] > change.seq) await meta.put({ ...(holds ?? {}), [key]: change.seq }, PULL_HOLDS_KEY);
}

export async function putPulledRow(h: AccountHandle, change: ChangeRow): Promise<"written" | "held" | "stale"> {
  const db = await openAccountDb(h);
  const tx = db.transaction([change.entity, OUTBOX_STORE, META_STORE], "readwrite");
  const [ops, mirror] = await Promise.all([tx.objectStore(OUTBOX_STORE).getAll() as Promise<OutboxOp[]>, tx.objectStore(change.entity).get(change.entity_key) as Promise<{ rev?: unknown } | undefined>]);
  assertCurrent(h);
  let outcome: "written" | "held" | "stale" = "written";
  if (ops.some((op) => op.entity === change.entity && op.entity_id === change.entity_key)) { outcome = "held"; await recordPullHold(tx.objectStore(META_STORE), change); }
  else if (typeof mirror?.rev === "number" && mirror.rev > change.rev) outcome = "stale";
  else if (change.current === null) await tx.objectStore(change.entity).delete(change.entity_key);
  else await tx.objectStore(change.entity).put(change.current, change.entity_key);
  await tx.done;
  if (outcome !== "stale") entityWritten(h, change.entity);
  return outcome;
}

export async function releasePullHolds(h: AccountHandle, cursor: number): Promise<number> {
  const db = await openAccountDb(h);
  const tx = db.transaction([OUTBOX_STORE, META_STORE], "readwrite");
  const meta = tx.objectStore(META_STORE);
  const [holds, revs, ops] = (await Promise.all([meta.get(PULL_HOLDS_KEY), meta.get(PULL_HOLD_REVS_KEY), tx.objectStore(OUTBOX_STORE).getAll()])) as [Holds | undefined, Holds | undefined, OutboxOp[]];
  assertCurrent(h);
  if (!holds || Object.keys(holds).length === 0) { await tx.done; return cursor; }
  const queued = new Set(ops.map(rowKey));
  const kept: Holds = {};
  let from = cursor;
  for (const [key, seq] of Object.entries(holds)) { if (queued.has(key)) kept[key] = seq; else from = Math.min(from, seq - 1); }
  await meta.put(kept, PULL_HOLDS_KEY);
  await meta.put(Object.fromEntries(Object.entries(revs ?? {}).filter(([k]) => k in kept)), PULL_HOLD_REVS_KEY);
  if (from < cursor) await meta.put(from, CURSOR_KEY);
  await tx.done;
  return from;
}
