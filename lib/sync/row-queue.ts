/**
 * One row, one line of writes (audit 2026-10-10 W011: A165, A138, A164, A168).
 *
 * A row's queued ops chain: each is aimed at the revision its predecessor will produce, and the
 * mirror holds the newest one's optimistic state. Three rules keep that chain honest:
 *
 * - The drain sends a row's OLDEST queued op and nothing behind it (`headOfLine`). A successor is
 *   only sent once its predecessor has settled, so its base is compared with the server's row after
 *   that predecessor, never against another device's revision that happens to share the number.
 * - An answer about an older op leaves the mirror alone while a newer op for the row is queued
 *   (`settleAppliedRow`, one transaction with the write): the mirror already holds the newer intent.
 * - A pulled row — a delete echo included — is held, not written, while an op for it is queued
 *   (`putPulledRow`), and the change it carried is read again once the row's queue is empty
 *   (`releasePullHolds`, which moves the stored cursor back in the same transaction), so a skip
 *   never loses another device's change when the op settles without reading the row back.
 *
 * Every mirror write here is made in a transaction of its own, so each one forgets the meal
 * snapshot through `entityWritten`, as `putRow` does for the rest of the app.
 *
 * `food_membership` (one op line per food name) keeps the first rule, because the server keeps the
 * mark it runs last: a newer mark never goes while an older one of its name is queued. Two things
 * differ. The line goes as soon as ANY of its marks is due, so an Avoid made now does not wait out
 * the retry wait, or the park, of the mark before it. And once the server has answered the oldest
 * mark at all, a refusal included, a newer one replaces it (`dropSuperseded`,
 * lib/sync/queued-marks.ts), so no mark stays behind one that can never land. It has no mirror
 * row, so the other two rules do not touch it. A role chosen while the mark was queued (`after`)
 * waits until the name's line is empty, and a line of such roles goes by the same two
 * differences. `user_settings` keeps its own rules
 * (lib/sync/settings.ts) and is outside all three.
 */
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import {
  CURSOR_KEY, META_STORE, OUTBOX_STORE, deleteOp, entityWritten, openAccountDb, outboxRow, type OutboxOp,
  type QueuePrecondition, type QueuedSyncOp,
} from "./idb";
import type { ChangeRow } from "./types";

const SETTINGS = "user_settings";

/** Pulled rows skipped for a queued op, by row: the lowest change seq skipped. */
export const PULL_HOLDS_KEY = "pull_holds";
/** The highest revision among them, by the same key. */
const PULL_HOLD_REVS_KEY = "pull_hold_revs";
type Holds = Record<string, number>;

type RowRef = { entity: string; entity_id: string };

export function rowKey(op: RowRef): string {
  return `${op.entity}\u0000${op.entity_id}`;
}

/** The ops this push may carry: per row, only its oldest queued op, when it is due (a food's marks,
 *  or its roles: when any of them is). */
export function headOfLine(all: readonly OutboxOp[], due: readonly OutboxOp[]): OutboxOp[] {
  const oldest = new Map<string, number>();
  for (const op of all) {
    if (op.entity === SETTINGS) continue;
    const key = rowKey(op);
    const seen = oldest.get(key);
    if (seen === undefined || op.seq < seen) oldest.set(key, op.seq);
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

/** The newest queued op for a row: the revision the next edit of it is aimed after. */
export function latestQueued(all: readonly OutboxOp[], entity: string, id: string): OutboxOp | undefined {
  return all.filter((op) => op.entity === entity && op.entity_id === id)
    .sort((a, b) => b.seq - a.seq)[0];
}

/** The drain rewrote what an edit was built on (a conflict rebase or fold): read it again. */
export class StaleQueueRead extends Error {}

function sameOp(a: OutboxOp | undefined, b: OutboxOp | undefined): boolean {
  if (!a || !b) return a === b;
  return a.op_id === b.op_id && a.base_rev === b.base_rev
    && JSON.stringify(a.payload) === JSON.stringify(b.payload);
}

/**
 * For a writer that builds an edit from separate reads (the newest queued op for the row, else the
 * mirror) and then queues it: the write refuses, in its own transaction, when either read has
 * moved since. The drain may rebase or fold that queued op meanwhile; queued after it, the edit
 * would carry the folded op's payload at a revision the rebase can make match, and go over another
 * device's change (W011 review, Sol).
 */
export function unchangedSince(
  entity: string, id: string, pending: OutboxOp | undefined, mirroredRev: unknown,
): QueuePrecondition {
  return ({ ops, current }) => {
    if (!sameOp(latestQueued(ops, entity, id), pending)) throw new StaleQueueRead();
    if (!pending && (current?.rev ?? null) !== (mirroredRev ?? null)) throw new StaleQueueRead();
  };
}

/** Run a read-then-queue write, reading again (a few times) when its write finds the read stale. */
export async function retryStaleRead<T>(write: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof StaleQueueRead) || attempt >= tries) throw error;
    }
  }
}

