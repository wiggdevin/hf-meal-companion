/** Queued `food_membership` marks by normalized name, in outbox queue order. */
import { normalizeFoodName } from "@/lib/foods/normalize";
import { allOps, deleteOp, opsAfter, type AccountHandle, type OutboxOp } from "./idb";

export type QueuedMark = { status: "eats" | "avoid" | null; note: string | null; rev: number; opId: string };

export function newestQueuedMarks(ops: readonly OutboxOp[]): Map<string, QueuedMark> {
  const marks = new Map<string, QueuedMark>();
  for (const { entity, payload, op_id: opId } of ops) {
    if (entity !== "food_membership" || typeof payload.name_norm !== "string") continue;
    const { status, note, rev } = payload;
    if (status !== "eats" && status !== "avoid" && status !== null) continue;
    marks.set(payload.name_norm, {
      status, note: typeof note === "string" ? note : null, rev: typeof rev === "number" ? rev : 0, opId,
    });
  }
  return marks;
}

const answeredMarks = new Set<string>();
export function noteMarkAnswered(opId: string): void { answeredMarks.add(opId); }

export async function foodMarkQueued(h: AccountHandle, name: string): Promise<boolean> {
  const newest = await allOps(h).then((ops) => newestQueuedMarks(ops).get(normalizeFoodName(name)), () => undefined);
  return newest !== undefined && !answeredMarks.has(newest.opId);
}

/** Drop `op` and superseded intermediate marks/roles once the server has answered `op`. */
export async function dropSuperseded(h: AccountHandle, op: OutboxOp): Promise<boolean> {
  if (op.entity !== "food_membership" && op.after === undefined) return false;
  const newer = await opsAfter(h, op);
  if (newer.length === 0 || (op.after !== undefined && newer.some((next) => next.after === undefined))) return false;
  for (const gone of [...newer.slice(0, -1), op]) await deleteOp(h, gone.op_id);
  return true;
}
