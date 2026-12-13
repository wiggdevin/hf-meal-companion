/**
 * The food marks (Favored, Avoid, cleared) still waiting in this phone's outbox, by normalized name.
 * Their order on the wire is lib/sync/row-queue.ts's; an answer is settled in lib/sync/outbox-membership.ts.
 */
import { normalizeFoodName } from "@/lib/foods/normalize";
import { allOps, deleteOp, type AccountHandle, type OutboxOp } from "./idb";
import { queuedAfter } from "./row-queue";

export type QueuedMark = { status: "eats" | "avoid" | null; note: string | null; rev: number; opId: string };

/**
 * The newest mark still queued for each name: what the server will end at. `ops` is in queue order
 * (`allOps`), and that order decides, never `rev`: it is only what one tab asked for (W029).
 */
export function newestQueuedMarks(ops: readonly OutboxOp[]): Map<string, QueuedMark> {
  const marks = new Map<string, QueuedMark>();
  for (const { entity, payload, op_id: opId } of ops) {
    if (entity !== "food_membership" || typeof payload.name_norm !== "string") continue;
    const { status, note, rev } = payload;
    if (status !== "eats" && status !== "avoid" && status !== null) continue;
    marks.set(payload.name_norm, { status, note: typeof note === "string" ? note : null,
      rev: typeof rev === "number" ? rev : 0, opId });
  }
  return marks;
}

/** Marks the server answered directly (the Foods sheet), by op id. Each stays queued until the next
 *  pass, so a cache refresh before that pass's pull still holds it. This page only. */
const answeredMarks = new Set<string>();
export function noteMarkAnswered(opId: string): void { answeredMarks.add(opId); }

/** True when the newest mark for this food is still on this phone only. An outbox that cannot be read says no. */
export async function foodMarkQueued(h: AccountHandle, name: string): Promise<boolean> {
  const newest = await allOps(h).then((ops) => newestQueuedMarks(ops).get(normalizeFoodName(name)), () => undefined);
  return newest !== undefined && !answeredMarks.has(newest.opId);
}

/**
 * The server has answered `op`, whatever the answer, and a newer mark of the same name is queued:
 * the newer one is what counts. `op` leaves with every mark between the two (none was ever sent),
 * and the phone's mark cache stays as it is. The same for a role the person chose (`after`) when
 * only such roles are behind it. False when `op` is neither, or is the newest one.
 */
export async function dropSuperseded(h: AccountHandle, op: OutboxOp): Promise<boolean> {
  if (op.entity !== "food_membership" && op.after === undefined) return false;
  const newer = queuedAfter(await allOps(h), op);
  if (newer.length === 0 || (op.after !== undefined && newer.some((next) => next.after === undefined))) return false;
  for (const gone of [...newer.slice(0, -1), op]) await deleteOp(h, gone.op_id);
  return true;
}