/** The ops queued behind `op` for its row, oldest first. */
export function queuedAfter(all: readonly OutboxOp[], op: OutboxOp): OutboxOp[] {
  return all.filter((o) => o.entity === op.entity && o.entity_id === op.entity_id && o.seq > op.seq)
    .sort((a, b) => a.seq - b.seq);
}

/**
 * Replace a refused op with its rebase in ONE transaction: the refused op and the ops folded into
 * the rebase leave, the rebase takes the refused op's place in the queue (never the tail, where it
 * would land after the very edits it carries), and the mirror takes the merged row.
 *
 * `seen` is every op queued behind the refused one for its row when the rebase was worked out. An
 * edit queued since was built on an op this write retires or rewrites, so the write refuses
 * (`StaleQueueRead`) and the caller works the rebase out again (W011 review, Sol).
 */
export async function requeueInPlace(
  h: AccountHandle, refused: OutboxOp, next: QueuedSyncOp, retire: readonly string[],
  mirror: Record<string, unknown>, now: number, seen: readonly OutboxOp[],
): Promise<void> {
  await replaceQueued(h, refused, outboxRow(h, next, refused.seq, now), retire, mirror, seen);
}

/**
 * The same, for a caller that keeps the refused op's own retry state (a re-aimed note): `row` is
 * the outbox row as stored. A null `mirror` leaves the mirror as it is.
 */
export async function replaceQueued(
  h: AccountHandle, refused: OutboxOp, row: OutboxOp, retire: readonly string[],
  mirror: Record<string, unknown> | null, seen: readonly OutboxOp[],
): Promise<void> {
  const db = await openAccountDb(h);
  const tx = db.transaction([refused.entity, OUTBOX_STORE], "readwrite");
  const done = tx.done;
  try {
    assertCurrent(h);
    const outbox = tx.objectStore(OUTBOX_STORE);
    const now = queuedAfter((await outbox.getAll()) as OutboxOp[], refused);
    if (now.length !== seen.length || now.some((op, i) => !sameOp(op, seen[i]))) {
      throw new StaleQueueRead();
    }
    for (const id of [refused.op_id, ...retire]) await outbox.delete(id);
    if (mirror) await tx.objectStore(refused.entity).put(mirror, refused.entity_id);
    await outbox.put(row);
    await done;
  } catch (error) {
    try { tx.abort(); } catch { /* already finished */ }
    await done.catch(() => undefined);
    throw error;
  }
  if (mirror) entityWritten(h, refused.entity);
}

/**
 * Settle an `applied` answer in ONE transaction over the row and the outbox (audit 2026-10-10
 * A138): a newer op for the row queued at any point before the write — during the request or
 * during this settlement — keeps the mirror, which already holds its state, and only the answered
 * op leaves. Otherwise `next` builds the mirror row from the current one and the op leaves with
 * it; a null from `next` writes nothing and leaves the op for the caller (`missing`).
 */
export async function settleAppliedRow(
  h: AccountHandle, op: OutboxOp,
  next: (local: Record<string, unknown> | undefined) => Record<string, unknown> | null,
): Promise<"settled" | "superseded" | "missing"> {
  const db = await openAccountDb(h);
  const tx = db.transaction([op.entity, OUTBOX_STORE], "readwrite");
  const done = tx.done;
  let outcome: "settled" | "superseded" | "missing";
  try {
    const outbox = tx.objectStore(OUTBOX_STORE);
    const [ops, local] = await Promise.all([
      outbox.getAll() as Promise<OutboxOp[]>,
      tx.objectStore(op.entity).get(op.entity_id) as Promise<Record<string, unknown> | undefined>,
    ]);
    assertCurrent(h);
    const row = op.entity !== SETTINGS && queuedAfter(ops, op).length > 0 ? undefined : next(local);
    if (row === undefined) {
      outcome = "superseded";
      await outbox.delete(op.op_id);
    } else if (row === null) {
      outcome = "missing";
    } else {
      outcome = "settled";
      await tx.objectStore(op.entity).put(row, op.entity_id);
      await outbox.delete(op.op_id);
    }
    await done;
  } catch (error) {
    try { tx.abort(); } catch { /* already finished */ }
    await done.catch(() => undefined);
    throw error;
  }
  if (outcome === "settled") entityWritten(h, op.entity);
  return outcome;
}

/**
 * JG-013: a coach card's water add the server already has (`duplicate`). A pass pulls before it
 * pushes, so an add this phone sent itself (its answer was lost) has its echo held by now, and the
 * next pull writes it. The echo is at the add's own revision or later: an older one is an earlier
 * edit's. Without it, another phone's add was in the count this one added to, so the mirror goes
 * back to that count and its revision; any later row of the feed still wins. The changes queued
 * behind it, none sent yet (`headOfLine`), follow in the same transaction: an add is worked out again
 * from the corrected count, a count set to a number stays, and each is aimed one revision lower.
 */
export async function settleReplayedWater(h: AccountHandle, op: OutboxOp): Promise<void> {
  const db = await openAccountDb(h);
  const [holds, revs] = await Promise.all([PULL_HOLDS_KEY, PULL_HOLD_REVS_KEY].map((key) =>
    db.get(META_STORE, key) as Promise<Holds | undefined>));
  const echo = holds?.[rowKey(op)] === undefined ? 0 : revs?.[rowKey(op)] ?? 0;
  if (op.base_fields === undefined || op.base_rev === null || echo > op.base_rev) return deleteOp(h, op.op_id);
  const tx = db.transaction([op.entity, OUTBOX_STORE], "readwrite");
  const done = tx.done;
  try {
    const outbox = tx.objectStore(OUTBOX_STORE);
    const [ops, local] = await Promise.all([
      outbox.getAll() as Promise<OutboxOp[]>,
      tx.objectStore(op.entity).get(op.entity_id) as Promise<Record<string, unknown> | undefined>,
    ]);
    assertCurrent(h);
    // Another drain settled it first: what is here now already has the right count, and is newer.
    if (!ops.some((queued) => queued.op_id === op.op_id)) {
      await done;
      return;
    }
    let cups = Number(op.base_fields.cups);
    let rev = op.base_rev;
    for (const next of queuedAfter(ops, op)) {
      const count = next.added === undefined ? Number(next.payload.cups) : Math.max(0, Math.round(cups + next.added));
      await outbox.put({ ...next, payload: { ...next.payload, cups: count }, base_rev: rev,
        ...(next.base_fields ? { base_fields: { cups } } : {}) });
      cups = count;
      rev += 1;
    }
    if (local) await tx.objectStore(op.entity).put({ ...local, cups, rev }, op.entity_id);
    await outbox.delete(op.op_id);
    await done;
  } catch (error) {
    try { tx.abort(); } catch { /* already finished */ }
    await done.catch(() => undefined);
    throw error;
  }
  entityWritten(h, op.entity);
}

type HoldStore = { get(key: string): Promise<unknown>; put(value: unknown, key: string): Promise<unknown> };

/** Remember the lowest skipped change seq for a row, and its highest skipped revision; call inside
 *  the skipping transaction. */
export async function recordPullHold(meta: HoldStore, change: ChangeRow): Promise<void> {
  const holds = ((await meta.get(PULL_HOLDS_KEY)) as Holds | undefined) ?? {};
  const key = rowKey({ entity: change.entity, entity_id: change.entity_key });
  const revs = ((await meta.get(PULL_HOLD_REVS_KEY)) as Holds | undefined) ?? {};
  if (change.rev > (revs[key] ?? 0)) await meta.put({ ...revs, [key]: change.rev }, PULL_HOLD_REVS_KEY);
  if (holds[key] !== undefined && holds[key] <= change.seq) return;
  await meta.put({ ...holds, [key]: change.seq }, PULL_HOLDS_KEY);
}

/**
 * Write a pulled row into the mirror — or, for a delete echo (`current` null), take it out —
 * unless the row is this phone's to settle: an op for it is queued (held, and remembered), or the
 * mirror already holds a later revision (stale). One transaction over the row, the outbox and the
 * meta store, so a write queued meanwhile is seen. A delete echo is held like any other change
 * (audit 2026-10-10 A164): a re-star queued after an accepted unstar keeps its row until the
 * restore settles, and the echo read again then is older than the restored row.
 */
export async function putPulledRow(
  h: AccountHandle, change: ChangeRow,
): Promise<"written" | "held" | "stale"> {
  const db = await openAccountDb(h);
  const tx = db.transaction([change.entity, OUTBOX_STORE, META_STORE], "readwrite");
  const done = tx.done;
  const [ops, mirror] = await Promise.all([
    tx.objectStore(OUTBOX_STORE).getAll() as Promise<OutboxOp[]>,
    tx.objectStore(change.entity).get(change.entity_key) as Promise<{ rev?: unknown } | undefined>,
  ]);
  assertCurrent(h);
  let outcome: "written" | "held" | "stale" = "written";
  if (ops.some((op) => op.entity === change.entity && op.entity_id === change.entity_key)) {
    outcome = "held";
    await recordPullHold(tx.objectStore(META_STORE), change);
  } else if (typeof mirror?.rev === "number" && mirror.rev > change.rev) {
    outcome = "stale";
  } else if (change.current === null) {
    await tx.objectStore(change.entity).delete(change.entity_key);
  } else {
    await tx.objectStore(change.entity).put(change.current, change.entity_key);
  }
  await done;
  // A held change still says the server's rows moved, so the snapshot built on them is forgotten
  // too; only a stale echo, which this phone has already passed, changes nothing.
  if (outcome !== "stale") entityWritten(h, change.entity);
  return outcome;
}

/**
 * The cursor a pull starts from: before the first change it held for a row whose queue has since
 * emptied, so that change is read again — the op that owned the row may have settled without
 * reading it back (`duplicate`). Holds for rows still queued stay. The rewound cursor is STORED in
 * the transaction that drops the released holds: the pull saves its cursor only after a page
 * applies, so a first request that fails would otherwise leave the holds gone and the stored
 * cursor past the change they named (A168).
 */
export async function releasePullHolds(h: AccountHandle, cursor: number): Promise<number> {
  const db = await openAccountDb(h);
  const tx = db.transaction([OUTBOX_STORE, META_STORE], "readwrite");
  const meta = tx.objectStore(META_STORE);
  const [holds, revs, ops] = await Promise.all([
    meta.get(PULL_HOLDS_KEY) as Promise<Holds | undefined>,
    meta.get(PULL_HOLD_REVS_KEY) as Promise<Holds | undefined>,
    tx.objectStore(OUTBOX_STORE).getAll() as Promise<OutboxOp[]>,
  ]);
  assertCurrent(h);
  if (!holds || Object.keys(holds).length === 0) {
    await tx.done;
    return cursor;
  }
  const queued = new Set(ops.map(rowKey));
  const kept: Holds = {};
  let from = cursor;
  for (const [key, seq] of Object.entries(holds)) {
    if (queued.has(key)) kept[key] = seq;
    else from = Math.min(from, seq - 1);
  }
  await meta.put(kept, PULL_HOLDS_KEY);
  await meta.put(Object.fromEntries(Object.entries(revs ?? {}).filter(([key]) => key in kept)), PULL_HOLD_REVS_KEY);
  if (from < cursor) await meta.put(from, CURSOR_KEY);
  await tx.done;
  return from;
}
